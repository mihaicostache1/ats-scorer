import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { updateApplicationStage, listRejectionReasons, toast, session } = vi.hoisted(() => ({
  updateApplicationStage: vi.fn(),
  listRejectionReasons: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  session: { role: "recruiter" as "recruiter" | "viewer" },
}));

vi.mock("@/api", () => ({ updateApplicationStage, listRejectionReasons }));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", () => ({
  useSession: () => ({
    can: (action: string) => session.role !== "viewer" || action !== "application:move",
  }),
}));

import { StageSelect } from "./stage-select";
import type { PipelineStage } from "./stage-meta";
import { useStageMove, withOverride } from "./use-stage-move";

const stage = (id: string, name: string, stage_type: string, order: number): PipelineStage => ({
  id,
  org_id: "org",
  job_id: null,
  name,
  stage_order: order,
  stage_type,
});
const STAGES = [
  stage("s-applied", "Applied", "applied", 1),
  stage("s-short", "Shortlisted", "screening", 2),
  stage("s-int", "Interview", "interview", 3),
  stage("s-offer", "Offer", "offer", 4),
  stage("s-hired", "Hired", "hired", 5),
  stage("s-rej", "Rejected", "rejected", 6),
];
const REASONS = [
  { code: "required_qualifications", label: "Required qualifications not met" },
  { code: "relevant_experience", label: "Insufficient relevant experience" },
  { code: "other", label: "Other" },
];

/** One application row wired to the real optimistic-move hook. */
function Row({ initial = "s-applied" }: { initial?: string }) {
  const [server, setServer] = React.useState({ stageId: initial });
  const { overrides, pending, move, announcer } = useStageMove({
    onMoved: (_, application) => setServer({ stageId: application.stage_id }),
  });
  const current = withOverride(
    { stageId: server.stageId, stageName: STAGES.find((s) => s.id === server.stageId)!.name },
    overrides.app
  );
  const type = STAGES.find((s) => s.id === current.stageId)!.stage_type;
  return (
    <>
      <StageSelect
        candidateName="Alex Mercer"
        jobTitle="Senior Backend Engineer"
        stageId={current.stageId}
        stageName={current.stageName}
        stageType={type}
        status={null}
        stages={STAGES}
        pending={pending.has("app")}
        onMove={(to, input) =>
          void move({
            applicationId: "app",
            name: "Alex Mercer",
            from: { id: current.stageId, name: current.stageName },
            to,
            ...input,
          })
        }
      />
      {announcer}
    </>
  );
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const okMove = (stageId: string, status = "active", rejection_reason: string | null = null) => ({
  data: { id: "app", stage_id: stageId, status, rejection_reason },
  response: { status: 200 },
});

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "recruiter";
  listRejectionReasons.mockResolvedValue({ data: REASONS, response: { status: 200 } });
});

describe("StageSelect (F-16)", () => {
  it("lists the job's stages in order, labelled with the candidate", () => {
    render(<Row />);
    const select = screen.getByRole("combobox", { name: "Stage for Alex Mercer" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(STAGES.map((s) => s.name));
    expect(select).toHaveValue("s-applied");
  });

  it("shows viewers a read-only stage, with no control", () => {
    session.role = "viewer";
    render(<Row />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("Applied")).toBeInTheDocument();
  });

  it("shows Rejected and Hired as locked final stages", () => {
    const { unmount } = render(<Row initial="s-rej" />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText(/a final stage that can't be changed/)).toBeInTheDocument();
    unmount();
    render(<Row initial="s-hired" />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("moves optimistically, then keeps the stage the API confirms", async () => {
    const request = deferred<ReturnType<typeof okMove>>();
    updateApplicationStage.mockReturnValue(request.promise);
    const user = userEvent.setup();
    render(<Row />);

    await user.selectOptions(screen.getByRole("combobox"), "s-int");
    // Shown at once, while the request is still running.
    expect(screen.getByRole("combobox")).toHaveValue("s-int");
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(updateApplicationStage).toHaveBeenCalledWith("app", {
      stage_id: "s-int",
      reason: null,
      note: null,
    });

    request.resolve(okMove("s-int"));
    await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled());
    expect(screen.getByRole("combobox")).toHaveValue("s-int");
    expect(screen.getByRole("status")).toHaveTextContent("Moved Alex Mercer to Interview.");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    [409, { detail: "Cannot move" }, "Alex Mercer can't be moved from Applied."],
    [403, { detail: "Forbidden" }, "You don't have permission to move candidates between stages."],
    [404, { detail: "x" }, "This application or stage no longer exists."],
    [
      422,
      { detail: "Moving to Rejected requires a reason." },
      "Moving to Rejected requires a reason.",
    ],
  ])("rolls back and explains a %i", async (status, error, message) => {
    updateApplicationStage.mockResolvedValue({ error, response: { status } });
    const user = userEvent.setup();
    render(<Row />);

    await user.selectOptions(screen.getByRole("combobox"), "s-short");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("s-applied"));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining(message),
      "Couldn't move Alex Mercer to Shortlisted"
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Couldn't move Alex Mercer to Shortlisted."
    );
  });

  it("rolls back when the API can't be reached", async () => {
    updateApplicationStage.mockRejectedValue(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<Row />);
    await user.selectOptions(screen.getByRole("combobox"), "s-offer");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue("s-applied"));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/Can't reach the server/),
      "Couldn't move Alex Mercer to Offer"
    );
  });
});

describe("RejectionDialog (F-16)", () => {
  async function openDialog() {
    const user = userEvent.setup();
    render(<Row />);
    const select = screen.getByRole("combobox", { name: "Stage for Alex Mercer" });
    await user.selectOptions(select, "s-rej");
    const dialog = await screen.findByRole("dialog", { name: /Reject Alex Mercer/ });
    return { user, dialog, select };
  }

  it("asks for a reason before rejecting, without moving the row yet", async () => {
    const { dialog, select } = await openDialog();
    expect(dialog).toHaveAccessibleDescription(/For Senior Backend Engineer\./);
    expect(updateApplicationStage).not.toHaveBeenCalled();
    expect(select).toHaveValue("s-applied");
    expect(await within(dialog).findAllByRole("radio")).toHaveLength(REASONS.length);
    expect(
      within(dialog).getByRole("radiogroup", { name: /Reason \(required\)/ })
    ).toBeInTheDocument();
  });

  it("requires a reason: submitting without one shows an error and sends nothing", async () => {
    const { user, dialog } = await openDialog();
    await within(dialog).findAllByRole("radio");
    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Choose a reason to reject this candidate."
    );
    const group = within(dialog).getByRole("radiogroup", { name: /Reason/ });
    expect(group).toHaveAttribute("aria-invalid", "true");
    expect(group).toHaveAccessibleDescription("Choose a reason to reject this candidate.");
    expect(within(dialog).getAllByRole("radio")[0]).toHaveFocus();
    expect(updateApplicationStage).not.toHaveBeenCalled();
  });

  it("sends the reason and the optional note, and rejects optimistically", async () => {
    const request = deferred<ReturnType<typeof okMove>>();
    updateApplicationStage.mockReturnValue(request.promise);
    const { user, dialog } = await openDialog();

    await user.click(
      await within(dialog).findByRole("radio", { name: "Insufficient relevant experience" })
    );
    const note = within(dialog).getByRole("textbox", { name: /Note \(optional\)/ });
    await user.type(note, "  Strong, but junior for this role.  ");
    expect(note).toHaveAccessibleDescription(
      `${"  Strong, but junior for this role.  ".length} / 2000`
    );
    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(updateApplicationStage).toHaveBeenCalledWith("app", {
      stage_id: "s-rej",
      reason: "relevant_experience",
      note: "Strong, but junior for this role.",
    });
    // Optimistic: locked as Rejected before the API answers.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("Rejected")).toBeInTheDocument();

    request.resolve(okMove("s-rej", "rejected", "relevant_experience"));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Moved Alex Mercer to Rejected.")
    );
  });

  it("sends no note when it is left empty", async () => {
    updateApplicationStage.mockResolvedValue(okMove("s-rej", "rejected", "other"));
    const { user, dialog } = await openDialog();
    await user.click(await within(dialog).findByRole("radio", { name: "Other" }));
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(updateApplicationStage).toHaveBeenCalledWith("app", {
        stage_id: "s-rej",
        reason: "other",
        note: null,
      })
    );
  });

  it("closes on Escape without changing anything, and returns focus to the select", async () => {
    const { user, select } = await openDialog();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(updateApplicationStage).not.toHaveBeenCalled();
    expect(select).toHaveValue("s-applied");
    await waitFor(() => expect(select).toHaveFocus());
  });

  it("keeps keyboard focus inside the dialog", async () => {
    const { user, dialog, select } = await openDialog();
    await within(dialog).findAllByRole("radio");

    // The page behind is hidden from assistive technology and marked inert while it's open.
    expect(select.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(select.closest("[data-base-ui-inert]")).not.toBeNull();

    // Tab and Shift+Tab wrap around inside the dialog. Past either end, focus lands on one of
    // Base UI's hidden focus guards, which hands it back to the dialog asynchronously. A browser
    // finishes that before the next key press; in jsdom the next `user.tab()` can come first and
    // wrap from the guard to the start of the document, so wait for the hand-back each time.
    for (const shift of [false, true]) {
      for (let i = 0; i < 10; i++) {
        await user.tab({ shift });
        await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
      }
    }
  });

  it("rolls a failed rejection back to the previous stage", async () => {
    updateApplicationStage.mockResolvedValue({
      error: { detail: "Cannot move" },
      response: { status: 409 },
    });
    const { user, dialog } = await openDialog();
    await user.click(await within(dialog).findByRole("radio", { name: "Other" }));
    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Stage for Alex Mercer" })).toHaveValue(
        "s-applied"
      )
    );
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      "Couldn't move Alex Mercer to Rejected"
    );
  });

  it("offers a retry when the reasons can't be loaded", async () => {
    listRejectionReasons
      .mockResolvedValueOnce({ error: { detail: "Down" }, response: { status: 500 } })
      .mockResolvedValueOnce({ data: REASONS, response: { status: 200 } });
    const { user, dialog } = await openDialog();
    expect(
      await within(dialog).findByText(/Couldn't load the rejection reasons/)
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reject Alex Mercer" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findAllByRole("radio")).toHaveLength(REASONS.length);
  });
});
