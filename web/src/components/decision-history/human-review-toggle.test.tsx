import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { updateHumanOnlyAssessment, toast, session } = vi.hoisted(() => ({
  updateHumanOnlyAssessment: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  session: { role: "recruiter" as "admin" | "recruiter" | "viewer" },
}));
vi.mock("@/api", () => ({ updateHumanOnlyAssessment }));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});

import { describeHumanReviewError, HumanReviewToggle } from "./human-review-toggle";

function setup(requested = false) {
  const onChanged = vi.fn();
  const user = userEvent.setup();
  render(
    <HumanReviewToggle
      applicationId="a1"
      candidateName="Alex Mercer"
      requested={requested}
      onChanged={onChanged}
    />
  );
  return { user, onChanged };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "recruiter";
});

describe("HumanReviewToggle (F-25)", () => {
  it("asks before recording, then records and reports the new state", async () => {
    updateHumanOnlyAssessment.mockResolvedValue({
      data: { id: "a1", human_only_assessment: true },
      response: { status: 200 },
    });
    const { user, onChanged } = setup(false);

    await user.click(screen.getByRole("switch", { name: "Candidate asked for a human review" }));
    const dialog = await screen.findByRole("dialog", { name: "Record a human review request?" });
    expect(dialog).toHaveTextContent(/whoever reviews it must assess it themselves/);
    expect(dialog).toHaveTextContent(/audit log/);
    expect(updateHumanOnlyAssessment).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Record request" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(updateHumanOnlyAssessment).toHaveBeenCalledWith("a1", { human_only_assessment: true });
    expect(toast.success).toHaveBeenCalled();
  });

  it("withdraws a request the same way", async () => {
    updateHumanOnlyAssessment.mockResolvedValue({
      data: { id: "a1", human_only_assessment: false },
      response: { status: 200 },
    });
    const { user } = setup(true);
    await user.click(screen.getByRole("switch"));
    await user.click(await screen.findByRole("button", { name: "Withdraw request" }));
    await waitFor(() =>
      expect(updateHumanOnlyAssessment).toHaveBeenCalledWith("a1", { human_only_assessment: false })
    );
  });

  it("changes nothing when cancelled", async () => {
    const { user } = setup(false);
    await user.click(screen.getByRole("switch"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(updateHumanOnlyAssessment).not.toHaveBeenCalled();
  });

  it("stays open and says why when the API refuses", async () => {
    updateHumanOnlyAssessment.mockResolvedValue({
      error: { detail: "Admin or recruiter privileges required" },
      response: { status: 403 },
    });
    const { user, onChanged } = setup(false);
    await user.click(screen.getByRole("switch"));
    await user.click(await screen.findByRole("button", { name: "Record request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Only admins and recruiters/);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("is not rendered at all for a viewer", () => {
    session.role = "viewer";
    setup(false);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("words the refusals", () => {
    expect(describeHumanReviewError({}, 404).title).toMatch(/no longer exists/);
    expect(describeHumanReviewError({ detail: "Nope" }, 422).title).toBe("Nope");
  });
});
