/**
 * F-17: the ranked list's filters and sort, kept in the URL (US-11) so they survive a refresh and
 * can be shared. All filtering and sorting happens on the server (B-19), on stored scores: nothing
 * here recalculates or changes a score.
 */

export const FILTER_PARAMS = {
  stage: "stage",
  minScore: "min_score",
  skill: "skill",
  minYears: "min_years",
  humanReview: "human_review",
  sort: "sort",
} as const;

/** F-25 (B-30): candidates who asked for a person to assess them, or who did not. */
export const HUMAN_REVIEW_VALUES = ["requested", "none"] as const;
export type HumanReviewFilter = (typeof HUMAN_REVIEW_VALUES)[number];

export const HUMAN_REVIEW_LABELS: Record<HumanReviewFilter, string> = {
  requested: "Human review requested",
  none: "No request",
};

export const SORTS = ["score_desc", "score_asc", "newest", "oldest"] as const;
export type RankedSort = (typeof SORTS)[number];
export const DEFAULT_SORT: RankedSort = "score_desc";

export const SORT_LABELS: Record<RankedSort, string> = {
  score_desc: "Score, high to low",
  score_asc: "Score, low to high",
  newest: "Newest applications",
  oldest: "Oldest applications",
};

/** Years above this are treated as a typo and ignored. */
export const MAX_YEARS = 60;

export interface RankedFilters {
  stage?: string;
  minScore?: number;
  /** One of the job's required skills, in the job's spelling. */
  skill?: string;
  minYears?: number;
  humanReview?: HumanReviewFilter;
  sort: RankedSort;
}

export const EMPTY_FILTERS: RankedFilters = { sort: DEFAULT_SORT };

/** A finite number within `[min, max]`, or undefined. Empty text means "no filter". */
export function parseBoundedNumber(
  value: string | null,
  min: number,
  max: number
): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/**
 * Reads the filters from the URL; invalid values fall back to "no filter". `skills` and `stageIds`
 * are what the job offers: pass `null` while they load to keep the URL's value as it is.
 */
export function parseRankedFilters(
  params: URLSearchParams,
  { skills, stageIds }: { skills: readonly string[] | null; stageIds: readonly string[] | null }
): RankedFilters {
  const stage = params.get(FILTER_PARAMS.stage) || undefined;
  const skill = params.get(FILTER_PARAMS.skill)?.trim() || undefined;
  const sort = params.get(FILTER_PARAMS.sort);
  const humanReview = params.get(FILTER_PARAMS.humanReview);
  return {
    stage: stage && (stageIds === null || stageIds.includes(stage)) ? stage : undefined,
    minScore: parseBoundedNumber(params.get(FILTER_PARAMS.minScore), 0, 100),
    skill:
      skill && skills !== null
        ? skills.find((s) => s.toLowerCase() === skill.toLowerCase())
        : skill,
    minYears: parseBoundedNumber(params.get(FILTER_PARAMS.minYears), 0, MAX_YEARS),
    humanReview: HUMAN_REVIEW_VALUES.find((value) => value === humanReview),
    sort: SORTS.find((s) => s === sort) ?? DEFAULT_SORT,
  };
}

/** URL params for the filters, leaving defaults out so the default URL stays clean. */
export function filterParams(filters: RankedFilters): Record<string, string | undefined> {
  return {
    [FILTER_PARAMS.stage]: filters.stage,
    [FILTER_PARAMS.minScore]: filters.minScore?.toString(),
    [FILTER_PARAMS.skill]: filters.skill,
    [FILTER_PARAMS.minYears]: filters.minYears?.toString(),
    [FILTER_PARAMS.humanReview]: filters.humanReview,
    [FILTER_PARAMS.sort]: filters.sort === DEFAULT_SORT ? undefined : filters.sort,
  };
}

const SORT_QUERY: Record<
  RankedSort,
  { sort_by: "score" | "applied_at"; sort_order: "asc" | "desc" }
> = {
  score_desc: { sort_by: "score", sort_order: "desc" },
  score_asc: { sort_by: "score", sort_order: "asc" },
  newest: { sort_by: "applied_at", sort_order: "desc" },
  oldest: { sort_by: "applied_at", sort_order: "asc" },
};

/** The B-19 query for the filters. */
export function toApiQuery(filters: RankedFilters) {
  return {
    ...(filters.stage ? { stage_id: filters.stage } : {}),
    ...(filters.minScore !== undefined ? { min_score: filters.minScore } : {}),
    ...(filters.skill ? { required_skill: filters.skill } : {}),
    ...(filters.minYears !== undefined ? { min_experience_years: filters.minYears } : {}),
    ...(filters.humanReview ? { human_only_assessment: filters.humanReview === "requested" } : {}),
    ...SORT_QUERY[filters.sort],
  };
}

/**
 * Score, skill and experience filters only match candidates with a current score, so B-19 leaves
 * out the "Needs manual review" and "Not scored yet" groups while one is on. The UI says so.
 */
export function hasFitFilter(filters: RankedFilters): boolean {
  return (
    filters.minScore !== undefined || filters.skill !== undefined || filters.minYears !== undefined
  );
}

export function hasActiveFilters(filters: RankedFilters): boolean {
  return (
    hasFitFilter(filters) ||
    filters.stage !== undefined ||
    filters.humanReview !== undefined ||
    filters.sort !== DEFAULT_SORT
  );
}

/** The two values must parse to the same filters (used to tell when the URL needs fixing). */
export function sameFilters(a: RankedFilters, b: RankedFilters): boolean {
  return JSON.stringify(filterParams(a)) === JSON.stringify(filterParams(b));
}
