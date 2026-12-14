/**
 * The L-27 model card summary, as `GET /scorer-models/evaluation` returns it. The contract types
 * it as a free-form object, so the shape is written here from
 * ml/ats_scoring/schemas/model_card.schema.json (schema_version 1.0). `parseModelCard` checks the
 * parts the page cannot render without; a card that fails shows "summary unavailable" instead of
 * a half-empty page.
 */

export type Interval = [number, number] | null;

export interface CardModel {
  name: string;
  model_version: string;
  scorer_version: string;
  status: "in_use" | "not_in_use";
  output: string;
  embedding_model: { model: string; revision: string };
}

export interface CardComponent {
  name: string;
  label: string;
  weight: number;
}

export interface CardBand {
  band: "strong" | "moderate" | "weak";
  label: string;
  from: number;
}

export interface CardDataset {
  id: string;
  description: string;
  synthetic: boolean;
  counts: Record<string, number>;
  source: string;
}

export interface CardMetric {
  id: string;
  label: string;
  value: number;
  interval95: Interval;
  dataset: string;
  model_version: string | null;
  source: string;
}

export interface CardFairnessResult {
  grouping: string;
  /** true is production (redaction on); false exists only inside the check. */
  redaction: boolean;
  lowest_group: string;
  reference_group: string;
  impact_ratio: number;
  interval95: Interval;
  passes_four_fifths: boolean;
}

export interface CardVersion {
  version: string;
  date: string;
  tickets: string[];
  status: "current" | "superseded" | "baseline" | "experiment";
  change: string;
}

export interface CardSource {
  experiment: string;
  title: string;
  date: string;
  file: string;
  write_up: string;
}

export interface ModelCard {
  card: "model_card";
  schema_version: "1.0";
  /** Must be shown with the card, unchanged. */
  notice: string;
  updated: string;
  document: string;
  model: CardModel;
  intended_use: string[];
  out_of_scope_use: string[];
  inputs: {
    read: string[];
    removed_before_scoring: string[];
    kept_known_proxies: string[];
  };
  components: { source: string; items: CardComponent[] };
  bands: { source: string; items: CardBand[] };
  evaluation_data: CardDataset[];
  metrics: CardMetric[];
  fairness: {
    description: string;
    model_version: string;
    top_k: number;
    four_fifths_threshold: number;
    source: string;
    results: CardFairnessResult[];
  };
  learned_ranker: { status: "experiment_not_used" | "in_use"; decision: string; source: string };
  limits: string[];
  human_oversight: { design: string; where: string }[];
  versions: CardVersion[];
  change_log: { date: string; change: string }[];
  sources: Record<string, CardSource>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isTexts = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((item) => typeof item === "string");

/**
 * Returns the card when it has the version and the sections this page renders, otherwise null.
 * It does not re-validate every number: the API serves a file generated and checked against the
 * schema in the ML package, so a mismatch here means a different card version, not bad data.
 */
export function parseModelCard(value: unknown): ModelCard | null {
  if (!isObject(value)) return null;
  if (value.card !== "model_card" || value.schema_version !== "1.0") return null;
  if (typeof value.notice !== "string" || typeof value.updated !== "string") return null;

  const { model, inputs, components, bands, fairness, learned_ranker: ranker } = value;
  if (!isObject(model) || typeof model.model_version !== "string") return null;
  if (!isObject(model.embedding_model)) return null;
  if (!isObject(inputs)) return null;
  if (
    !isTexts(inputs.read) ||
    !isTexts(inputs.removed_before_scoring) ||
    !isTexts(inputs.kept_known_proxies)
  ) {
    return null;
  }
  if (!isObject(components) || !Array.isArray(components.items)) return null;
  if (!isObject(bands) || !Array.isArray(bands.items)) return null;
  if (!isObject(fairness) || !Array.isArray(fairness.results)) return null;
  if (!isObject(ranker) || typeof ranker.decision !== "string") return null;
  if (!isTexts(value.limits) || !isTexts(value.intended_use) || !isTexts(value.out_of_scope_use)) {
    return null;
  }
  for (const key of [
    "evaluation_data",
    "metrics",
    "human_oversight",
    "versions",
    "change_log",
  ] as const) {
    if (!Array.isArray(value[key])) return null;
  }
  if (!isObject(value.sources)) return null;

  return value as unknown as ModelCard;
}

/** A weight 0–1 as a whole percentage: 0.35 → "35%". */
export function formatWeight(weight: number): string {
  return `${Math.round(weight * 100)}%`;
}

/** "0.81" for ratios and correlations. Three decimals would claim precision the data lacks. */
export function formatMetricValue(value: number): string {
  return value.toFixed(2);
}

/** "0.62 to 0.93", or null when no interval was computed. */
export function formatInterval(interval: Interval): string | null {
  if (!interval) return null;
  return `${formatMetricValue(interval[0])} to ${formatMetricValue(interval[1])}`;
}

/** The first 8 characters of a configuration hash, enough to tell two models apart. */
export function shortHash(hash: string): string {
  return hash.slice(0, 8);
}

/** Looks a source key up in the card's `sources`, for the "Source" line of a figure. */
export function sourceLabel(card: ModelCard, key: string): string {
  const source = card.sources[key];
  return source ? `${source.experiment} · ${source.title}` : key;
}
