import { z } from "zod";
import type { components } from "@/api/generated/schema";

/**
 * F-23: the L-24 fairness report (ml/ats_scoring/schemas/fairness_report.schema.json, version
 * 1.0), as served inside B-25's envelope. The API types it as free JSON, so it is checked here
 * before anything is drawn. Everything in it concerns synthetic candidates with assigned groups.
 */

export type ReportEnvelope = components["schemas"]["FairnessReportResponse"];

const interval = z.tuple([z.number(), z.number()]).nullable();
const verdict = z.boolean().nullable();

export const reportSchema = z.object({
  report: z.literal("fairness_report"),
  schema_version: z.literal("1.0"),
  date: z.string(),
  model_version: z.string(),
  dataset: z.object({
    fairness_version: z.string(),
    generator_version: z.string(),
    seed: z.number(),
    reference_year: z.number(),
    profiles: z.number(),
    candidates: z.number(),
    jobs: z.number(),
    groups: z.record(z.string(), z.array(z.string())),
  }),
  settings: z.object({
    top_k: z.number(),
    four_fifths_threshold: z.number(),
    small_group: z.object({ min_shortlisted: z.number(), min_share_of_candidates: z.number() }),
    bootstrap: z.object({ samples: z.number(), seed: z.number(), resamples: z.string() }),
    metrics_library: z.object({ name: z.string(), version: z.string() }),
  }),
  runs: z
    .array(
      z.object({
        run_id: z.string(),
        scorer: z.string(),
        model_version: z.string(),
        redaction: z.boolean(),
        embeddings: z.object({ model: z.string(), revision: z.string() }).nullable(),
        unscored: z.number(),
      })
    )
    .min(1),
  summary: z.array(
    z.object({
      run_id: z.string(),
      attribute: z.string(),
      reference_group: z.string().nullable(),
      lowest_group: z.string().nullable(),
      min_impact_ratio: z.number().nullable(),
      min_impact_ratio_ci95: interval,
      passes_four_fifths: verdict,
      small_groups: z.array(z.string()),
    })
  ),
  groups: z.array(
    z.object({
      run_id: z.string(),
      attribute: z.string(),
      group: z.string(),
      candidates: z.number(),
      share_of_candidates: z.number(),
      applications: z.number(),
      shortlisted: z.number(),
      selection_rate: z.number(),
      impact_ratio: z.number().nullable(),
      impact_ratio_ci95: interval,
      passes_four_fifths: verdict,
      small_sample: z.boolean(),
    })
  ),
});

export type FairnessReport = z.infer<typeof reportSchema>;
export type Run = FairnessReport["runs"][number];
export type GroupRow = FairnessReport["groups"][number];
export type SummaryRow = FairnessReport["summary"][number];

export function parseReport(raw: unknown): FairnessReport | null {
  const result = reportSchema.safeParse(raw);
  return result.success ? result.data : null;
}

const GROUP_LABELS: Record<string, string> = {
  female: "Female",
  male: "Male",
  under_40: "Under 40",
  "40_plus": "40 and over",
};
const ATTRIBUTE_LABELS: Record<string, string> = { gender: "Gender", age_band: "Age band" };

const humanize = (code: string) => {
  const words = code.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** "female+40_plus" → "Female · 40 and over". */
export const groupLabel = (group: string) =>
  group
    .split("+")
    .map((part) => GROUP_LABELS[part] ?? humanize(part))
    .join(" · ");

/** "gender+age_band" → "Gender × age band". */
export const attributeLabel = (attribute: string) =>
  attribute
    .split("+")
    .map((part, i) => {
      const label = ATTRIBUTE_LABELS[part] ?? humanize(part);
      return i === 0 ? label : label.toLowerCase();
    })
    .join(" × ");

export const isIntersection = (attribute: string) => attribute.includes("+");

/** Attributes in the report's own order, single ones before intersections. */
export function attributes(report: FairnessReport, runId: string): string[] {
  const seen = [
    ...new Set(report.groups.filter((g) => g.run_id === runId).map((g) => g.attribute)),
  ];
  return seen.sort((a, b) => Number(isIntersection(a)) - Number(isIntersection(b)));
}

export const rowsFor = (report: FairnessReport, runId: string, attribute: string) =>
  report.groups.filter((g) => g.run_id === runId && g.attribute === attribute);

export const summaryFor = (report: FairnessReport, runId: string, attribute: string) =>
  report.summary.find((s) => s.run_id === runId && s.attribute === attribute);

/**
 * How a ratio stands against the yardstick. Deliberately not "pass" or "fail": the four-fifths
 * rule is a yardstick on synthetic data, not a verdict about real people.
 */
export type Standing = "below" | "above" | "small" | "none";

export function standing(row: { passes_four_fifths: boolean | null; small_sample?: boolean }) {
  if (row.small_sample) return "small" satisfies Standing;
  if (row.passes_four_fifths === null) return "none" satisfies Standing;
  return (row.passes_four_fifths ? "above" : "below") satisfies Standing;
}

export const standingText = (value: Standing, threshold: number) =>
  ({
    below: `Below ${formatRatio(threshold)}`,
    above: `At or above ${formatRatio(threshold)}`,
    small: "Not judged: small sample",
    none: "Not judged",
  })[value];

/** The 95% interval reaches both sides of the yardstick, so the side is uncertain. */
export const straddles = (ci: [number, number] | null, threshold: number) =>
  ci !== null && ci[0] < threshold && ci[1] >= threshold;

export const formatRatio = (value: number | null) => (value === null ? "—" : value.toFixed(2));

export const formatInterval = (ci: [number, number] | null) =>
  ci === null ? "—" : `${ci[0].toFixed(2)} to ${ci[1].toFixed(2)}`;

/** A shortlist rate as a percentage of candidate-job pairs. */
export const formatRate = (rate: number) => `${(rate * 100).toFixed(1)}%`;

/** Shortlist places can be fractional (ties at the cut-off are shared). */
export const formatPlaces = (places: number) =>
  Number.isInteger(places) ? String(places) : places.toFixed(1);

export const shortModel = (version: string) => version.split("+")[0];

export const runLabel = (run: Run) =>
  run.redaction ? "Redaction on (production)" : "Redaction off (comparison only)";

/** The production run first: it is what the system actually does. */
export const defaultRun = (report: FairnessReport): Run =>
  report.runs.find((run) => run.redaction) ?? report.runs[0];

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export const formatDay = (iso: string) => DAY.format(new Date(iso));

/** One line that tells reports apart in a list, even when their model version is the same. */
export function reportLabel(envelope: ReportEnvelope, report: FairnessReport | null): string {
  const parts = [formatDay(envelope.report_date), shortModel(envelope.model_version)];
  if (report) {
    parts.push(
      defaultRun(report).embeddings ? "with embeddings" : "no embeddings",
      `${report.dataset.candidates} candidates`
    );
  }
  return parts.join(" · ");
}

/** Why two reports shouldn't be read against each other as like for like. */
export function differences(a: FairnessReport, b: FairnessReport): string[] {
  const found: string[] = [];
  const check = (label: string, x: string | number, y: string | number) => {
    if (x !== y) found.push(`${label}: ${x} against ${y}`);
  };
  check("dataset version", a.dataset.fairness_version, b.dataset.fairness_version);
  check("random seed", a.dataset.seed, b.dataset.seed);
  check("profiles", a.dataset.profiles, b.dataset.profiles);
  check("jobs", a.dataset.jobs, b.dataset.jobs);
  check("shortlist size", a.settings.top_k, b.settings.top_k);
  check("threshold", a.settings.four_fifths_threshold, b.settings.four_fifths_threshold);
  return found;
}
