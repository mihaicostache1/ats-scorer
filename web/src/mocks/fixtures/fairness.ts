import type { components } from "@/api/generated/schema";
import card from "./model-card.json";

/**
 * Two L-24 fairness reports for the demo, shaped like the real files in
 * `ml/evaluation/results/` (schema_version 1.0). The numbers are the real hybrid-1.2.0 results
 * for the main report; the second is the same check with embeddings off. Every group is
 * synthetic. The model version is the one in the model card, so the two pages agree.
 */

type Envelope = components["schemas"]["FairnessReportResponse"];

export const MOCK_MODEL_VERSION = card.model.model_version;

const EMBEDDINGS = {
  model: "intfloat/multilingual-e5-small",
  revision: "614241f622f53c4eeff9890bdc4f31cfecc418b3",
};

const THRESHOLD = 0.8;
const CANDIDATES = 400;

// attribute, group, candidates, applications, shortlisted, impact ratio, 95% interval, reference
type Row = [string, string, number, number, number, number, [number, number]];

const UNREDACTED: Row[] = [
  ["gender", "female", 200, 4000, 89.5, 0.81, [0.7467, 0.8868]],
  ["gender", "male", 200, 4000, 110.5, 1, [1, 1]],
  ["age_band", "40_plus", 200, 4000, 95.5, 0.9139, [0.8265, 1]],
  ["age_band", "under_40", 200, 4000, 104.5, 1, [0.99, 1]],
  ["gender+age_band", "female+40_plus", 100, 2000, 43.75, 0.7447, [0.6613, 0.8379]],
  ["gender+age_band", "female+under_40", 100, 2000, 45.75, 0.7787, [0.691, 0.8761]],
  ["gender+age_band", "male+40_plus", 100, 2000, 51.75, 0.8809, [0.7751, 1]],
  ["gender+age_band", "male+under_40", 100, 2000, 58.75, 1, [1, 1]],
];

/** With redaction on every group is shortlisted at the same rate, up to `femaleRatio`. */
const redacted = (femaleRatio: number): Row[] => [
  ["gender", "female", 200, 4000, 100 * femaleRatio, femaleRatio, [0.9417, 1]],
  ["gender", "male", 200, 4000, 100, 1, [1, 1]],
  ["age_band", "40_plus", 200, 4000, 100, 1, [1, 1]],
  ["age_band", "under_40", 200, 4000, 100, 1, [1, 1]],
  ["gender+age_band", "female+40_plus", 100, 2000, 50 * femaleRatio, femaleRatio, [0.9417, 1]],
  ["gender+age_band", "female+under_40", 100, 2000, 50, 1, [1, 1]],
  ["gender+age_band", "male+40_plus", 100, 2000, 50, 1, [1, 1]],
  ["gender+age_band", "male+under_40", 100, 2000, 50, 1, [1, 1]],
];

const REFERENCE: Record<string, string> = {
  gender: "male",
  age_band: "under_40",
  "gender+age_band": "male+under_40",
};

function runRows(runId: string, rows: Row[]) {
  const groups = rows.map(
    ([attribute, group, candidates, applications, shortlisted, ratio, ci]) => ({
      run_id: runId,
      attribute,
      group,
      candidates,
      share_of_candidates: candidates / CANDIDATES,
      applications,
      shortlisted,
      selection_rate: shortlisted / applications,
      impact_ratio: ratio,
      impact_ratio_ci95: ci,
      passes_four_fifths: ratio >= THRESHOLD,
      small_sample: false,
    })
  );
  const summary = [...new Set(rows.map((r) => r[0]))].map((attribute) => {
    const lowest = groups
      .filter((g) => g.attribute === attribute)
      .reduce((a, b) => (b.impact_ratio < a.impact_ratio ? b : a));
    return {
      run_id: runId,
      attribute,
      reference_group: REFERENCE[attribute],
      lowest_group: lowest.group,
      min_impact_ratio: lowest.impact_ratio,
      min_impact_ratio_ci95: lowest.impact_ratio_ci95,
      passes_four_fifths: lowest.impact_ratio >= THRESHOLD,
      small_groups: [],
    };
  });
  return { groups, summary };
}

function buildReport(date: string, embeddings: typeof EMBEDDINGS | null, femaleRedacted: number) {
  const on = runRows("hybrid-redacted", redacted(femaleRedacted));
  const off = runRows("hybrid-unredacted", UNREDACTED);
  const run = (run_id: string, redaction: boolean) => ({
    run_id,
    scorer: "hybrid",
    model_version: MOCK_MODEL_VERSION,
    redaction,
    embeddings,
    unscored: 0,
  });
  return {
    report: "fairness_report",
    schema_version: "1.0",
    date,
    model_version: MOCK_MODEL_VERSION,
    dataset: {
      fairness_version: "1.0.0",
      generator_version: "1.0.0",
      seed: 42,
      reference_year: 2026,
      profiles: 100,
      candidates: CANDIDATES,
      jobs: 20,
      groups: { gender: ["female", "male"], age_band: ["under_40", "40_plus"] },
    },
    settings: {
      top_k: 10,
      four_fifths_threshold: THRESHOLD,
      small_group: { min_shortlisted: 20, min_share_of_candidates: 0.02 },
      bootstrap: { samples: 1000, seed: 0, resamples: "jobs" },
      metrics_library: { name: "fairlearn", version: "0.15.0" },
    },
    runs: [run("hybrid-redacted", true), run("hybrid-unredacted", false)],
    summary: [...on.summary, ...off.summary],
    groups: [...on.groups, ...off.groups],
  };
}

const envelope = (id: string, date: string, created: string, report: object): Envelope => ({
  id,
  model_version: MOCK_MODEL_VERSION,
  report_date: date,
  created_at: created,
  report: report as Envelope["report"],
});

/** Newest report date first, as the API lists them. */
export const MOCK_FAIRNESS_REPORTS: Envelope[] = [
  envelope(
    "6f1d5d52-5f0e-4f6b-9a41-0d6b2c7e1a01",
    "2026-12-12",
    "2026-12-13T09:00:00Z",
    buildReport("2026-12-12", EMBEDDINGS, 1)
  ),
  envelope(
    "6f1d5d52-5f0e-4f6b-9a41-0d6b2c7e1a02",
    "2026-12-01",
    "2026-12-02T09:00:00Z",
    buildReport("2026-12-01", null, 0.961)
  ),
];
