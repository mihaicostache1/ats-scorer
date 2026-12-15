import { describe, expect, it } from "vitest";
import {
  isReportStale,
  lastScheduledRun,
  nextScheduledRun,
  summarizeReport,
  type RetentionReport,
} from "./retention";

const item = (outcome: "due" | "deleted" | "skipped", n = 1) => ({
  candidate_id: `c-${outcome}-${n}`,
  deletion_due_at: "2026-11-01T00:00:00Z",
  outcome,
  deletion_receipt_id: outcome === "deleted" ? `r-${n}` : null,
});

const report = (over: Partial<RetentionReport> = {}): RetentionReport => ({
  id: "rep-1",
  run_date: "2026-12-14",
  cutoff_at: "2026-12-14T02:00:00Z",
  dry_run: true,
  items: [],
  created_at: "2026-12-14T02:00:09Z",
  ...over,
});

describe("summarizeReport (F-26)", () => {
  it("counts a dry run's items as would-be deletions", () => {
    const s = summarizeReport(report({ items: [item("due", 1), item("due", 2)] }));
    expect(s).toMatchObject({ mode: "dry-run", processed: 2, due: 2, deleted: 0, skipped: 0 });
  });

  it("counts a live run by outcome", () => {
    const s = summarizeReport(
      report({
        dry_run: false,
        items: [item("deleted", 1), item("deleted", 2), item("skipped", 3)],
      })
    );
    expect(s).toMatchObject({ mode: "live", processed: 3, due: 0, deleted: 2, skipped: 1 });
  });

  it("handles a run that found nobody", () => {
    expect(summarizeReport(report())).toMatchObject({ processed: 0, due: 0, deleted: 0 });
  });
});

describe("the schedule (02:00 UTC)", () => {
  it("is today's run once 02:00 has passed, yesterday's before", () => {
    expect(lastScheduledRun(new Date("2026-12-14T12:00:00Z")).toISOString()).toBe(
      "2026-12-14T02:00:00.000Z"
    );
    expect(lastScheduledRun(new Date("2026-12-14T01:59:59Z")).toISOString()).toBe(
      "2026-12-13T02:00:00.000Z"
    );
    expect(lastScheduledRun(new Date("2026-12-14T02:00:00Z")).toISOString()).toBe(
      "2026-12-14T02:00:00.000Z"
    );
  });

  it("finds the next run, across a month end", () => {
    expect(nextScheduledRun(new Date("2026-12-14T12:00:00Z")).toISOString()).toBe(
      "2026-12-15T02:00:00.000Z"
    );
    expect(nextScheduledRun(new Date("2026-12-31T03:00:00Z")).toISOString()).toBe(
      "2027-01-01T02:00:00.000Z"
    );
  });
});

describe("isReportStale", () => {
  it("is fine when the report is for the last scheduled run", () => {
    expect(isReportStale(report(), new Date("2026-12-14T12:00:00Z"))).toBe(false);
  });

  it("is stale when the last scheduled run left no report", () => {
    expect(
      isReportStale(report({ run_date: "2026-12-13" }), new Date("2026-12-14T12:00:00Z"))
    ).toBe(true);
    expect(
      isReportStale(report({ run_date: "2026-12-10" }), new Date("2026-12-14T12:00:00Z"))
    ).toBe(true);
  });

  it("gives a run a few minutes to finish before calling it missing", () => {
    const yesterdays = report({ run_date: "2026-12-13" });
    expect(isReportStale(yesterdays, new Date("2026-12-14T02:10:00Z"))).toBe(false);
    expect(isReportStale(yesterdays, new Date("2026-12-14T02:31:00Z"))).toBe(true);
  });

  it("does not flag a report before the day's first run", () => {
    expect(
      isReportStale(report({ run_date: "2026-12-13" }), new Date("2026-12-14T01:00:00Z"))
    ).toBe(false);
  });
});
