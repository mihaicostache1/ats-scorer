import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { push, replace, getJobShortlist, getJob, getApplicationScore, updateApplicationStage, url } =
  vi.hoisted(() => ({
    push: vi.fn(),
    replace: vi.fn(),
    getJobShortlist: vi.fn(),
    getJob: vi.fn(),
    getApplicationScore: vi.fn(),
    updateApplicationStage: vi.fn(),
    url: { search: "" },
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/jobs/job-1/shortlist",
  useSearchParams: () => new URLSearchParams(url.search),
}));
vi.mock("@/api", () => ({ getJobShortlist, getJob, getApplicationScore, updateApplicationStage }));
// A real viewer: the app's own permission matrix decides what is hidden.
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can("viewer", action) }) };
});

import { EXAMPLE_SCORE } from "@/components/scoring/score-fixture.test-utils";
import { ShortlistView } from "./shortlist-view";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const candidate = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  application_id: id(n),
  candidate_id: `cand-${n}`,
  full_name: name,
  status: "scored",
  score: 69.99,
  band: "moderate",
  model_version: "hybrid-1.2.0",
  computed_at: "2026-12-01T10:00:00Z",
  stage_id: "s",
  stage_name: "Shortlisted",
  cv_status: "parsed",
  applied_at: "2026-11-20T10:00:00Z",
  experience_years: 5,
  ...over,
});
const group = (items: unknown[], over: Record<string, unknown> = {}) => ({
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
});
const shortlist = (over: Record<string, unknown> = {}) => ({
  data: {
    ranked: group([
      candidate(1, "Alex Mercer"),
      candidate(2, "Jordan Lee", { stage_name: "Interview" }),
      candidate(3, "Taylor Smith"),
      candidate(4, "Casey Reed"),
    ]),
    needs_manual_review: group([
      candidate(5, "Riley Fox", {
        status: "needs_manual_review",
        score: null,
        band: null,
        cv_status: "needs_review",
      }),
    ]),
    unranked: group([]),
    advisory_note: "This score is advisory.",
    ...over,
  },
  response: { status: 200 },
});

beforeEach(() => {
  vi.clearAllMocks();
  url.search = "";
  getJob.mockResolvedValue({
    data: { id: "job-1", title: "Backend Engineer", scoring_status: "ready" },
    response: { status: 200 },
  });
  getJobShortlist.mockResolvedValue(shortlist());
});

const ready = () => screen.findByRole("heading", { name: "Alex Mercer" });

describe("ShortlistView (F-19) as a viewer", () => {
  it("shows the shortlisted candidates with score, stage and advisory framing", async () => {
    render(<ShortlistView jobId="job-1" />);
    const card = (await ready()).closest("li")!;
    expect(card).toHaveTextContent("69·Moderate match");
    expect(card).toHaveTextContent("Shortlisted");
    expect(card).toHaveTextContent("5 years experience");
    expect(screen.getByRole("heading", { name: /Needs manual review/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Not scored yet/ })).not.toBeInTheDocument();
    expect(screen.getByRole("note", { name: "About these scores" })).toHaveTextContent(
      "This score is advisory."
    );
    expect(getJobShortlist).toHaveBeenCalledWith("job-1", { page: 1, per_page: 20 });
  });

  it("renders no control that changes data", async () => {
    render(<ShortlistView jobId="job-1" />);
    await ready();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const labels = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    for (const label of labels) {
      expect(label).toMatch(/^(Why this score: .+|Clear|Compare)$/);
    }
    expect(screen.queryByRole("link", { name: /edit|new|upload|add/i })).not.toBeInTheDocument();
  });

  it("opens the score explanation, with no links into recruiter pages", async () => {
    getApplicationScore.mockResolvedValue({ data: EXAMPLE_SCORE, response: { status: 200 } });
    const user = userEvent.setup();
    render(<ShortlistView jobId="job-1" />);
    await ready();
    await user.click(screen.getByRole("button", { name: "Why this score: Alex Mercer" }));

    const dialog = await screen.findByRole("dialog", { name: "Score explanation" });
    expect(await within(dialog).findByRole("meter", { name: "Skills" })).toBeInTheDocument();
    expect(getApplicationScore).toHaveBeenCalledWith(id(1));
    // The only link a viewer gets is to "How scoring works", which every role may open.
    const links = within(dialog).queryAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/how-scoring-works"]);
    expect(
      screen.queryByRole("button", { name: "Why this score: Riley Fox" })
    ).not.toBeInTheDocument();
  });

  it("keeps the selection in the URL", async () => {
    url.search = `select=${id(1)}`;
    const user = userEvent.setup();
    render(<ShortlistView jobId="job-1" />);
    await ready();
    expect(screen.getByRole("checkbox", { name: "Compare Alex Mercer" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Compare" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Compare Jordan Lee" }));
    expect(push).toHaveBeenCalledWith(`/jobs/job-1/shortlist?select=${id(1)}%2C${id(2)}`, {
      scroll: false,
    });
    expect(updateApplicationStage).not.toHaveBeenCalled();
  });

  it("allows three at most, and links to the comparison in the order picked", async () => {
    url.search = `select=${id(2)},${id(1)},${id(3)},${id(4)},not-an-id`;
    render(<ShortlistView jobId="job-1" />);
    await ready();
    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();
    const fourth = screen.getByRole("checkbox", { name: "Compare Casey Reed" });
    expect(fourth).toHaveAttribute("aria-disabled", "true");
    expect(fourth).toHaveAccessibleDescription("Untick one to choose another.");
    expect(screen.getByRole("link", { name: "Compare" })).toHaveAttribute(
      "href",
      `/jobs/job-1/compare?ids=${id(2)},${id(1)},${id(3)}`
    );
  });

  it("pages all groups together, by the longest one", async () => {
    const base = shortlist();
    getJobShortlist.mockResolvedValue(
      shortlist({
        ranked: group(base.data.ranked.items, { total_items: 45, total_pages: 3, has_next: true }),
      })
    );
    const user = userEvent.setup();
    render(<ShortlistView jobId="job-1" />);
    await ready();
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(push).toHaveBeenCalledWith("/jobs/job-1/shortlist?page=2", { scroll: false });
  });

  it("has empty, not-found and retryable error states", async () => {
    getJobShortlist.mockResolvedValue(
      shortlist({ ranked: group([]), needs_manual_review: group([]) })
    );
    const first = render(<ShortlistView jobId="job-1" />);
    expect(await screen.findByText("No candidates are shortlisted yet")).toBeInTheDocument();
    first.unmount();

    getJobShortlist.mockResolvedValue({ error: { detail: "x" }, response: { status: 404 } });
    const second = render(<ShortlistView jobId="job-1" />);
    expect(await screen.findByText("Job not found")).toBeInTheDocument();
    second.unmount();

    getJobShortlist
      .mockResolvedValueOnce({ error: { detail: "x" }, response: { status: 500 } })
      .mockResolvedValue(shortlist());
    render(<ShortlistView jobId="job-1" />);
    await userEvent.click(await screen.findByRole("button", { name: /try again|retry/i }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Alex Mercer" })).toBeInTheDocument()
    );
  });
});
