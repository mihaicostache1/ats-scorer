import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ReportEnvelope } from "./fairness-report";

/** The real L-24 files from `ml/`, so the dashboard is tested against what the check writes. */
const ML = path.resolve(process.cwd(), "..", "ml");
const RESULTS = path.join(ML, "evaluation", "results");

const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

export const SAMPLE = read(
  path.join(ML, "ats_scoring", "schemas", "examples", "fairness_report", "sample.json")
);

const saved = (suffix: string) =>
  read(
    path.join(
      RESULTS,
      readdirSync(RESULTS).find((name) => name.endsWith(suffix))!
    )
  );

export const MAIN = saved("t.fef65952_fairness.json");
export const NO_EMBEDDINGS = saved("_fairness_no-embeddings.json");

export const envelope = (
  id: string,
  report: Record<string, unknown>,
  over: Partial<ReportEnvelope> = {}
): ReportEnvelope => ({
  id,
  model_version: String(report.model_version),
  report_date: String(report.date),
  created_at: "2026-12-02T09:00:00Z",
  report,
  ...over,
});

type Judged = { impact_ratio?: number | null; min_impact_ratio?: number | null };

/**
 * The same report judged against another yardstick: the threshold setting and every verdict are
 * recomputed from the ratios, the way the check would have written them. Small groups stay
 * unjudged.
 */
export function atThreshold(report: Record<string, unknown>, threshold: number) {
  const copy = structuredClone(report) as {
    settings: { four_fifths_threshold: number };
    summary: (Judged & { passes_four_fifths: boolean | null })[];
    groups: (Judged & { passes_four_fifths: boolean | null; small_sample: boolean })[];
  };
  copy.settings.four_fifths_threshold = threshold;
  for (const row of copy.groups) {
    row.passes_four_fifths =
      row.small_sample || row.impact_ratio == null ? null : row.impact_ratio >= threshold;
  }
  for (const row of copy.summary) {
    row.passes_four_fifths =
      row.min_impact_ratio == null ? null : row.min_impact_ratio >= threshold;
  }
  return copy as unknown as Record<string, unknown>;
}
