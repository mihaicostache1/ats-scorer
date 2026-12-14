import type { components } from "@/api/generated/schema";

/**
 * F-26: what the retention screen says about B-29's scheduled run. The report B-29 stores has no
 * status, error or "anonymized" field, so everything here is derived from its items and dates, and
 * says so where it matters.
 */

export type RetentionPolicy = components["schemas"]["OrganizationRetention"];
export type RetentionReport = components["schemas"]["RetentionPurgeReportResponse"];
export type RetentionReportItem = components["schemas"]["RetentionPurgeItem"];
export type DueCandidate = components["schemas"]["RetentionCandidate"];

/** The worker's cron (`hour=2, minute=0`), in UTC. */
export const RUN_HOUR_UTC = 2;
export const RUN_TIME_LABEL = "02:00 UTC";

export interface ReportSummary {
  /** The UTC day the run belongs to, as written on the report (YYYY-MM-DD). */
  runDate: string;
  /** When the report was stored. */
  ranAt: string;
  mode: "dry-run" | "live";
  /** Every candidate the run looked at. */
  processed: number;
  /** Overdue and only reported (a dry run). */
  due: number;
  /** Erased (a live run). */
  deleted: number;
  /** Overdue, but no longer eligible when rechecked (a live run). */
  skipped: number;
}

export function summarizeReport(report: RetentionReport): ReportSummary {
  const count = (outcome: RetentionReportItem["outcome"]) =>
    report.items.filter((item) => item.outcome === outcome).length;
  return {
    runDate: report.run_date,
    ranAt: report.created_at,
    mode: report.dry_run ? "dry-run" : "live",
    processed: report.items.length,
    due: count("due"),
    deleted: count("deleted"),
    skipped: count("skipped"),
  };
}

/** The most recent scheduled run time at or before `now`. */
export function lastScheduledRun(now: Date): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), RUN_HOUR_UTC);
  return new Date(today <= now.getTime() ? today : today - 86_400_000);
}

/** The next scheduled run time after `now`. */
export function nextScheduledRun(now: Date): Date {
  return new Date(lastScheduledRun(now).getTime() + 86_400_000);
}

/**
 * Whether the newest report is for an earlier day than the last scheduled run, which means that
 * run produced nothing: it most likely failed and the worker is retrying (a failed run writes no
 * report). A run shortly after 02:00 is given a grace period, since it takes a moment to finish.
 */
export function isReportStale(
  report: Pick<RetentionReport, "run_date">,
  now: Date,
  graceMinutes = 30
): boolean {
  const due = lastScheduledRun(now);
  if (now.getTime() - due.getTime() < graceMinutes * 60_000) {
    // Inside the grace period the previous day's report is still the expected one.
    due.setUTCDate(due.getUTCDate() - 1);
  }
  return report.run_date < due.toISOString().slice(0, 10);
}

/** A short form of an id, for a list where the full value would only add noise. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}
