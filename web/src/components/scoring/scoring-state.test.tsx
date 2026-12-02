import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const { getJob } = vi.hoisted(() => ({ getJob: vi.fn() }));
vi.mock("@/api", () => ({ getJob }));

import { mockJobs } from "@/mocks/fixtures/jobs";
import { ScoringStatus } from "./scoring-status";
import { SCORING_POLL_MAX_FAILURES, SCORING_POLL_MS, useJobScoring } from "./use-job-scoring";

const AT = "2026-11-30T14:32:00Z";
const job = (scoring_status: string, scores_computed_at: string | null = AT) =>
  ({ ...mockJobs[0], scoring_status, scores_computed_at }) as (typeof mockJobs)[number];
const ok = (data: unknown) => ({ data, response: { status: 200 } });

function Harness({
  initial,
  onSettled,
}: {
  initial: ReturnType<typeof job>;
  onSettled?: () => void;
}) {
  const scoring = useJobScoring(initial, { onSettled });
  return (
    <ScoringStatus status={scoring.status} computedAt={scoring.computedAt} lost={scoring.lost} />
  );
}

/** Lets the timer fire and the awaited request resolve. */
const tick = async (ms = SCORING_POLL_MS) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

let hidden = false;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});
afterEach(() => vi.useRealTimers());

describe("useJobScoring (F-18)", () => {
  it("polls while rescoring, stops when it settles, and reports it once", async () => {
    getJob
      .mockResolvedValueOnce(ok(job("rescoring")))
      .mockResolvedValueOnce(ok(job("ready", "2026-11-30T14:40:00Z")));
    const onSettled = vi.fn();
    render(<Harness initial={job("rescoring")} onSettled={onSettled} />);

    expect(getJob).not.toHaveBeenCalled();
    await tick();
    expect(getJob).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Scores updating…");
    await tick();
    expect(getJob).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status")).toHaveTextContent("Scores up to date");
    expect(onSettled).toHaveBeenCalledTimes(1);

    await tick(SCORING_POLL_MS * 5);
    expect(getJob).toHaveBeenCalledTimes(2);
  });

  it("does not poll a job that isn't rescoring", async () => {
    render(<Harness initial={job("ready")} />);
    await tick(SCORING_POLL_MS * 3);
    expect(getJob).not.toHaveBeenCalled();
  });

  it("stops when the page is left", async () => {
    getJob.mockResolvedValue(ok(job("rescoring")));
    const { unmount } = render(<Harness initial={job("rescoring")} />);
    await tick();
    expect(getJob).toHaveBeenCalledTimes(1);
    unmount();
    await tick(SCORING_POLL_MS * 5);
    expect(getJob).toHaveBeenCalledTimes(1);
  });

  it("waits while the tab is hidden and checks as soon as it is shown", async () => {
    getJob.mockResolvedValue(ok(job("rescoring")));
    render(<Harness initial={job("rescoring")} />);
    hidden = true;
    await tick(SCORING_POLL_MS * 3);
    expect(getJob).not.toHaveBeenCalled();

    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getJob).toHaveBeenCalledTimes(1);
  });

  it("gives up after repeated failures and says the status may be stale", async () => {
    getJob.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Harness initial={job("rescoring")} />);
    await tick(SCORING_POLL_MS * (SCORING_POLL_MAX_FAILURES + 3));
    expect(getJob).toHaveBeenCalledTimes(SCORING_POLL_MAX_FAILURES);
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't check for updates");
  });
});

describe("ScoringStatus (F-18)", () => {
  it.each([
    ["rescoring", "Scores updating… Last computed"],
    ["ready", "Scores up to date · last computed"],
    ["failed", "Scores couldn't be updated. Showing results from"],
    ["idle", "Not scored yet"],
  ] as const)("says what %s means", (status, text) => {
    vi.useRealTimers();
    render(<ScoringStatus status={status} computedAt={status === "idle" ? null : AT} />);
    const indicator = screen.getByRole("status");
    expect(indicator).toHaveTextContent(text);
    if (status !== "idle") {
      expect(indicator.querySelector("time")).toHaveAttribute("dateTime", AT);
    }
  });

  it("keeps one element of the same size in every state, so nothing moves", () => {
    vi.useRealTimers();
    const { rerender } = render(<ScoringStatus status={null} computedAt={null} />);
    const first = screen.getByRole("status");
    const size = first.className.match(/\bh-10\b/)?.[0];
    expect(size).toBe("h-10");
    for (const status of ["rescoring", "ready", "failed", "idle"] as const) {
      rerender(<ScoringStatus status={status} computedAt={AT} />);
      const current = screen.getByRole("status");
      expect(current).toBe(first);
      expect(current).toHaveClass("h-10", "surface");
    }
  });

  it("marks itself busy while rescoring", () => {
    vi.useRealTimers();
    render(<ScoringStatus status="rescoring" computedAt={AT} />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });
});
