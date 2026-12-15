import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { activateScorerModel, toast } = vi.hoisted(() => ({
  activateScorerModel: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/api", () => ({ activateScorerModel }));
vi.mock("@/components/ui/toast", () => ({ toast }));

import {
  ActivateModelDialog,
  describeActivationError,
  jobsQueuedText,
} from "./activate-model-dialog";
import { ACTIVE, OTHER } from "./model-card.test-utils";

function setup() {
  const onOpenChange = vi.fn();
  const onActivated = vi.fn();
  const user = userEvent.setup();
  render(
    <ActivateModelDialog
      current={ACTIVE}
      target={OTHER}
      open
      onOpenChange={onOpenChange}
      onActivated={onActivated}
    />
  );
  return { user, onOpenChange, onActivated };
}

beforeEach(() => vi.clearAllMocks());

describe("ActivateModelDialog", () => {
  it("warns about rescoring before it lets anyone confirm", async () => {
    setup();
    const dialog = await screen.findByRole("dialog", { name: "Switch the active scoring model?" });
    expect(dialog).toHaveTextContent(ACTIVE.version);
    expect(dialog).toHaveTextContent(OTHER.version);
    expect(screen.getByText("Every open job is rescored")).toBeInTheDocument();
    expect(screen.getByText(/Being rescored/)).toBeInTheDocument();
    expect(
      screen.getByText(/Scores, bands and the order of candidates can change/)
    ).toBeInTheDocument();
    expect(screen.getByText(/recorded in the audit log/)).toBeInTheDocument();
    // Closed and archived jobs are not queued, and the dialog says how they will look.
    expect(screen.getByText(/Closed and archived jobs are not queued/)).toBeInTheDocument();
    expect(screen.getByText(/On a closed or archived job nothing is queued/)).toHaveTextContent(
      "keep showing “Being rescored” with their old result"
    );
    expect(dialog).not.toHaveTextContent("keep their scores");
    expect(activateScorerModel).not.toHaveBeenCalled();
  });

  it("starts on Cancel and closes with Esc", async () => {
    const { user, onOpenChange } = setup();
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    // Focus moves in a frame after the dialog opens.
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("switches the model, tells how many jobs were queued and closes", async () => {
    activateScorerModel.mockResolvedValue({
      data: { model: { ...OTHER, active: true }, jobs_scheduled: 3 },
      response: { status: 200 },
    });
    const { user, onOpenChange, onActivated } = setup();
    await user.click(await screen.findByRole("button", { name: "Switch and rescore" }));

    await waitFor(() => expect(onActivated).toHaveBeenCalledWith({ ...OTHER, active: true }, 3));
    expect(activateScorerModel).toHaveBeenCalledWith(OTHER.version);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("3 jobs were queued for rescoring."),
      "Scoring model switched"
    );
  });

  it("stays open and explains a refusal", async () => {
    activateScorerModel.mockResolvedValue({
      error: { detail: "Scorer model is unavailable in this deployment." },
      response: { status: 409 },
    });
    const { user, onActivated } = setup();
    await user.click(await screen.findByRole("button", { name: "Switch and rescore" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This deployment can't load that model"
    );
    expect(onActivated).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("reports a network failure without closing", async () => {
    activateScorerModel.mockRejectedValue(new TypeError("fetch failed"));
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Switch and rescore" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("helpers", () => {
  it("words the refusals", () => {
    expect(describeActivationError({}, 403).title).toMatch(/Only admins/);
    expect(describeActivationError({}, 404).title).toMatch(/no longer available/);
    expect(describeActivationError({ detail: "Nope" }, 422).title).toBe("Nope");
  });

  it("counts queued jobs", () => {
    expect(jobsQueuedText(0)).toBe("No jobs needed rescoring.");
    expect(jobsQueuedText(1)).toBe("1 job was queued for rescoring.");
    expect(jobsQueuedText(4)).toBe("4 jobs were queued for rescoring.");
  });
});
