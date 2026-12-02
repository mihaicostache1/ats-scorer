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
