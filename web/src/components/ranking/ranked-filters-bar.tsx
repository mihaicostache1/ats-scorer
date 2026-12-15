"use client";

import * as React from "react";
import { Info, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  hasActiveFilters,
  hasFitFilter,
  HUMAN_REVIEW_LABELS,
  HUMAN_REVIEW_VALUES,
  MAX_YEARS,
  parseBoundedNumber,
  SORT_LABELS,
  SORTS,
  type HumanReviewFilter,
  type RankedFilters,
  type RankedSort,
} from "./ranked-filters";

const TYPING_DEBOUNCE_MS = 300;

export type FilterChange = Partial<Omit<RankedFilters, "sort">> & { sort?: RankedSort };

/**
 * A number field whose text is local (typing stays instant) and reaches the URL after a pause.
 * Text that isn't a valid number is shown as invalid and never applied.
 */
function NumberFilter({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  onCommit,
  inputRef,
}: {
  id: string;
  label: string;
  hint: string;
  value: number | undefined;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number | undefined) => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const [text, setText] = React.useState(value?.toString() ?? "");
  const [synced, setSynced] = React.useState(value);
  if (value !== synced) {
    // The URL changed from outside (Back/Forward, "Clear all"): adopt it.
    setSynced(value);
    setText(value?.toString() ?? "");
  }

  const parsed = parseBoundedNumber(text, min, max);
  const invalid = text.trim() !== "" && parsed === undefined;

  React.useEffect(() => {
    if (invalid || parsed === value) return;
    const timer = setTimeout(() => onCommit(parsed), TYPING_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [parsed, invalid, value, onCommit]);

  const hintId = `${id}-hint`;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-foreground text-[13px] font-medium">
        {label}
      </label>
      <Input
        ref={inputRef}
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={text}
        placeholder="Any"
        error={invalid}
        aria-describedby={hintId}
        onChange={(event) => setText(event.target.value)}
        className="h-9"
      />
      <p
        id={hintId}
        className={invalid ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
      >
        {invalid ? `Enter a number from ${min} to ${max}.` : hint}
      </p>
    </div>
  );
}

/**
 * F-17: filter and sort a job's ranked list (US-11). Everything lives in the URL and is applied by
 * the API to stored scores; a filter never changes a score. The stage filter is the stage tabs.
 */
export function RankedFiltersBar({
  filters,
  skills,
  shown,
  total,
  onChange,
  onClearAll,
}: {
  filters: RankedFilters;
  /** The job's required skills; null while the job loads. */
  skills: readonly string[] | null;
  /** Candidates matching the filters. */
  shown: number;
  /** All of the job's candidates, or null while counting. */
  total: number | null;
  onChange: (change: FilterChange, mode: "push" | "replace") => void;
  onClearAll: () => void;
}) {
  const id = React.useId();
  const firstControl = React.useRef<HTMLInputElement>(null);
  const active = hasActiveFilters(filters);
  const noSkills = skills !== null && skills.length === 0;

  const commitScore = React.useCallback(
    (minScore: number | undefined) => onChange({ minScore }, "replace"),
    [onChange]
  );
  const commitYears = React.useCallback(
    (minYears: number | undefined) => onChange({ minYears }, "replace"),
    [onChange]
  );

  const noun = (n: number) => (n === 1 ? "candidate" : "candidates");
  const summary =
    total === null
      ? `Showing ${shown} ${noun(shown)}`
      : `Showing ${shown} of ${total} ${noun(total)}`;

  return (
    <section role="search" aria-label="Filter and sort candidates" className="surface rounded-xl">
      <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <NumberFilter
          id={`${id}-score`}
          inputRef={firstControl}
          label="Minimum score"
          hint="0–100, from the stored score."
          value={filters.minScore}
          min={0}
          max={100}
          step={1}
          onCommit={commitScore}
        />

        <div className="grid gap-1.5">
          <label htmlFor={`${id}-skill`} className="text-foreground text-[13px] font-medium">
            Required skill
          </label>
          <Select
            id={`${id}-skill`}
            value={filters.skill ?? ""}
            disabled={noSkills}
            aria-describedby={`${id}-skill-hint`}
            onChange={(event) => onChange({ skill: event.target.value || undefined }, "push")}
          >
            <option value="">Any skill</option>
            {(skills ?? (filters.skill ? [filters.skill] : [])).map((skill) => (
              <option key={skill} value={skill}>
                {skill}
              </option>
            ))}
          </Select>
          <p id={`${id}-skill-hint`} className="text-muted-foreground text-xs">
            {noSkills ? "This job lists no required skills." : "Found in the candidate's CV."}
          </p>
        </div>

        <NumberFilter
          id={`${id}-years`}
          label="Minimum years of experience"
          hint="Candidates whose CV gives no total are left out."
          value={filters.minYears}
          min={0}
          max={MAX_YEARS}
          step={0.5}
          onCommit={commitYears}
        />

        <div className="grid gap-1.5">
          <label htmlFor={`${id}-human`} className="text-foreground text-[13px] font-medium">
            Human review
          </label>
          <Select
            id={`${id}-human`}
            value={filters.humanReview ?? ""}
            aria-describedby={`${id}-human-hint`}
            onChange={(event) =>
              onChange(
                { humanReview: (event.target.value || undefined) as HumanReviewFilter | undefined },
                "push"
              )
            }
          >
            <option value="">Any</option>
            {HUMAN_REVIEW_VALUES.map((value) => (
              <option key={value} value={value}>
                {HUMAN_REVIEW_LABELS[value]}
              </option>
            ))}
          </Select>
          <p id={`${id}-human-hint`} className="text-muted-foreground text-xs">
            Whether the candidate asked for a person to assess them.
          </p>
        </div>

        <div className="grid gap-1.5">
          <label htmlFor={`${id}-sort`} className="text-foreground text-[13px] font-medium">
            Sort by
          </label>
          <Select
            id={`${id}-sort`}
            value={filters.sort}
            onChange={(event) => onChange({ sort: event.target.value as RankedSort }, "push")}
          >
            {SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {hasFitFilter(filters) && (
        <p className="border-border text-muted-foreground flex items-start gap-2 border-t px-4 py-2.5 text-[13px]">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Candidates without a score (needs manual review or not scored yet) are hidden while a
            score, skill or experience filter is on.{" "}
            <button
              type="button"
              onClick={() =>
                onChange({ minScore: undefined, skill: undefined, minYears: undefined }, "push")
              }
              className="text-link focus-visible:ring-ring rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
            >
              Clear these filters
            </button>
          </span>
        </p>
      )}

      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5">
        <p className="text-foreground text-[13px] font-medium tabular-nums" aria-live="polite">
          {summary}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!active}
          onClick={() => {
            onClearAll();
            firstControl.current?.focus();
          }}
        >
          <X aria-hidden="true" />
          Clear all filters
        </Button>
      </div>
    </section>
  );
}
