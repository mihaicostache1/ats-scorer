import type { ModelCard } from "./model-card";

export const ACTIVE_VERSION = "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952";

/** A card shaped like ml/ats_scoring/model_card.json (schema_version 1.0), with fewer entries. */
export const CARD: ModelCard = {
  card: "model_card",
  schema_version: "1.0",
  notice: "Engineering documentation, not a compliance certificate. Read it with the full card.",
  updated: "2026-12-01",
  document: "docs/ml/model-card.md",
  model: {
    name: "Hybrid scorer",
    model_version: ACTIVE_VERSION,
    scorer_version: "hybrid-1.2.0",
    status: "in_use",
    output: "A 0-100 ranking score for one candidate against one job. Not a probability.",
    embedding_model: { model: "intfloat/multilingual-e5-small", revision: "614241f622f53c4e" },
  },
  intended_use: ["Rank applicants for one job so a recruiter reads the best matches first."],
  out_of_scope_use: ["Rejecting a candidate without a person reading the CV."],
  inputs: {
    read: ["Parsed CV: skills, position titles, degrees, years of experience."],
    removed_before_scoring: [
      "Name, contact details, street address and links.",
      "Date of birth, age and personal labels (gender, nationality).",
    ],
    kept_known_proxies: ["School and employer names, which can correlate with protected traits."],
  },
  components: {
    source: "L-13",
    items: [
      { name: "skills", label: "Skills match", weight: 0.35 },
      { name: "semantic", label: "Text similarity", weight: 0.25 },
    ],
  },
  bands: {
    source: "L-18",
    items: [
      { band: "strong", label: "Strong match", from: 70 },
      { band: "moderate", label: "Moderate match", from: 50 },
      { band: "weak", label: "Weak match", from: 0 },
    ],
  },
  evaluation_data: [
    {
      id: "rated_pairs",
      description: "60 CV-job pairs rated by one person.",
      synthetic: true,
      counts: { pairs: 60 },
      source: "L-9",
    },
  ],
  metrics: [
    {
      id: "spearman_per_job",
      label: "Spearman correlation with the ratings, mean per job",
      value: 0.868,
      interval95: [0.75, 0.93],
      dataset: "rated_pairs",
      model_version: ACTIVE_VERSION,
      source: "L-9",
    },
  ],
  fairness: {
    description: "Shortlist rate of each synthetic group divided by the highest group's rate.",
    model_version: ACTIVE_VERSION,
    top_k: 10,
    four_fifths_threshold: 0.8,
    source: "L-24",
    results: [
      {
        grouping: "gender",
        redaction: true,
        lowest_group: "female",
        reference_group: "female",
        impact_ratio: 1,
        interval95: [0.94, 1],
        passes_four_fifths: true,
      },
      {
        // Redaction off exists only inside the check, so this failure must not be reported.
        grouping: "gender+age_band",
        redaction: false,
        lowest_group: "female+40_plus",
        reference_group: "male+under_40",
        impact_ratio: 0.745,
        interval95: [0.66, 0.84],
        passes_four_fifths: false,
      },
    ],
  },
  learned_ranker: {
    status: "experiment_not_used",
    decision: "Not shipped: it did not beat the hybrid scorer on the fixed criteria.",
    source: "L-29",
  },
  limits: [
    "Evaluated on synthetic CVs and jobs only.",
    "Redaction is rule-based and English-first.",
  ],
  human_oversight: [
    { design: "Nothing is hidden or rejected automatically.", where: "US-08" },
    { design: "Only a person moves an application between stages.", where: "US-10" },
  ],
  versions: [
    {
      version: "hybrid-1.1.0",
      date: "2026-11-16",
      tickets: ["L-14"],
      status: "superseded",
      change: "Redaction before scoring.",
    },
    {
      version: "hybrid-1.2.0",
      date: "2026-11-26",
      tickets: ["L-16"],
      status: "current",
      change: "Batch scoring, explanations and bands.",
    },
  ],
  change_log: [{ date: "2026-12-01", change: "Added learned-ranker decision." }],
  sources: {
    "L-9": {
      experiment: "L-9",
      title: "Rated pairs evaluation",
      date: "2026-11-02",
      file: "ml/evaluation/results.json",
      write_up: "docs/ml/experiments.md",
    },
  },
};

export const ACTIVE = {
  version: ACTIVE_VERSION,
  type: "hybrid",
  config_hash: "c754da5b0000",
  active: true,
};

export const OTHER = {
  version: "tfidf-skills-0.1.0",
  type: "tfidf",
  config_hash: "9f8e7d6c0000",
  active: false,
};
