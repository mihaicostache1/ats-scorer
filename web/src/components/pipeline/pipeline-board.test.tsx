import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const {
  getJob,
  getJobStages,
  getRankedCandidates,
  getJobShortlist,
  updateApplicationStage,
  listRejectionReasons,
  toast,
  session,
} = vi.hoisted(() => ({
  getJob: vi.fn(),
  getJobStages: vi.fn(),
  getRankedCandidates: vi.fn(),
  getJobShortlist: vi.fn(),
  updateApplicationStage: vi.fn(),
  listRejectionReasons: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  session: { role: "recruiter" as "recruiter" | "viewer" },
}));

vi.mock("@/api", () => ({
  getJob,
  getJobStages,
  getRankedCandidates,
  getJobShortlist,
  updateApplicationStage,
  listRejectionReasons,
}));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", () => ({
  useSession: () => ({
    // Viewers can't move cards and can't open the full applicant list (docs/scope.md §4).
    can: (action: string) =>
      session.role !== "viewer" || (action !== "application:move" && action !== "candidate:read"),
  }),
}));

import { PipelineBoard } from "./pipeline-board";

const STAGES = [
  ["stage-1", "Applied", "applied"],
  ["stage-2", "Shortlisted", "screening"],
  ["stage-3", "Interview", "interview"],
  ["stage-4", "Offer", "offer"],
  ["stage-5", "Hired", "hired"],
  ["stage-6", "Rejected", "rejected"],
].map(([id, name, stage_type], index) => ({
  id,
  org_id: "org",
  job_id: null,
  name,
  stage_order: index + 1,
  stage_type,
}));
const STAGE_NAME = Object.fromEntries(STAGES.map((stage) => [stage.id, stage.name]));
const SHORTLISTED = ["stage-2", "stage-3", "stage-4", "stage-5"];

const REASONS = [
  { code: "relevant_experience", label: "Insufficient relevant experience" },
  { code: "other", label: "Other" },
];

interface Row {
  id: string;
  name: string;
  stageId: string;
  score: number | null;
}
let rows: Row[];

const toCard = (row: Row) => ({
  status: row.score === null ? "pending" : "scored",
  score: row.score,
  band: row.score === null ? null : "strong",
  model_version: "hybrid-1.2.0",
  computed_at: "2026-11-30T10:00:00Z",
  application_id: row.id,
  candidate_id: `cand-${row.id}`,
  full_name: row.name,
  stage_id: row.stageId,
  stage_name: STAGE_NAME[row.stageId],
  cv_status: "parsed",
  applied_at: "2026-11-20T10:00:00Z",
  experience_years: 5,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  pagination: {
    page: 1,
    per_page: 10,
    total_items: items.length,
    total_pages: items.length ? 1 : 0,
    has_next: false,
    has_prev: false,
    ...over,
  },
});

/** The three groups the ranked and shortlist endpoints answer with. */
function respond(match: (row: Row) => boolean) {
  const mine = rows.filter(match);
  return {
    data: {
      ranked: page(mine.filter((row) => row.score !== null).map(toCard)),
      needs_manual_review: page([]),
      unranked: page(mine.filter((row) => row.score === null).map(toCard)),
      advisory_note: "Advisory.",
    },
    response: { status: 200 },
  };
}

// `hidden: true`: while the rejection dialog is open the rest of the page is inert for role queries.
const column = (name: string) =>
  screen.getByRole("group", { name: new RegExp(`^${name}`), hidden: true });
const names = (name: string) =>
  within(column(name))
    .queryAllByRole("listitem", { hidden: true })
    .map((item) => within(item).getByText(/^(Alex|Jordan|Casey|Dana|Evan)/).textContent);
const count = (name: string) =>
  within(column(name))
    .getByText(
      (_, element) =>
        element?.tagName === "P" && /^\d+ candidates?$/.test(element.textContent ?? "")
    )
    .textContent?.replace(/\D+/g, "");

async function chooseStage(
  user: ReturnType<typeof userEvent.setup>,
  from: string,
  candidate: string,
  to: RegExp | string
) {
  await user.click(
    within(column(from)).getByRole("button", { name: `Move ${candidate} to another stage` })
  );
  await user.click(await screen.findByRole("menuitem", { name: to }));
}

async function renderBoard() {
  render(<PipelineBoard jobId="job-1" />);
  await screen.findByRole("group", { name: /^Applied/ });
  await waitFor(() => expect(within(column("Applied")).queryByRole("status")).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "recruiter";
  rows = [
    { id: "app-1", name: "Alex Mercer", stageId: "stage-1", score: 88 },
    { id: "app-2", name: "Jordan Lee", stageId: "stage-1", score: 70 },
    { id: "app-3", name: "Casey Reed", stageId: "stage-3", score: null },
    { id: "app-4", name: "Dana Cole", stageId: "stage-5", score: 90 },
    { id: "app-5", name: "Evan Ford", stageId: "stage-6", score: 30 },
  ];
  getJob.mockResolvedValue({
    data: { id: "job-1", title: "Senior Backend Engineer" },
    response: { status: 200 },
  });
  getJobStages.mockResolvedValue({ data: [...STAGES].reverse(), response: { status: 200 } });
  getRankedCandidates.mockImplementation(async (_job: string, query: { stage_id: string }) =>
    respond((row) => row.stageId === query.stage_id)
  );
  getJobShortlist.mockImplementation(async () =>
    respond((row) => SHORTLISTED.includes(row.stageId))
  );
  listRejectionReasons.mockResolvedValue({ data: REASONS, response: { status: 200 } });
  updateApplicationStage.mockImplementation(
    async (id: string, body: { stage_id: string; reason?: string | null }) => {
      const row = rows.find((candidate) => candidate.id === id)!;
      row.stageId = body.stage_id;
      return { data: { id, stage_id: body.stage_id }, response: { status: 200 } };
    }
  );
});

describe("the board", () => {
  it("shows a column for every stage in pipeline order, with each stage's own candidates", async () => {
    await renderBoard();

    expect(
      screen.getAllByRole("group").map((group) => group.getAttribute("data-stage-id"))
    ).toEqual(["stage-1", "stage-2", "stage-3", "stage-4", "stage-5", "stage-6"]);
    expect(names("Applied")).toEqual(["Alex Mercer", "Jordan Lee"]);
    expect(names("Interview")).toEqual(["Casey Reed"]);
    expect(count("Applied")).toBe("2");
    expect(count("Shortlisted")).toBe("0");
    expect(within(column("Shortlisted")).getByText(/Nobody here yet/)).toBeInTheDocument();
    // One request per stage, a page each: nothing reads the whole job.
    expect(getRankedCandidates).toHaveBeenCalledTimes(6);
    expect(getRankedCandidates).toHaveBeenCalledWith("job-1", {
      stage_id: "stage-1",
      per_page: 10,
      page: 1,
    });
  });

  it("scores are shown in words and as advisory, and candidates link to their profile", async () => {
    await renderBoard();

    expect(screen.getByText(/Scores are advisory/)).toBeInTheDocument();
    expect(within(column("Interview")).getByText("Not scored yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Alex Mercer" })).toHaveAttribute(
      "href",
      "/candidates/cand-app-1"
    );
  });

  it("keeps working when one column fails to load, and retries just that column", async () => {
    getRankedCandidates.mockImplementation(async (_job: string, query: { stage_id: string }) =>
      query.stage_id === "stage-3"
        ? { error: { detail: "Boom" }, response: { status: 500 } }
        : respond((row) => row.stageId === query.stage_id)
    );
    const user = userEvent.setup();
    await renderBoard();

    expect(names("Applied")).toEqual(["Alex Mercer", "Jordan Lee"]);
    const failed = await within(column("Interview")).findByRole("alert");
    expect(failed).toHaveTextContent("Couldn't load Interview");

    getRankedCandidates.mockImplementation(async (_job: string, query: { stage_id: string }) =>
      respond((row) => row.stageId === query.stage_id)
    );
    await user.click(within(failed).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(names("Interview")).toEqual(["Casey Reed"]));
  });

  it("loads a column's next page on request, and only that column's", async () => {
    getRankedCandidates.mockImplementation(
      async (_job: string, query: { stage_id: string; page?: number }) => {
        if (query.stage_id !== "stage-1") return respond((row) => row.stageId === query.stage_id);
        const second = query.page === 2;
        const items = second
          ? [toCard({ id: "app-9", name: "Evelyn Hart", stageId: "stage-1", score: 55 })]
          : [toCard(rows[0])];
        return {
          data: {
            ranked: page(items, { page: query.page ?? 1, total_items: 11, total_pages: 2 }),
            needs_manual_review: page([]),
            unranked: page([]),
            advisory_note: "Advisory.",
          },
          response: { status: 200 },
        };
      }
    );
    const user = userEvent.setup();
    await renderBoard();

    expect(count("Applied")).toBe("11");
    await user.click(within(column("Applied")).getByRole("button", { name: /Show more/ }));

    await waitFor(() => expect(within(column("Applied")).getByText("Evelyn Hart")).toBeVisible());
    expect(within(column("Applied")).getByText("Alex Mercer")).toBeVisible();
    expect(getRankedCandidates).toHaveBeenCalledWith("job-1", {
      stage_id: "stage-1",
      per_page: 10,
      page: 2,
    });
    expect(within(column("Applied")).queryByRole("button", { name: /Show more/ })).toBeNull();
  });
});

describe("moving a card with the Move menu (the same move as dragging)", () => {
  it("moves it at once, sends the stage to the API, then agrees with the server", async () => {
    let finish!: () => void;
    updateApplicationStage.mockImplementationOnce(
      (id: string, body: { stage_id: string }) =>
        new Promise((resolve) => {
          finish = () => {
            rows.find((row) => row.id === id)!.stageId = body.stage_id;
            resolve({ data: { id, stage_id: body.stage_id }, response: { status: 200 } });
          };
        })
    );
    const user = userEvent.setup();
    await renderBoard();

    await chooseStage(user, "Applied", "Alex Mercer", "Interview");

    // Optimistic: already in Interview, with both counts following, before the API answers.
    expect(names("Interview")).toEqual(["Alex Mercer", "Casey Reed"]);
    expect(names("Applied")).toEqual(["Jordan Lee"]);
    expect(count("Interview")).toBe("2");
    expect(count("Applied")).toBe("1");
    expect(updateApplicationStage).toHaveBeenCalledWith("app-1", {
      stage_id: "stage-3",
      reason: null,
      note: null,
    });

    getRankedCandidates.mockClear();
    finish();
    await waitFor(() =>
      expect(screen.getByText("Moved Alex Mercer to Interview.")).toBeInTheDocument()
    );
    // Both columns are read again; the card stays where the server now has it.
    await waitFor(() => expect(getRankedCandidates).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(names("Interview")).toEqual(["Alex Mercer", "Casey Reed"]));
    expect(count("Interview")).toBe("2");
    expect(count("Applied")).toBe("1");
  });

  it("puts the card back, with a toast and an announcement, when the API refuses", async () => {
    updateApplicationStage.mockResolvedValue({
      error: { detail: "Cannot move an application from Applied (active)." },
      response: { status: 409 },
    });
    const user = userEvent.setup();
    await renderBoard();

    await chooseStage(user, "Applied", "Alex Mercer", "Interview");

    await waitFor(() => expect(names("Applied")).toEqual(["Alex Mercer", "Jordan Lee"]));
    expect(names("Interview")).toEqual(["Casey Reed"]);
    expect(count("Applied")).toBe("2");
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Alex Mercer can't be moved from Applied"),
      "Couldn't move Alex Mercer to Interview"
    );
    expect(screen.getByText(/^Couldn't move Alex Mercer to Interview\./)).toBeInTheDocument();
  });

  it("lists every other stage, and says that Rejected asks for a reason", async () => {
    const user = userEvent.setup();
    await renderBoard();

    await user.click(
      within(column("Applied")).getByRole("button", { name: "Move Alex Mercer to another stage" })
    );
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toEqual([
      "Shortlisted",
      "Interview",
      "Offer",
      "Hired",
      "Rejected… (asks for a reason)",
    ]);
  });
});

describe("rejecting by moving a card to Rejected", () => {
  it("asks for a reason first, and sends nothing until it has one", async () => {
    const user = userEvent.setup();
    await renderBoard();

    await chooseStage(user, "Applied", "Alex Mercer", /^Rejected/);

    const dialog = await screen.findByRole("dialog", { name: /Reject Alex Mercer/ });
    expect(updateApplicationStage).not.toHaveBeenCalled();
    // The card waits in Rejected, marked, so it is clear what confirming does.
    expect(names("Rejected")).toContain("Alex Mercer");
    expect(within(column("Rejected")).getByText("Waiting for a reason")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Rejected is a final stage");
  });

  it("snaps the card back to where it was when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    await renderBoard();
    await chooseStage(user, "Applied", "Alex Mercer", /^Rejected/);
    const dialog = await screen.findByRole("dialog", { name: /Reject Alex Mercer/ });

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names("Applied")).toEqual(["Alex Mercer", "Jordan Lee"]);
    expect(names("Rejected")).toEqual(["Evan Ford"]);
    expect(count("Applied")).toBe("2");
    expect(updateApplicationStage).not.toHaveBeenCalled();
    expect(screen.queryByText("Waiting for a reason")).toBeNull();
  });

  it("snaps back on Escape, too", async () => {
    const user = userEvent.setup();
    await renderBoard();
    await chooseStage(user, "Applied", "Alex Mercer", /^Rejected/);
    await screen.findByRole("dialog", { name: /Reject Alex Mercer/ });

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names("Applied")).toEqual(["Alex Mercer", "Jordan Lee"]);
    expect(updateApplicationStage).not.toHaveBeenCalled();
  });

  it("requires a reason, then sends it with the note and locks the card in Rejected", async () => {
    const user = userEvent.setup();
    await renderBoard();
    await chooseStage(user, "Applied", "Alex Mercer", /^Rejected/);
    const dialog = await screen.findByRole("dialog", { name: /Reject Alex Mercer/ });
    await within(dialog).findByRole("radio", { name: "Other" });

    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));
    expect(
      within(dialog).getByText("Choose a reason to reject this candidate.")
    ).toBeInTheDocument();
    expect(updateApplicationStage).not.toHaveBeenCalled();

    await user.click(
      within(dialog).getByRole("radio", { name: "Insufficient relevant experience" })
    );
    await user.type(within(dialog).getByRole("textbox", { name: /Note/ }), "Too junior");
    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));

    await waitFor(() =>
      expect(updateApplicationStage).toHaveBeenCalledWith("app-1", {
        stage_id: "stage-6",
        reason: "relevant_experience",
        note: "Too junior",
      })
    );
    await waitFor(() =>
      expect(screen.getByText("Moved Alex Mercer to Rejected.")).toBeInTheDocument()
    );
    expect(names("Rejected")).toEqual(["Alex Mercer", "Evan Ford"]);
    // Final: no handle, no menu.
    expect(screen.queryByRole("button", { name: "Move Alex Mercer to another stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Drag Alex Mercer" })).toBeNull();
  });
});

describe("final stages", () => {
  it("lock Hired and Rejected cards: no handle, no Move menu, and they say so", async () => {
    await renderBoard();

    for (const person of ["Dana Cole", "Evan Ford"]) {
      expect(screen.queryByRole("button", { name: `Drag ${person}` })).toBeNull();
      expect(screen.queryByRole("button", { name: `Move ${person} to another stage` })).toBeNull();
    }
    expect(within(column("Hired")).getByText(/Final stage/)).toBeInTheDocument();
    expect(within(column("Rejected")).getByText(/Final stage/)).toBeInTheDocument();
    expect(column("Hired")).toHaveAccessibleName(/a final stage/);
    // Candidates who can still move have both.
    expect(screen.getByRole("button", { name: "Drag Alex Mercer" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Move Alex Mercer to another stage" })
    ).toBeInTheDocument();
  });

  it("lock a card as soon as it is moved into Hired", async () => {
    const user = userEvent.setup();
    await renderBoard();

    await chooseStage(user, "Applied", "Jordan Lee", "Hired");

    await waitFor(() => expect(names("Hired")).toContain("Jordan Lee"));
    expect(screen.queryByRole("button", { name: "Move Jordan Lee to another stage" })).toBeNull();
  });
});

describe("a viewer's board", () => {
  beforeEach(() => {
    session.role = "viewer";
  });

  it("is read-only and shows only the shortlist stages, from the shortlist endpoint", async () => {
    render(<PipelineBoard jobId="job-1" />);
    await screen.findByRole("group", { name: /^Interview/ });
    await waitFor(() => expect(names("Interview")).toEqual(["Casey Reed"]));

    expect(
      screen.getAllByRole("group").map((group) => group.getAttribute("data-stage-id"))
    ).toEqual(["stage-2", "stage-3", "stage-4", "stage-5"]);
    expect(screen.queryByRole("group", { name: /^Applied/ })).toBeNull();
    expect(screen.queryByRole("group", { name: /^Rejected/ })).toBeNull();
    expect(screen.queryByText("Alex Mercer")).toBeNull();
    expect(names("Hired")).toEqual(["Dana Cole"]);

    expect(getJobShortlist).toHaveBeenCalled();
    expect(getRankedCandidates).not.toHaveBeenCalled();
    expect(screen.getByText(/shortlisted candidates only/)).toBeInTheDocument();
  });

  it("has no drag handles, Move menus, dialog or links to profiles", async () => {
    render(<PipelineBoard jobId="job-1" />);
    await waitFor(() => expect(names("Interview")).toEqual(["Casey Reed"]));

    expect(screen.queryByRole("button", { name: /^Drag / })).toBeNull();
    expect(screen.queryByRole("button", { name: /to another stage/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Casey Reed" })).toBeNull();
    expect(screen.queryByText(/Final stage/)).toBeNull();
    expect(screen.queryByText(/Drag by the handle/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listRejectionReasons).not.toHaveBeenCalled();
  });
});

describe("loading and missing jobs", () => {
  it("says the job wasn't found when the API says so", async () => {
    getJob.mockResolvedValue({ error: { detail: "Not found" }, response: { status: 404 } });
    getJobStages.mockResolvedValue({ error: { detail: "Not found" }, response: { status: 404 } });
    render(<PipelineBoard jobId="job-1" />);

    expect(await screen.findByRole("heading", { name: "Job not found" })).toBeInTheDocument();
    expect(getRankedCandidates).not.toHaveBeenCalled();
  });

  it("offers a retry when the stages can't be loaded", async () => {
    getJobStages.mockResolvedValueOnce({ error: { detail: "Boom" }, response: { status: 500 } });
    const user = userEvent.setup();
    render(<PipelineBoard jobId="job-1" />);

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("group", { name: /^Applied/ })).toBeInTheDocument();
  });
});
