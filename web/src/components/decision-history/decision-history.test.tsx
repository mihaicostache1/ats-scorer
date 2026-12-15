import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  getApplication: vi.fn(),
  getApplicationHistory: vi.fn(),
  getJobStages: vi.fn(),
  listRejectionReasons: vi.fn(),
  listUsers: vi.fn(),
  session: { role: "recruiter" as "admin" | "recruiter" | "viewer", id: "me" },
}));
vi.mock("@/api", () => ({
  getApplication: api.getApplication,
  getApplicationHistory: api.getApplicationHistory,
  getJobStages: api.getJobStages,
  listRejectionReasons: api.listRejectionReasons,
  listUsers: api.listUsers,
}));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return {
    useSession: () => ({
      can: (action: never) => can(api.session.role, action),
      user: { id: api.session.id, role: api.session.role },
    }),
  };
});

import { DecisionHistory } from "./decision-history";

const ok = <T,>(data: T) => ({ data, response: { status: 200 } });
const stage = (id: string, name: string, order: number) => ({
  id,
  org_id: "o",
  job_id: "j",
  name,
  stage_order: order,
  stage_type: "custom",
});

const NOTE = "Internal: candidate asked about salary";
const HISTORY = [
  {
    id: "h1",
    application_id: "a1",
    from_stage_id: null,
    to_stage_id: "s1",
    reason: null,
    note: null,
    overall_score: null,
    model_version: null,
    moved_by: null,
    moved_at: "2026-11-01T09:00:00Z",
  },
  {
    id: "h2",
    application_id: "a1",
    from_stage_id: "s1",
    to_stage_id: "s2",
    reason: "assessment",
    note: NOTE,
    overall_score: 74.2,
    model_version: "hybrid-1.2.0+w.c754da5b",
    moved_by: "other",
    moved_at: "2026-11-03T10:30:00Z",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  api.session.role = "recruiter";
  api.getApplication.mockResolvedValue(ok({ id: "a1", job_id: "j", human_only_assessment: false }));
  api.getApplicationHistory.mockResolvedValue(ok(HISTORY));
  api.getJobStages.mockResolvedValue(ok([stage("s1", "Applied", 1), stage("s2", "Screening", 2)]));
  api.listRejectionReasons.mockResolvedValue(
    ok([{ code: "assessment", label: "Failed assessment" }])
  );
  api.listUsers.mockResolvedValue(ok({ items: [{ id: "other", full_name: "Maya Okafor" }] }));
});

describe("DecisionHistory (F-25)", () => {
  it("lists every move oldest first, with when, who, why and the score then", async () => {
    render(<DecisionHistory applicationId="a1" />);
    const list = await screen.findByRole("list", { name: /Decision history/ });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    expect(items[0]).toHaveTextContent("Applied");
    expect(items[0]).toHaveTextContent(/Score then\s*none yet/);
    expect(items[1]).toHaveTextContent("Moved from Applied to Screening");
    expect(items[1]).toHaveTextContent("current stage");
    expect(items[1]).toHaveTextContent(/Score then\s*74\/100/);
    expect(items[1]).toHaveTextContent("Reason: Failed assessment");
    expect(items[1]).toHaveTextContent(`Note: ${NOTE}`);
    expect(within(items[1]).getByText("Nov 3, 2026, 10:30 UTC")).toHaveAttribute(
      "datetime",
      "2026-11-03T10:30:00Z"
    );
  });

  it("tells a recruiter 'A team member', since only admins can look names up", async () => {
    render(<DecisionHistory applicationId="a1" />);
    expect(await screen.findByText("A team member")).toBeInTheDocument();
    expect(api.listUsers).not.toHaveBeenCalled();
  });

  it("shows names to an admin", async () => {
    api.session.role = "admin";
    render(<DecisionHistory applicationId="a1" />);
    expect(await screen.findByText("Maya Okafor")).toBeInTheDocument();
    expect(api.listUsers).toHaveBeenCalled();
  });

  it("gives a viewer stages, dates and scores only: no note, reason, actor or model", async () => {
    api.session.role = "viewer";
    const { container } = render(<DecisionHistory applicationId="a1" />);
    const list = await screen.findByRole("list", { name: /Decision history/ });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(/You see a limited history/)).toBeInTheDocument();
    expect(container).toHaveTextContent(/Score then\s*74\/100/);

    const text = container.textContent ?? "";
    for (const restricted of [
      NOTE,
      "Failed assessment",
      "Maya Okafor",
      "A team member",
      "hybrid-1.2.0",
    ]) {
      expect(text).not.toContain(restricted);
    }
    // What a viewer does not see is not even requested.
    expect(api.listRejectionReasons).not.toHaveBeenCalled();
    expect(api.listUsers).not.toHaveBeenCalled();
  });

  it("shows the human review badge, and the empty and error states", async () => {
    api.getApplication.mockResolvedValue(
      ok({ id: "a1", job_id: "j", human_only_assessment: true })
    );
    api.getApplicationHistory.mockResolvedValue(ok([]));
    render(<DecisionHistory applicationId="a1" />);
    expect(await screen.findByText("Human review requested")).toBeInTheDocument();
    expect(screen.getByText("No decisions recorded yet")).toBeInTheDocument();
  });

  it("explains a failure and can retry", async () => {
    const user = userEvent.setup();
    api.getApplicationHistory.mockResolvedValueOnce({
      error: { detail: "Boom" },
      response: { status: 500 },
    });
    render(<DecisionHistory applicationId="a1" />);
    expect(await screen.findByText("Couldn't load the decision history")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByRole("list", { name: /Decision history/ })).toBeInTheDocument();
  });
});
