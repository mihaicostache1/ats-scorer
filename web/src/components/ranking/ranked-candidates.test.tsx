import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const {
  push,
  replace,
  getRankedCandidates,
  getJob,
  getApplicationScore,
  getJobStages,
  listApplications,
  updateApplicationStage,
  listRejectionReasons,
  toast,
  url,
} = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  getRankedCandidates: vi.fn(),
  getJob: vi.fn(),
  getApplicationScore: vi.fn(),
  getJobStages: vi.fn(),
  listApplications: vi.fn(),
  updateApplicationStage: vi.fn(),
  listRejectionReasons: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  url: { search: "" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/jobs/job-1/candidates",
  useSearchParams: () => new URLSearchParams(url.search),
}));
vi.mock("@/api", () => ({
  getRankedCandidates,
  getJob,
  getApplicationScore,
  getJobStages,
  listApplications,
  updateApplicationStage,
  listRejectionReasons,
}));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", () => ({ useSession: () => ({ can: () => true }) }));

import { BAND_HELP } from "@/components/scoring/bands";
import { EXAMPLE_SCORE } from "@/components/scoring/score-fixture.test-utils";
import { RankedCandidates } from "./ranked-candidates";

const ADVISORY =
  "This score is advisory: it ranks candidates for this job and is not a chance of passing screening. It can be wrong and does not reject anyone. Read the CV before you decide.";

let seq = 0;
function candidate(over: Record<string, unknown> = {}) {
  seq += 1;
  return {
    status: "scored",
    score: 74.2,
    band: "strong",
    model_version: "hybrid-1.2.0",
    computed_at: "2026-11-30T10:00:00Z",
    application_id: `app-${seq}`,
    candidate_id: `cand-${seq}`,
    full_name: `Candidate ${seq}`,
    stage_id: "stage-1",
    stage_name: "Applied",
    cv_status: "parsed",
    applied_at: "2026-11-20T10:00:00Z",
    experience_years: 5.5,
    ...over,
  };
}

function group(items: unknown[], over: Record<string, unknown> = {}) {
  return {
    items,
    pagination: {
      page: 1,
      per_page: 20,
      total_items: items.length,
      total_pages: items.length ? 1 : 0,
      has_next: false,
      has_prev: false,
      ...over,
    },
  };
}

function response(over: Record<string, unknown> = {}) {
  return {
    data: {
      ranked: group([
        candidate({ full_name: "Alex Mercer", score: 88.5, band: "strong" }),
        candidate({ full_name: "Jordan Lee", score: 69.99, band: "moderate" }),
        candidate({ full_name: "Taylor Smith", score: 41, band: "weak" }),
      ]),
      needs_manual_review: group([
        candidate({
          full_name: "Riley Fox",
          status: "needs_manual_review",
          score: null,
          band: null,
          cv_status: "failed",
          experience_years: null,
        }),
        candidate({
          full_name: "Sam Park",
          status: "needs_manual_review",
          score: null,
          band: null,
          cv_status: "needs_review",
          experience_years: null,
        }),
      ]),
      unranked: group([
        candidate({ full_name: "Casey Reed", status: "pending", score: null, band: null }),
      ]),
      advisory_note: ADVISORY,
      ...over,
    },
    response: { status: 200 },
  };
}

const STAGES = [
  ["stage-1", "Applied", "applied"],
  ["stage-2", "Shortlisted", "screening"],
  ["stage-3", "Interview", "interview"],
  ["stage-4", "Offer", "offer"],
  ["stage-5", "Hired", "hired"],
  ["stage-6", "Rejected", "rejected"],
].map(([id, name, stage_type], i) => ({
  id,
  org_id: "org",
  job_id: null,
  name,
  stage_order: i + 1,
  stage_type,
}));
/** Applications per stage, as `GET /applications?job_id=&stage_id=` reports them. */
let stageTotals: Record<string, number> = {};

beforeEach(() => {
  vi.clearAllMocks();
  url.search = "";
  getJob.mockResolvedValue({
    data: { id: "job-1", title: "Senior Backend Engineer" },
    response: { status: 200 },
  });
  getJobStages.mockResolvedValue({ data: [...STAGES].reverse(), response: { status: 200 } });
  stageTotals = {
    "stage-1": 6,
    "stage-2": 0,
    "stage-3": 0,
    "stage-4": 0,
    "stage-5": 0,
    "stage-6": 0,
  };
  listApplications.mockImplementation(async ({ stage_id }: { stage_id: string }) => ({
    data: {
      items: [],
      pagination: {
        page: 1,
        per_page: 1,
        total_items: stageTotals[stage_id] ?? 0,
        total_pages: 1,
        has_next: false,
        has_prev: false,
      },
    },
    response: { status: 200 },
  }));
});

/** The tab for a stage, e.g. "Applied", "6 candidates". */
const tab = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: "Filter by stage" })).getByRole("button", { name });

describe("Stage controls on the ranked list (F-16)", () => {
  it("shows stage tabs with live counts, in pipeline order", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    // The first render in this file is also the slowest (cold imports); the default 1s wait is not
    // enough when the whole suite runs in parallel on a busy machine.
    await waitFor(() => expect(tab(/^Applied, 6 candidates$/)).toBeInTheDocument(), {
      timeout: 5000,
    });
    const names = within(screen.getByRole("navigation", { name: "Filter by stage" }))
      .getAllByRole("button")
      .map((b) => b.textContent?.replace(/[\d…–].*$/, "").trim());
    expect(names).toEqual(["All stages", ...STAGES.map((s) => s.name)]);
    expect(tab(/^All stages, 6 candidates$/)).toHaveAttribute("aria-pressed", "true");
    expect(tab(/^Rejected, 0 candidates$/)).toHaveAttribute("aria-pressed", "false");
  });

  it("filters by stage through the URL and resets the pages", async () => {
    url.search = "ranked_page=2";
    const base = response();
    getRankedCandidates.mockResolvedValue({
      ...base,
      data: {
        ...base.data,
        ranked: group(base.data.ranked.items, {
          page: 2,
          total_items: 45,
          total_pages: 3,
          has_next: true,
          has_prev: true,
        }),
      },
    });
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    await user.click(await screen.findByRole("button", { name: /^Interview, 0 candidates$/ }));
    expect(push).toHaveBeenCalledWith("/jobs/job-1/candidates?stage=stage-3", { scroll: false });
  });

  it("asks the API for the selected stage", async () => {
    url.search = "stage=stage-3";
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    await waitFor(() =>
      expect(getRankedCandidates).toHaveBeenCalledWith(
        "job-1",
        expect.objectContaining({ stage_id: "stage-3" })
      )
    );
    await waitFor(() => expect(tab(/^Interview/)).toHaveAttribute("aria-pressed", "true"));
  });

  it("drops an unknown stage from the URL", async () => {
    url.search = "stage=not-a-stage";
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/jobs/job-1/candidates", { scroll: false })
    );
  });

  it("moves a row optimistically, updates the counts, and refetches once confirmed", async () => {
    const ranked = response();
    const alex = ranked.data.ranked.items[0] as { application_id: string };
    getRankedCandidates.mockResolvedValue(ranked);
    let confirm!: (value: unknown) => void;
    updateApplicationStage.mockReturnValue(new Promise((resolve) => (confirm = resolve)));
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    const select = await screen.findByRole("combobox", { name: "Stage for Alex Mercer" });
    await waitFor(() => expect(tab(/^Applied, 6/)).toBeInTheDocument());
    const rankedCalls = getRankedCandidates.mock.calls.length;
    await user.selectOptions(select, "stage-2");

    expect(select).toHaveValue("stage-2");
    expect(tab(/^Applied, 5 candidates$/)).toBeInTheDocument();
    expect(tab(/^Shortlisted, 1 candidate$/)).toBeInTheDocument();
    expect(updateApplicationStage).toHaveBeenCalledWith(alex.application_id, {
      stage_id: "stage-2",
      reason: null,
      note: null,
    });

    stageTotals = { ...stageTotals, "stage-1": 5, "stage-2": 1 };
    confirm({
      data: { id: alex.application_id, stage_id: "stage-2", status: "active" },
      response: { status: 200 },
    });
    await waitFor(() => expect(getRankedCandidates.mock.calls.length).toBeGreaterThan(rankedCalls));
    await waitFor(() => expect(tab(/^Shortlisted, 1 candidate$/)).toBeInTheDocument());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("rolls the row and the counts back when the move fails", async () => {
    getRankedCandidates.mockResolvedValue(response());
    updateApplicationStage.mockResolvedValue({
      error: { detail: "Cannot move an application from Rejected (rejected)." },
      response: { status: 409 },
    });
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    const select = await screen.findByRole("combobox", { name: "Stage for Alex Mercer" });
    await waitFor(() => expect(tab(/^Applied, 6/)).toBeInTheDocument());
    await user.selectOptions(select, "stage-3");

    await waitFor(() => expect(select).toHaveValue("stage-1"));
    expect(tab(/^Applied, 6 candidates$/)).toBeInTheDocument();
    expect(tab(/^Interview, 0 candidates$/)).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Alex Mercer can't be moved from Applied."),
      "Couldn't move Alex Mercer to Interview"
    );
  });

  it("shows a stage-specific empty state for an empty filter", async () => {
    url.search = "stage=stage-6";
    const empty = {
      items: [],
      pagination: {
        page: 1,
        per_page: 20,
        total_items: 0,
        total_pages: 0,
        has_next: false,
        has_prev: false,
      },
    };
    getRankedCandidates.mockResolvedValue({
      data: { ranked: empty, needs_manual_review: empty, unranked: empty, advisory_note: ADVISORY },
      response: { status: 200 },
    });
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    expect(await screen.findByText("No candidates in Rejected")).toBeInTheDocument();
    expect(
      screen.queryByText("No candidates have applied to this job yet")
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all stages" }));
    expect(push).toHaveBeenCalledWith("/jobs/job-1/candidates", { scroll: false });
  });
});

describe("RankedCandidates (F-14)", () => {
  it("shows score and band with the L-18 wording, rounded down, with no percent sign", async () => {
    getRankedCandidates.mockResolvedValue(response());
    const { container } = render(<RankedCandidates jobId="job-1" />);

    const ranked = await screen.findByRole("region", { name: /^Ranked$/ });
    const rows = within(ranked).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("#1");
    expect(rows[0]).toHaveTextContent("Alex Mercer");
    expect(rows[0]).toHaveTextContent("88·Strong match");
    expect(rows[1]).toHaveTextContent("69·Moderate match");
    expect(rows[2]).toHaveTextContent("41·Weak match");
    expect(rows[0]).toHaveTextContent("Applied");
    expect(rows[0]).toHaveTextContent("Parsed");
    expect(container.textContent).not.toContain("%");
  });

  it("puts failed and needs-review CVs in their own group with a count and no score", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    const review = await screen.findByRole("region", { name: /Needs manual review/ });
    expect(within(review).getByLabelText("2 candidates")).toBeInTheDocument();
    expect(within(review).getByText("Riley Fox")).toBeInTheDocument();
    expect(within(review).getByText("Failed")).toBeInTheDocument();
    expect(within(review).getByText("Needs review")).toBeInTheDocument();
    expect(within(review).queryByText(/match/)).not.toBeInTheDocument();

    const strip = screen.getByRole("navigation", { name: "Candidate groups" });
    expect(within(strip).getByRole("link", { name: /Needs manual review\s*2/ })).toHaveAttribute(
      "href",
      "#needs-review"
    );
  });

  it("labels the list advisory and shows the API's note verbatim", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    expect(await screen.findByRole("note", { name: "About these scores" })).toHaveTextContent(
      ADVISORY
    );
    expect(screen.getByText("Advisory")).toBeInTheDocument();
    expect(await screen.findAllByText("Senior Backend Engineer")).not.toHaveLength(0);
  });

  it("keeps the advisory label while loading", () => {
    getRankedCandidates.mockReturnValue(new Promise(() => {}));
    render(<RankedCandidates jobId="job-1" />);
    expect(screen.getByText("Advisory")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading ranked candidates" })).toBeInTheDocument();
  });

  it("shows an error with retry, and keeps the advisory label", async () => {
    getRankedCandidates.mockResolvedValueOnce({
      error: { detail: "Boom" },
      response: { status: 500 },
    });
    getRankedCandidates.mockResolvedValueOnce(response());
    render(<RankedCandidates jobId="job-1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the ranked list");
    expect(screen.getByText("Advisory")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByText("Alex Mercer")).toBeInTheDocument();
    expect(getRankedCandidates).toHaveBeenCalledTimes(2);
  });

  it("shows not found for a 404 and a permission message for a 403", async () => {
    getRankedCandidates.mockResolvedValue({
      error: { detail: "Job not found" },
      response: { status: 404 },
    });
    const { unmount } = render(<RankedCandidates jobId="job-1" />);
    expect(await screen.findByText("Job not found")).toBeInTheDocument();
    unmount();

    getRankedCandidates.mockResolvedValue({
      error: { detail: "Forbidden" },
      response: { status: 403 },
    });
    render(<RankedCandidates jobId="job-1" />);
    expect(await screen.findByText("You can't see this list")).toBeInTheDocument();
  });

  it("shows an empty state when the job has no candidates", async () => {
    getRankedCandidates.mockResolvedValue(
      response({ ranked: group([]), needs_manual_review: group([]), unranked: group([]) })
    );
    render(<RankedCandidates jobId="job-1" />);
    expect(
      await screen.findByText("No candidates have applied to this job yet")
    ).toBeInTheDocument();
    expect(screen.getByRole("note", { name: "About these scores" })).toBeInTheDocument();
  });

  it("pages each group on its own and keeps the others' pages in the URL", async () => {
    url.search = "review_page=2";
    const base = response();
    getRankedCandidates.mockResolvedValue({
      ...base,
      data: {
        ...base.data,
        ranked: group(base.data.ranked.items, {
          total_items: 45,
          total_pages: 3,
          has_next: true,
        }),
        needs_manual_review: group(base.data.needs_manual_review.items, {
          page: 2,
          total_items: 22,
          total_pages: 2,
          has_prev: true,
        }),
      },
    });
    render(<RankedCandidates jobId="job-1" />);

    await waitFor(() =>
      expect(getRankedCandidates).toHaveBeenCalledWith("job-1", {
        ranked_page: 1,
        review_page: 2,
        unranked_page: 1,
        per_page: 20,
        sort_by: "score",
        sort_order: "desc",
      })
    );
    const ranked = await screen.findByRole("region", { name: /^Ranked$/ });
    await userEvent.click(within(ranked).getByRole("button", { name: /next/i }));
    expect(push).toHaveBeenCalledWith("/jobs/job-1/candidates?ranked_page=2&review_page=2", {
      scroll: false,
    });
  });

  it("opens the score explanation from a ranked row, by keyboard, and returns focus", async () => {
    const ranked = response();
    const alex = ranked.data.ranked.items[0] as { application_id: string; candidate_id: string };
    getRankedCandidates.mockResolvedValue(ranked);
    getApplicationScore.mockResolvedValue({ data: EXAMPLE_SCORE, response: { status: 200 } });
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    const trigger = await screen.findByRole("button", { name: "Why this score: Alex Mercer" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    trigger.focus();
    await user.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", { name: "Score explanation" });
    expect(dialog).toHaveAccessibleDescription(/Alex Mercer · Senior Backend Engineer/);
    expect(await within(dialog).findByRole("meter", { name: "Skills" })).toBeInTheDocument();
    expect(getApplicationScore).toHaveBeenCalledWith(alex.application_id);
    expect(within(dialog).getByRole("link", { name: "Open candidate profile" })).toHaveAttribute(
      "href",
      `/candidates/${alex.candidate_id}`
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("offers no explanation for candidates without a score", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    await screen.findByText("Alex Mercer");
    expect(screen.queryByRole("button", { name: /Why this score: Riley Fox/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Why this score: Casey Reed/ })).toBeNull();
  });

  it("uses none of the words L-18 rules out near a score", async () => {
    getRankedCandidates.mockResolvedValue(response());
    const { container } = render(<RankedCandidates jobId="job-1" />);
    await screen.findByText("Alex Mercer");

    // Only this page's own copy is checked. The advisory note and the band help are reviewed
    // templates shown verbatim (they say what the score is *not*), and "Failed" is the CV parse
    // status, which is about the file rather than the score.
    const text = (container.textContent ?? "")
      .replace(ADVISORY, "")
      .replace(BAND_HELP, "")
      .replace(/Failed/g, "")
      .toLowerCase();
    for (const word of [
      "chance",
      "pass",
      "qualified",
      "recommended",
      "reject ",
      "approve",
      "likely",
      "probability",
      "best candidate",
      "top talent",
      "unfit",
      "the ai decided",
      "%",
    ]) {
      expect(text).not.toContain(word);
    }
    expect(text).not.toMatch(/\bfail\b/);
  });
});

describe("Filters and sorting on the ranked list (F-17)", () => {
  const withSkills = () =>
    getJob.mockResolvedValue({
      data: {
        id: "job-1",
        title: "Senior Backend Engineer",
        required_skills: ["Python", "PostgreSQL"],
      },
      response: { status: 200 },
    });
  const panel = () => screen.getByRole("search", { name: "Filter and sort candidates" });
  /** The score cell's text for a candidate, e.g. "69·Moderate match". */
  const scoreOf = (name: string) => {
    const row = screen.getByText(name).closest("tr")!;
    return within(row)
      .getByText(/match$/)
      .closest("span[title]")!.textContent;
  };

  it("marks a candidate who asked for a human review, in the list and nowhere else", async () => {
    withSkills();
    getRankedCandidates.mockResolvedValue(
      response({
        ranked: group([
          candidate({ full_name: "Alex Mercer", human_only_assessment: true }),
          candidate({ full_name: "Jordan Lee", human_only_assessment: false }),
        ]),
      })
    );
    render(<RankedCandidates jobId="job-1" />);

    const alex = (await screen.findByText("Alex Mercer")).closest("tr")!;
    const jordan = screen.getByText("Jordan Lee").closest("tr")!;
    expect(within(alex).getByText("Human review requested")).toBeInTheDocument();
    expect(within(jordan).queryByText("Human review requested")).toBeNull();
  });

  it("keeps the human review filter in the URL, so it survives a refresh", async () => {
    withSkills();
    url.search = "human_review=requested";
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    // A fresh load from the URL (what a refresh does) applies it to the request and the control.
    await waitFor(() =>
      expect(getRankedCandidates).toHaveBeenLastCalledWith(
        "job-1",
        expect.objectContaining({ human_only_assessment: true })
      )
    );
    expect(await screen.findByLabelText("Human review")).toHaveValue("requested");
  });

  it("writes the human review filter to the URL when it is chosen", async () => {
    withSkills();
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    await user.selectOptions(await screen.findByLabelText("Human review"), "requested");
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates?human_review=requested", {
      scroll: false,
    });
  });

  it("sends every filter and the sort from the URL to the API", async () => {
    withSkills();
    url.search = "stage=stage-1&min_score=60&skill=postgresql&min_years=2.5&sort=oldest";
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    await waitFor(() =>
      expect(getRankedCandidates).toHaveBeenLastCalledWith("job-1", {
        ranked_page: 1,
        review_page: 1,
        unranked_page: 1,
        per_page: 20,
        stage_id: "stage-1",
        min_score: 60,
        required_skill: "PostgreSQL",
        min_experience_years: 2.5,
        sort_by: "applied_at",
        sort_order: "asc",
      })
    );
    const filters = within(await screen.findByRole("search"));
    expect(filters.getByLabelText("Minimum score")).toHaveValue(60);
    expect(filters.getByLabelText("Required skill")).toHaveValue("PostgreSQL");
    expect(filters.getByLabelText("Minimum years of experience")).toHaveValue(2.5);
    expect(filters.getByLabelText("Sort by")).toHaveValue("oldest");
  });

  it("applies a typed minimum score after a pause, keeping the sort and resetting the pages", async () => {
    url.search = "sort=newest&ranked_page=2";
    const base = response();
    getRankedCandidates.mockResolvedValue({
      ...base,
      data: {
        ...base.data,
        ranked: group(base.data.ranked.items, { page: 2, total_items: 45, total_pages: 3 }),
      },
    });
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    await user.type(await screen.findByLabelText("Minimum score"), "65");
    expect(replace).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/jobs/job-1/candidates?min_score=65&sort=newest", {
        scroll: false,
      })
    );
  });

  it("never applies a score outside 0 to 100, and says why", async () => {
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);
    const input = await screen.findByLabelText("Minimum score");
    await user.type(input, "150");
    expect(input).toHaveAccessibleDescription("Enter a number from 0 to 100.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(replace).not.toHaveBeenCalled();
  });

  it("pushes a chosen skill and sort to the URL", async () => {
    withSkills();
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    await user.selectOptions(await screen.findByLabelText("Required skill"), "Python");
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates?skill=Python", {
      scroll: false,
    });
    await user.selectOptions(screen.getByLabelText("Sort by"), "score_asc");
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates?sort=score_asc", {
      scroll: false,
    });
  });

  it("offers no skill filter when the job lists no required skills", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    expect(await screen.findByLabelText("Required skill")).toBeDisabled();
    expect(screen.getByText("This job lists no required skills.")).toBeInTheDocument();
  });

  it("shows how many of the job's candidates match", async () => {
    url.search = "min_score=80";
    const base = response();
    getRankedCandidates.mockResolvedValue({
      ...base,
      data: {
        ...base.data,
        ranked: group(base.data.ranked.items.slice(0, 1)),
        needs_manual_review: group([]),
        unranked: group([]),
      },
    });
    render(<RankedCandidates jobId="job-1" />);
    await waitFor(() =>
      expect(within(panel()).getByText("Showing 1 of 6 candidates")).toBeInTheDocument()
    );
  });

  it("explains that a fit filter hides unscored candidates, and can clear just those", async () => {
    url.search = "stage=stage-1&min_years=3";
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    expect(
      await within(await screen.findByRole("search")).findByText(/Candidates without a score/)
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear these filters" }));
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates?stage=stage-1", {
      scroll: false,
    });
  });

  it("clears everything, then puts focus back on the first filter", async () => {
    url.search = "stage=stage-1&min_score=50&sort=newest";
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    const clear = await within(await screen.findByRole("search")).findByRole("button", {
      name: "Clear all filters",
    });
    await user.click(clear);
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates", { scroll: false });
    expect(screen.getByLabelText("Minimum score")).toHaveFocus();
  });

  it("has nothing to clear without filters", async () => {
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    expect(
      await within(await screen.findByRole("search")).findByRole("button", {
        name: "Clear all filters",
      })
    ).toBeDisabled();
  });

  it("shows rank numbers only when sorted by score from the top", async () => {
    url.search = "sort=newest";
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    const ranked = await screen.findByRole("region", { name: /^Ranked$/ });
    expect(within(ranked).queryByRole("columnheader", { name: "#" })).not.toBeInTheDocument();
    expect(ranked).not.toHaveTextContent("#1");
    expect(ranked).toHaveTextContent("Sorted by application date, newest first.");
  });

  it("never changes a candidate's score when filtering or sorting", async () => {
    const alex = candidate({ full_name: "Alex Mercer", score: 69.99, band: "moderate" });
    const jordan = candidate({ full_name: "Jordan Lee", score: 88, band: "strong" });
    const page = (items: unknown[]) => ({
      data: {
        ranked: group(items),
        needs_manual_review: group([]),
        unranked: group([]),
        advisory_note: ADVISORY,
      },
      response: { status: 200 },
    });

    const scores: (string | null)[] = [];
    const cases: [string, unknown[]][] = [
      ["", [jordan, alex]],
      ["min_score=50", [jordan, alex]],
      ["sort=score_asc", [alex, jordan]],
      ["sort=newest&min_years=1", [alex]],
    ];
    for (const [search, items] of cases) {
      url.search = search;
      getRankedCandidates.mockResolvedValue(page(items));
      const { unmount } = render(<RankedCandidates jobId="job-1" />);
      await screen.findByText("Alex Mercer");
      scores.push(scoreOf("Alex Mercer"));
      unmount();
    }
    expect(scores).toEqual(Array(cases.length).fill("69·Moderate match"));
  });

  it("can be used from the keyboard alone, in reading order", async () => {
    withSkills();
    url.search = "min_score=10";
    getRankedCandidates.mockResolvedValue(response());
    const user = userEvent.setup();
    render(<RankedCandidates jobId="job-1" />);

    const score = await screen.findByLabelText("Minimum score");
    await waitFor(() => expect(screen.getByLabelText("Required skill")).toBeEnabled());
    score.focus();
    const expected = [
      screen.getByLabelText("Required skill"),
      screen.getByLabelText("Minimum years of experience"),
      screen.getByLabelText("Human review"),
      screen.getByLabelText("Sort by"),
      screen.getByRole("button", { name: "Clear these filters" }),
      screen.getByRole("button", { name: "Clear all filters" }),
    ];
    for (const element of expected) {
      await user.tab();
      expect(element).toHaveFocus();
    }
    await user.keyboard("{Enter}");
    expect(push).toHaveBeenLastCalledWith("/jobs/job-1/candidates", { scroll: false });
  });
});

describe("Stale scores while rescoring (F-18)", () => {
  const AT = "2026-11-30T14:32:00Z";
  const rescoringJob = (scoring_status: string, scores_computed_at = AT) => ({
    data: { id: "job-1", title: "Senior Backend Engineer", scoring_status, scores_computed_at },
    response: { status: 200 },
  });
  const header = () =>
    screen
      .getAllByRole("status")
      .find((el) => el.tagName === "P" && el.hasAttribute("data-status"))!;

  it("says scores are updating, keeps the old scores readable, and reloads once it finishes", async () => {
    getJob
      .mockResolvedValueOnce(rescoringJob("rescoring"))
      .mockResolvedValue(rescoringJob("ready", "2026-11-30T14:40:00Z"));
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);

    await waitFor(() => expect(header()).toHaveTextContent("Scores updating… Last computed"));
    const ranked = screen.getByRole("region", { name: /^Ranked$/ });
    expect(within(ranked).getByText(/These are the previous scores/)).toBeInTheDocument();
    expect(ranked.querySelector('[aria-busy="true"]')).not.toBeNull();
    // Scores stay as they were while rescoring.
    expect(within(ranked).getAllByText(/match$/).length).toBeGreaterThan(0);

    const rankedCalls = getRankedCandidates.mock.calls.length;
    const countCalls = listApplications.mock.calls.length;
    await waitFor(() => expect(header()).toHaveTextContent("Scores up to date"), {
      timeout: 12_000,
    });
    await waitFor(() => expect(getRankedCandidates.mock.calls.length).toBeGreaterThan(rankedCalls));
    expect(listApplications.mock.calls.length).toBeGreaterThan(countCalls);
    // The note's line is kept (empty and hidden), so the table doesn't move up.
    const note = within(ranked).queryByText(/These are the previous scores/);
    expect(note).toBeNull();
    expect(ranked.querySelector('p[aria-hidden="true"].min-h-5')).not.toBeNull();
  }, 20_000);

  it("shows when the scores were last computed, and that a failed rescore kept them", async () => {
    getJob.mockResolvedValue(rescoringJob("failed"));
    getRankedCandidates.mockResolvedValue(response());
    render(<RankedCandidates jobId="job-1" />);
    await waitFor(() =>
      expect(header()).toHaveTextContent("Scores couldn't be updated. Showing results from")
    );
    expect(header().querySelector("time")).toHaveAttribute("dateTime", AT);
  });
});
