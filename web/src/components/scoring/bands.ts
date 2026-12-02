import type { components } from "@/api/generated/schema";

/**
 * Score bands as the UI shows them, from L-18 (docs/ml/score-explanation.md, "Bands in the UI").
 * One shared source for the ranked list (F-14), its filters and the score detail (F-15), so a
 * recruiter sees the same words everywhere. Do not reword these strings: they were reviewed.
 */

export type Band = NonNullable<components["schemas"]["ScoreSummary"]["band"]>;

/** The API value is `strong`, `moderate` or `weak`; the label is always the band plus "match". */
export const BAND_LABELS = {
  strong: "Strong match",
  moderate: "Moderate match",
  weak: "Weak match",
} as const satisfies Record<Band, string>;

/** Shown next to the band, unchanged. */
export const BAND_HELP =
  "Bands group this job's candidates by score, to help you decide whom to read first. They are not a chance of passing screening, and they do not compare candidates across jobs. Read the CV before you decide.";

/** Per-band explanation, unchanged. */
export const BAND_DESCRIPTIONS = {
  strong: "Closest to this job's requirements. Read these first.",
  moderate:
    "Meets part of this job's requirements. Many good candidates are here, so review them too.",
  weak: "Few of this job's requirements found in the CV. Check the CV before deciding: it may have been parsed badly.",
} as const satisfies Record<Band, string>;

/**
 * A total as a whole number, rounded **down** so it never shows the next band's threshold
 * (69.99 → "69", still a moderate match). Never a percentage.
 */
export function formatListScore(value: number): string {
  return String(Math.floor(Math.max(0, Math.min(100, value))));
}

/**
 * One neutral colour at three strengths, never red / amber / green (that reads as fail / pass).
 * Always paired with the text label, so colour is never the only cue.
 */
export const BAND_STYLE = {
  strong: "border-transparent bg-electric text-white dark:text-[#0a1022]",
  moderate: "border-electric/30 bg-electric-soft text-foreground",
  weak: "border-border-strong bg-transparent text-muted-foreground",
} as const satisfies Record<Band, string>;
