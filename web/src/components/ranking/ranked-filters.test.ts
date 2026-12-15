import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  filterParams,
  hasActiveFilters,
  hasFitFilter,
  parseRankedFilters,
  sameFilters,
  toApiQuery,
} from "./ranked-filters";

const job = { skills: ["Python", "PostgreSQL"], stageIds: ["s-1", "s-2"] };
const parse = (search: string, offer: Parameters<typeof parseRankedFilters>[1] = job) =>
  parseRankedFilters(new URLSearchParams(search), offer);

describe("ranked filters in the URL (F-17)", () => {
  it("reads every filter and the sort", () => {
    expect(parse("stage=s-2&min_score=60&skill=python&min_years=3.5&sort=oldest")).toEqual({
      stage: "s-2",
      minScore: 60,
      skill: "Python", // matched without case, written as the job writes it
      minYears: 3.5,
      sort: "oldest",
    });
  });

  it.each([
    ["min_score=abc", {}],
    ["min_score=101", {}],
    ["min_score=-1", {}],
    ["min_score=", {}],
    ["min_years=-2", {}],
    ["min_years=999", {}],
    ["sort=random", {}],
    ["skill=Rust", {}],
    ["stage=other-job", {}],
  ])("ignores an invalid value: %s", (search) => {
    expect(parse(search)).toEqual(EMPTY_FILTERS);
  });

  it("keeps the URL's skill and stage while the job is still loading", () => {
    expect(parse("skill=rust&stage=x", { skills: null, stageIds: null })).toMatchObject({
      skill: "rust",
      stage: "x",
    });
  });

  it("writes only non-default values back to the URL", () => {
    expect(filterParams(EMPTY_FILTERS)).toEqual({
      stage: undefined,
      min_score: undefined,
      skill: undefined,
      min_years: undefined,
      sort: undefined,
    });
    const filters = parse("min_score=0&sort=score_asc");
    expect(filterParams(filters)).toMatchObject({ min_score: "0", sort: "score_asc" });
    expect(parse(new URLSearchParams(filterParams(filters) as never).toString())).toEqual(filters);
  });

  it.each([
    ["score_desc", { sort_by: "score", sort_order: "desc" }],
    ["score_asc", { sort_by: "score", sort_order: "asc" }],
    ["newest", { sort_by: "applied_at", sort_order: "desc" }],
    ["oldest", { sort_by: "applied_at", sort_order: "asc" }],
  ])("asks the API for %s", (sort, query) => {
    expect(toApiQuery(parse(`sort=${sort}`))).toEqual(query);
  });

  it("maps the filters to the B-19 query", () => {
    expect(toApiQuery(parse("stage=s-1&min_score=70&skill=PostgreSQL&min_years=0"))).toEqual({
      stage_id: "s-1",
      min_score: 70,
      required_skill: "PostgreSQL",
      min_experience_years: 0,
      sort_by: "score",
      sort_order: "desc",
    });
  });

  it("knows which filters hide unscored candidates", () => {
    expect(hasFitFilter(parse("stage=s-1&sort=newest"))).toBe(false);
    expect(hasFitFilter(parse("min_years=0"))).toBe(true);
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters(parse("sort=newest"))).toBe(true);
    expect(sameFilters(parse("skill=python"), parse("skill=Python"))).toBe(true);
  });
});

describe("the human review filter in the URL (F-25)", () => {
  it("reads requested and none, and ignores anything else", () => {
    expect(parse("human_review=requested").humanReview).toBe("requested");
    expect(parse("human_review=none").humanReview).toBe("none");
    for (const bad of [
      "human_review=",
      "human_review=yes",
      "human_review=true",
      "human_review=REQUESTED",
    ]) {
      expect(parse(bad)).toEqual(EMPTY_FILTERS);
    }
  });

  it("asks the API for the flag, true for requested and false for none", () => {
    expect(toApiQuery({ ...EMPTY_FILTERS, humanReview: "requested" }).human_only_assessment).toBe(
      true
    );
    expect(toApiQuery({ ...EMPTY_FILTERS, humanReview: "none" }).human_only_assessment).toBe(false);
    expect(toApiQuery(EMPTY_FILTERS)).not.toHaveProperty("human_only_assessment");
  });

  it("round-trips through the URL, and stays out of a default URL", () => {
    const filters = { ...EMPTY_FILTERS, humanReview: "requested" as const, minScore: 40 };
    const params = filterParams(filters);
    expect(params.human_review).toBe("requested");
    expect(filterParams(EMPTY_FILTERS).human_review).toBeUndefined();

    const written = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][]
    );
    expect(sameFilters(parse(written.toString()), filters)).toBe(true);
  });

  it("counts as an active filter but not a fit filter, so unscored groups stay visible", () => {
    const filters = { ...EMPTY_FILTERS, humanReview: "requested" as const };
    expect(hasActiveFilters(filters)).toBe(true);
    expect(hasFitFilter(filters)).toBe(false);
  });
});
