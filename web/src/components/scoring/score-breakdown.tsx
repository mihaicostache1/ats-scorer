import * as React from "react";
import { Check, Minus } from "lucide-react";
import type { components } from "@/api/generated/schema";
import { cn } from "@/lib/utils";
import { ScoringInfoLink } from "@/components/scoring-info/scoring-info-link";
import { ScoreBand } from "./band-badge";
import { BAND_HELP, formatListScore } from "./bands";

export type ScoreResponse = components["schemas"]["ScoreResponse"];
export type ScoreExplanation = components["schemas"]["ScoreExplanation"];
export type ScoreStatus = ScoreResponse["status"];

/** A score record with a numeric result and its L-17 explanation (scored, or an older rescoring). */
export type ExplainedScore = ScoreResponse & { score: number; explanation: ScoreExplanation };

/**
 * Explainable, job-specific match score (F-15), read from the B-19 score record and its L-17
 * explanation (docs/ml/score-explanation.md). Presentational only (no state), so it renders in
 * server components too: the marketing page shows it with clearly labelled example data.
 *
 * Rules it follows (docs/scope.md: "The system ranks and explains. People decide."):
 *  - A component the model did not compute is shown as "Not computed", never as 0.
 *  - Statements, matched and missing skills come only from the explanation; nothing is invented.
 *  - The summary and advisory note are shown as returned: they come from reviewed templates.
 *  - The score is always framed as a match for one job, not an assessment of the person.
 *  - Every bar has a text equivalent, so nothing depends on seeing it.
 */

/** True when the record carries a number and its explanation; pending and manual review do not. */
export function hasScoreDetail(score: ScoreResponse | null | undefined): score is ExplainedScore {
  return (
    !!score &&
    (score.status === "scored" || score.status === "rescoring") &&
    typeof score.score === "number" &&
    score.explanation !== null
  );
}

/** Words for a record without a result to show. */
export function scoreStatusLabel(status: ScoreStatus | undefined): string {
  switch (status) {
    case "needs_manual_review":
      return "Needs manual review";
    case "rescoring":
      return "Being rescored";
    default:
      return "Not scored yet";
  }
}

export interface ComponentRow {
  key: string;
  label: string;
  statement: string;
  value: number | null;
  /** Share of the overall score, 0–1. Not shown for a component that was not computed. */
  weight: number | null;
  /** Points this component added to the total. */
  contribution: number | null;
}

export function scoreComponents(explanation: ScoreExplanation): ComponentRow[] {
  return explanation.components.map((component) => {
    const value =
      typeof component.score === "number" && Number.isFinite(component.score)
        ? component.score
        : null;
    return {
      key: component.name,
      label: component.label,
      statement: component.statement,
      value,
      weight: value !== null && Number.isFinite(component.weight) ? component.weight : null,
      contribution:
        value !== null && Number.isFinite(component.contribution) ? component.contribution : null,
    };
  });
}

/**
 * 87.9 → "87". Scores are whole numbers out of 100, rounded down (L-18) so a number never shows
 * the next band's threshold.
 */
export function formatScore(value: number): string {
  return formatListScore(value);
}

const formatPoints = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

/** "70 out of 100, weight 46 percent, adds 32.3 points": what a screen reader says for a bar. */
export function componentValueText(row: ComponentRow): string {
  if (row.value === null) return "Not computed";
  return [
    `${formatScore(row.value)} out of 100`,
    row.weight !== null ? `weight ${Math.round(row.weight * 100)} percent` : null,
    row.contribution !== null ? `adds ${formatPoints(row.contribution)} points` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** A compact score for tables and lists. Missing scores read "Not scored", never 0. */
export function ScoreValue({
  value,
  className,
}: {
  value: number | null | undefined;
  className?: string;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return (
      <span className={cn("text-muted-foreground text-xs", className)}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not scored</span>
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="text-foreground font-mono text-sm font-medium tabular-nums">
        {formatScore(value)}
      </span>
      <span
        aria-hidden="true"
        className="bg-secondary hidden h-1 w-10 overflow-hidden rounded-full sm:block"
      >
        <span
          className="bg-electric block h-full rounded-full"
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </span>
    </span>
  );
}

function ComponentBar({ row }: { row: ComponentRow }) {
  const id = React.useId();
  const labelId = `${id}-label`;
  const statementId = `${id}-statement`;
  const computed = row.value !== null;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5">
      <div className="min-w-0">
        <span id={labelId} className="text-foreground text-[13px] font-medium">
          {row.label}
        </span>
        {row.weight !== null && (
          <span
            aria-hidden="true"
            className="text-muted-foreground ml-2 font-mono text-[11px] tabular-nums"
          >
            weight {Math.round(row.weight * 100)}%
          </span>
        )}
      </div>
      <span
        aria-hidden="true"
        className="text-foreground text-right font-mono text-[13px] tabular-nums"
      >
        {computed ? (
          <>
            {formatScore(row.value!)}
            {row.contribution !== null && (
              <span className="text-muted-foreground ml-2 text-[11px]">
                +{formatPoints(row.contribution)} pts
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground font-sans text-xs">Not computed</span>
        )}
      </span>
      {computed ? (
        <div
          role="meter"
          aria-labelledby={labelId}
          aria-describedby={statementId}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(row.value!)}
          aria-valuetext={componentValueText(row)}
          className="bg-secondary col-span-2 h-1.5 overflow-hidden rounded-full"
        >
          <div
            className="bg-electric h-full rounded-full"
            style={{ width: `${Math.max(0, Math.min(100, row.value!))}%` }}
          />
        </div>
      ) : (
        <>
          <span className="sr-only">: not computed.</span>
          <div
            aria-hidden="true"
            className="col-span-2 h-1.5 w-full rounded-full bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_4px,transparent_4px_8px)]"
          />
        </>
      )}
      {row.statement && (
        <p
          id={statementId}
          className="text-muted-foreground col-span-2 text-[12.5px] leading-relaxed"
        >
          {row.statement}
        </p>
      )}
    </li>
  );
}

const sameWording = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function MatchedSkills({
  skills,
  Heading,
}: {
  skills: ScoreExplanation["matched_skills"];
  Heading: "h3" | "h4" | "h5";
}) {
  const id = React.useId();
  return (
    <section aria-labelledby={id}>
      <Heading id={id} className="text-muted-foreground text-eyebrow-sm">
        Matched skills <span className="tabular-nums">{skills.length}</span>
      </Heading>
      {skills.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">None of the job&apos;s skills found.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {skills.map((skill) => {
            const preferred = skill.requirement === "preferred";
            const same = sameWording(skill.skill, skill.cv_phrase);
            return (
              <li
                key={`${skill.skill}-${skill.requirement}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]"
              >
                <Check className="text-link size-3.5 shrink-0" aria-hidden="true" />
                <span className="text-foreground font-medium">{skill.skill}</span>
                <span
                  className={cn(
                    "rounded-sm border px-1.5 text-[11px]",
                    preferred
                      ? "border-border-strong text-muted-foreground"
                      : "border-electric/25 bg-electric-soft text-foreground"
                  )}
                >
                  <span className="sr-only">, </span>
                  {preferred ? "Nice-to-have" : "Required"}
                </span>
                <span className="text-muted-foreground text-[12.5px]">
                  {same ? (
                    <>
                      <span className="sr-only">, </span>same wording in the CV
                    </>
                  ) : (
                    <>
                      <span className="sr-only">, written in the CV as </span>
                      <span aria-hidden="true">CV: </span>
                      <q className="text-foreground font-mono text-[12px]">{skill.cv_phrase}</q>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function MissingList({
  title,
  skills,
  empty,
  Heading,
}: {
  title: string;
  skills: string[];
  empty: string;
  Heading: "h3" | "h4" | "h5";
}) {
  const id = React.useId();
  return (
    <section aria-labelledby={id}>
      <Heading id={id} className="text-muted-foreground text-eyebrow-sm">
        {title} <span className="tabular-nums">{skills.length}</span>
      </Heading>
      {skills.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {skills.map((name) => (
            <li
              key={name}
              className="border-border-strong text-muted-foreground inline-flex h-6 items-center gap-1 rounded-sm border border-dashed px-1.5 text-xs"
            >
              <Minus className="size-3" aria-hidden="true" />
              {name}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "How to read this score": facts from L-17 and the reviewed L-18 band help, unchanged. */
function HowToRead({
  advisoryNote,
  open,
  Heading,
}: {
  advisoryNote: string;
  open: boolean;
  Heading: "h3" | "h4" | "h5";
}) {
  return (
    <details open={open} className="border-border bg-background-secondary/60 rounded-lg border">
      <summary className="text-foreground focus-visible:ring-ring cursor-pointer rounded-lg px-4 py-2.5 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none">
        <Heading className="inline">How to read this score</Heading>
      </summary>
      <ul className="text-muted-foreground list-disc space-y-1.5 px-4 pb-3.5 pl-8 text-[12.5px] leading-relaxed">
        <li>
          Each part is scored from 0 to 100. Its weight is its share of the total, and the points
          the parts add make up the total.
        </li>
        <li>A part marked “Not computed” is left out, and its share goes to the other parts.</li>
        <li>{BAND_HELP}</li>
        <li className="text-foreground">{advisoryNote}</li>
      </ul>
    </details>
  );
}

export function ScoreBreakdown({
  score,
  jobTitle,
  className,
  compact = false,
  headingLevel = 3,
}: {
  score: ScoreResponse;
  /** The job this score belongs to, shown so it never reads as a verdict on the person. */
  jobTitle?: string | null;
  className?: string;
  /** Hides the explanations list and folds the reading note, for tight spaces. */
  compact?: boolean;
  headingLevel?: 2 | 3 | 4;
}) {
  // Pending and manual-review records have no number or explanation: callers show a status instead.
  if (!hasScoreDetail(score)) return null;

  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const Sub = `h${headingLevel + 1}` as "h3" | "h4" | "h5";
  const { explanation } = score;
  const rows = scoreComponents(explanation);
  // The summary and each part's statement are shown above; this adds what they don't say.
  const shown = new Set([explanation.summary, ...rows.map((row) => row.statement)]);
  const reasons = [explanation.experience.statement].filter((line) => line && !shown.has(line));

  return (
    <div className={cn("space-y-6", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <Heading className="text-muted-foreground text-eyebrow-sm">
            Job match{jobTitle ? "" : " score"}
          </Heading>
          {jobTitle && (
            <p className="text-foreground mt-1 text-sm font-medium break-words">{jobTitle}</p>
          )}
          {score.status === "rescoring" && (
            <p className="text-muted-foreground mt-1 text-xs">
              Being rescored. This is the previous result.
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <p className="flex items-baseline gap-1 text-right">
            <span className="text-metric text-foreground font-mono">
              {formatScore(score.score)}
            </span>
            <span className="text-muted-foreground font-mono text-sm">/100</span>
            <span className="sr-only">, {score.band ?? explanation.band} match</span>
          </p>
          <ScoreBand score={score.score} band={score.band ?? explanation.band} />
        </div>
      </div>

      <p className="text-foreground/90 text-[13.5px] leading-relaxed">{explanation.summary}</p>

      <section aria-label="Score components">
        <Sub className="text-muted-foreground text-eyebrow-sm mb-3">What each part added</Sub>
        <ul className="space-y-4">
          {rows.map((row) => (
            <ComponentBar key={row.key} row={row} />
          ))}
        </ul>
      </section>

      <MatchedSkills skills={explanation.matched_skills} Heading={Sub} />

      <div className="grid gap-5 sm:grid-cols-2">
        <MissingList
          title="Missing required"
          skills={explanation.missing_skills.required}
          empty="No required skills missing."
          Heading={Sub}
        />
        <MissingList
          title="Missing nice-to-have"
          skills={explanation.missing_skills.preferred}
          empty="No nice-to-have skills missing."
          Heading={Sub}
        />
      </div>

      {!compact && reasons.length > 0 && (
        <ul className="space-y-2">
          {reasons.map((line) => (
            <li key={line} className="text-foreground/90 flex gap-2.5 text-[13px] leading-relaxed">
              <span
                aria-hidden="true"
                className="bg-electric mt-[7px] size-1 shrink-0 rounded-full"
              />
              {line}
            </li>
          ))}
        </ul>
      )}

      <HowToRead advisoryNote={explanation.advisory_note} open={!compact} Heading={Sub} />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-muted-foreground font-mono text-[11px]">
          Model {score.model_version ?? explanation.model_version} · Explanation{" "}
          {explanation.explanation_version}
        </p>
        <ScoringInfoLink />
      </div>
    </div>
  );
}
