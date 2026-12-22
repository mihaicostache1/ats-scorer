import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockJobs } from "@/mocks/fixtures/jobs";

const { push, createJob, updateJob, getRankedCandidates, toast, session } = vi.hoisted(() => ({
  push: vi.fn(),
  createJob: vi.fn(),
  updateJob: vi.fn(),
  getRankedCandidates: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  session: { can: vi.fn(() => true) },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/api", () => ({ createJob, updateJob, getRankedCandidates }));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", () => ({ useSession: () => session }));

import { JobForm } from "./job-form";
import { MAX_UNRANKED_PAGES } from "./use-rescore-count";

const job = mockJobs[0];

beforeEach(() => {
  vi.clearAllMocks();
  session.can.mockReturnValue(true);
});

describe("JobForm (create)", () => {
  it("shows inline errors and does not call the API when required fields are empty", async () => {
    const user = userEvent.setup();
    render(<JobForm />);
    await user.click(screen.getByRole("button", { name: "Create job" }));

    expect(await screen.findByText("Enter a job title")).toBeInTheDocument();
    expect(screen.getByText("Enter a job description")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveAttribute("aria-invalid", "true");
    expect(createJob).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("creates the job with chips for skills and goes to its page", async () => {
    createJob.mockResolvedValue({
      data: { ...job, id: "new-id", title: "Dev" },
      response: { status: 201 },
    });
    const user = userEvent.setup();
    render(<JobForm />);

    await user.type(screen.getByRole("textbox", { name: "Title" }), "Dev");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Write code");
    await user.type(
      screen.getByRole("textbox", { name: "Required skills" }),
      "Python{Enter}SQL{Enter}"
    );
    await user.click(screen.getByRole("button", { name: "Create job" }));

    await waitFor(() => expect(createJob).toHaveBeenCalledTimes(1));
    expect(createJob.mock.calls[0][0]).toMatchObject({
      title: "Dev",
      description: "Write code",
      required_skills: ["Python", "SQL"],
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/jobs/new-id"));
    expect(toast.success).toHaveBeenCalled();
  });

  it("reports a server error as a toast and marks the field inline on a 422", async () => {
    createJob.mockResolvedValue({
      data: undefined,
      error: {
        detail: [{ loc: ["body", "title"], msg: "String should have at most 255 characters" }],
      },
      response: { status: 422 },
    });
    const user = userEvent.setup();
    render(<JobForm />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "Dev");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Write code");
    await user.click(screen.getByRole("button", { name: "Create job" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Please fix the highlighted fields.",
        "Couldn't create job"
      )
    );
    expect(
      await screen.findByText("String should have at most 255 characters")
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("reports a thrown request as a toast", async () => {
    createJob.mockRejectedValue(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<JobForm />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "Dev");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Write code");
    await user.click(screen.getByRole("button", { name: "Create job" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it("is not available to read-only roles", () => {
    session.can.mockReturnValue(false);
    render(<JobForm />);
    expect(screen.getByText("You can't edit jobs")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create job" })).not.toBeInTheDocument();
  });
});

describe("JobForm (edit)", () => {
  it("is pre-filled and sends only what changed", async () => {
    updateJob.mockResolvedValue({ data: { ...job, title: "Renamed" }, response: { status: 200 } });
    const user = userEvent.setup();
    render(<JobForm job={job} />);

    const title = screen.getByRole("textbox", { name: "Title" });
    expect(title).toHaveValue(job.title);
    await user.clear(title);
    await user.type(title, "Renamed");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateJob).toHaveBeenCalledWith(job.id, { title: "Renamed" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/jobs/${job.id}`));
  });
});

describe("JobForm rescore warning (F-18)", () => {
  /** A ranked-candidates page with these totals and these "not scored yet" CV states. */
  const ranked = (
    rankedTotal: number,
    reviewTotal: number,
    unranked: (string | null)[],
    { page = 1, hasNext = false, unrankedTotal = unranked.length } = {}
  ) => {
    const pagination = (total: number, p = 1, next = false) => ({
      page: p,
      per_page: 100,
      total_items: total,
      total_pages: Math.max(1, Math.ceil(total / 100)),
      has_next: next,
      has_prev: p > 1,
    });
    return {
      data: {
        ranked: { items: [], pagination: pagination(rankedTotal) },
        needs_manual_review: { items: [], pagination: pagination(reviewTotal) },
        unranked: {
          items: unranked.map((cv_status, i) => ({ application_id: `u-${page}-${i}`, cv_status })),
          pagination: pagination(unrankedTotal, page, hasNext),
        },
        advisory_note: "",
      },
      response: { status: 200 },
    };
  };
  /** The action bar's message: always the same element. */
  const notice = () => screen.getByText(/apply as soon as you save|rescor/).closest("p")!;

  beforeEach(() => {
    // 10 ranked + 2 for review + 3 of 4 unranked (one CV still extracting) = 15.
    getRankedCandidates.mockResolvedValue(
      ranked(10, 2, ["parsed", null, "needs_review", "extracting"])
    );
  });

  it("says nothing about rescoring for a change that doesn't affect scores", async () => {
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Department" }), " team");
    await user.clear(screen.getByRole("textbox", { name: "Location" }));
    expect(notice()).toHaveTextContent("Changes apply as soon as you save.");
  });

  it.each([
    [
      "the title",
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.type(screen.getByRole("textbox", { name: "Title" }), " II"),
    ],
    [
      "the description",
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.type(screen.getByRole("textbox", { name: "Description" }), " More."),
    ],
    [
      "a required skill",
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.type(screen.getByRole("textbox", { name: "Required skills" }), "Kafka{Enter}"),
    ],
    [
      "a nice-to-have skill",
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.type(screen.getByRole("textbox", { name: "Nice-to-have skills" }), "Rust{Enter}"),
    ],
    [
      "the minimum experience",
      async (user: ReturnType<typeof userEvent.setup>) => {
        const years = screen.getByRole("textbox", { name: "Minimum experience (years)" });
        await user.clear(years);
        await user.type(years, "6");
      },
    ],
  ])("warns with the exact count when %s changes", async (_, change) => {
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    const before = notice();
    await change(user);
    await waitFor(() =>
      expect(notice()).toHaveTextContent(
        "Saving will rescore 15 candidates. Their current scores stay visible until the new ones are ready."
      )
    );
    expect(notice()).toBe(before); // the same element: the bar doesn't jump
    expect(notice()).toHaveAttribute("aria-live", "polite");
  });

  it("makes no request for the count until a change would rescore (F-30)", async () => {
    getRankedCandidates.mockClear();
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Department" }), " team");
    expect(getRankedCandidates).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() => expect(notice()).toHaveTextContent("Saving will rescore 15 candidates"));
    expect(getRankedCandidates).toHaveBeenCalledTimes(1);

    // Undoing and redoing the change reuses the count.
    await user.type(screen.getByRole("textbox", { name: "Title" }), "{Backspace}X");
    expect(getRankedCandidates).toHaveBeenCalledTimes(1);
  });

  it("stops reading pages after a few and says the count is approximate (F-30)", async () => {
    // 10,000 candidates not scored yet: every page has a next one.
    getRankedCandidates.mockClear();
    getRankedCandidates.mockImplementation(async (_id: string, query: { unranked_page: number }) =>
      ranked(0, 0, Array<string>(100).fill("parsed"), {
        page: query.unranked_page,
        hasNext: true,
        unrankedTotal: 10_000,
      })
    );
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() =>
      expect(notice()).toHaveTextContent("Saving will rescore about 10,000 candidates")
    );
    expect(getRankedCandidates).toHaveBeenCalledTimes(MAX_UNRANKED_PAGES);
  });

  it("goes back once the change is undone", async () => {
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.type(title, "X");
    await waitFor(() => expect(notice()).toHaveTextContent("Saving will rescore 15 candidates"));
    await user.type(title, "{Backspace}");
    expect(notice()).toHaveTextContent("Changes apply as soon as you save.");
  });

  it("ignores spaces the save would trim", async () => {
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "   ");
    expect(notice()).toHaveTextContent("Changes apply as soon as you save.");
  });

  it("counts every page of not-yet-scored candidates", async () => {
    getRankedCandidates.mockImplementation(async (_id: string, query: { unranked_page: number }) =>
      query.unranked_page === 1
        ? ranked(1, 0, ["parsed", "queued"], { hasNext: true, unrankedTotal: 3 })
        : ranked(1, 0, ["failed"], { page: 2, unrankedTotal: 3 })
    );
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() => expect(notice()).toHaveTextContent("Saving will rescore 3 candidates"));
  });

  it("uses the singular for one candidate, and says so when there are none", async () => {
    getRankedCandidates.mockResolvedValue(ranked(1, 0, []));
    const user = userEvent.setup();
    const { unmount } = render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() => expect(notice()).toHaveTextContent("Saving will rescore 1 candidate."));
    unmount();

    getRankedCandidates.mockResolvedValue(ranked(0, 0, ["queued"]));
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() =>
      expect(notice()).toHaveTextContent(
        "No candidates have applied yet, so nothing needs rescoring."
      )
    );
  });

  it("still warns, without a number, when the count can't be loaded", async () => {
    getRankedCandidates.mockResolvedValue({ error: { detail: "x" }, response: { status: 500 } });
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() =>
      expect(notice()).toHaveTextContent("Saving will rescore this job's candidates.")
    );
  });

  it("mentions the rescore when the save goes through", async () => {
    updateJob.mockResolvedValue({
      data: { ...job, title: `${job.title}X` },
      response: { status: 200 },
    });
    const user = userEvent.setup();
    render(<JobForm job={job} />);
    await user.type(screen.getByRole("textbox", { name: "Title" }), "X");
    await waitFor(() => expect(notice()).toHaveTextContent("15 candidates"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        `“${job.title}X” was updated. Scores for 15 candidates are being updated.`,
        "Job saved"
      )
    );
  });
});
