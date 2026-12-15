"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, Columns3, Info, Minus } from "lucide-react";

import { compareJobApplications } from "@/api";
import type { components } from "@/api/generated/schema";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { useJob } from "@/components/jobs/use-job";
import { PageHeader } from "@/components/layout/page-header";
import { BAND_LABELS, BAND_STYLE, formatListScore } from "@/components/scoring/bands";
import { componentValueText, scoreStatusLabel } from "@/components/scoring/score-breakdown";
import { ScoringInfoLink } from "@/components/scoring-info/scoring-info-link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { MAX_COMPARE, MIN_COMPARE, parseIds, shortlistHref } from "./selection";

type Compared = components["schemas"]["ComparedApplication"];
type Component = components["schemas"]["CompareScoreComponent"];

/** L-17 component names; B-24 returns only the codes. */
const COMPONENT_LABELS: Record<Component["name"], string> = {
  skill_overlap: "Skills",
  embedding_similarity: "Similarity of meaning",
  experience_fit: "Experience",
  title_similarity: "Job title",
  text_similarity: "Shared words",
};
const COMPONENT_ORDER = Object.keys(COMPONENT_LABELS) as Component["name"][];

/** Columns are anonymous (B-24 sends no identities): A, B, C in the order they were picked. */
const columnName = (index: number) => `Candidate ${String.fromCharCode(65 + index)}`;

const CELL = "px-2 py-3 align-top break-words sm:px-4";
const LABEL = cn(CELL, "text-muted-foreground text-left text-xs font-medium sm:text-[13px]");
const MUTED = "text-muted-foreground text-xs";

/**
 * One frosted panel of the comparison. Every panel is a fixed-layout table with the same columns,
 * so a candidate's column lines up from panel to panel and each row stays level across candidates.
 */
function Panel({
  title,
  note,
  count,
  children,
}: {
  title: string;
  note?: string;
  count: number;
  children: React.ReactNode;
}) {
  const id = React.useId();
  return (
    <section className="surface overflow-hidden rounded-xl">
      <div className="border-border border-b px-3 py-3 sm:px-4">
        <h2 id={id} className="text-foreground text-[14px] font-semibold">
          {title}
        </h2>
        {note && <p className={cn(MUTED, "mt-0.5")}>{note}</p>}
      </div>
      <table aria-labelledby={id} className="w-full table-fixed text-[13px]">
        <colgroup>
          <col className="w-[28%] sm:w-48" />
          {Array.from({ length: count }, (_, i) => (
            <col key={i} />
          ))}
        </colgroup>
        <thead className="border-border bg-background-secondary/60 border-b">
          <tr>
            <td />
            {Array.from({ length: count }, (_, i) => (
              <th
                key={i}
                scope="col"
                className="text-foreground px-2 py-2 text-left text-xs font-semibold sm:px-4"
              >
                {columnName(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">{children}</tbody>
      </table>
    </section>
  );
}

function Row({
  label,
  items,
  cell,
}: {
  label: React.ReactNode;
  items: Compared[];
  cell: (item: Compared) => React.ReactNode;
}) {
  return (
    <tr>
      <th scope="row" className={LABEL}>
        {label}
      </th>
      {items.map((item) => (
        <td key={item.application_id} className={CELL}>
          {cell(item)}
        </td>
      ))}
    </tr>
  );
}

function ScoreCell({ item }: { item: Compared }) {
  if (item.score === null || item.band === null) {
    return <span className={MUTED}>{scoreStatusLabel(item.status)}</span>;
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-foreground font-mono text-lg font-semibold tabular-nums">
        {formatListScore(item.score)}
        <span className="text-muted-foreground text-xs font-normal">/100</span>
      </p>
      <span
        className={cn(
          "inline-block rounded-md border px-1.5 py-0.5 text-[11.5px] leading-tight font-medium",
          BAND_STYLE[item.band]
        )}
      >
        {BAND_LABELS[item.band]}
      </span>
      {item.status === "rescoring" && <p className={MUTED}>Being rescored. Previous result.</p>}
    </div>
  );
}

function ComponentCell({ item, name }: { item: Compared; name: Component["name"] }) {
  const component = item.components.find((c) => c.name === name);
  if (!component) {
    return (
      <span className={MUTED}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">No score</span>
      </span>
    );
  }
  if (component.score === null) return <span className={MUTED}>Not computed</span>;
  const value = component.score;
  return (
    <div className="space-y-1">
      <p aria-hidden="true" className="text-foreground font-mono font-medium tabular-nums">
        {formatListScore(value)}
      </p>
      <div
        role="meter"
        aria-label={`${COMPONENT_LABELS[name]}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(value)}
        aria-valuetext={componentValueText({
          key: name,
          label: COMPONENT_LABELS[name],
          statement: "",
          value,
          weight: component.weight,
          contribution: component.contribution,
        })}
        className="bg-secondary h-1.5 overflow-hidden rounded-full"
      >
        <div
          className="bg-electric h-full rounded-full"
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </div>
      <p aria-hidden="true" className="text-muted-foreground text-[11px] tabular-nums">
        weight {Math.round(component.weight * 100)}% · +{component.contribution.toFixed(1)} pts
      </p>
    </div>
  );
}

/**
 * The full version carries a long build suffix that doesn't fit a phone column. When every column
 * ran the same version, phones show its short form; if they differ, the full text stays.
 */
function ModelVersion({ value, shorten }: { value: string | null; shorten: boolean }) {
  if (value === null) return <span className={MUTED}>—</span>;
  const short = value.split("+")[0];
  const text = "text-muted-foreground font-mono text-[11px] break-all";
  if (!shorten || short === value) return <span className={text}>{value}</span>;
  return (
    <>
      <span className={cn(text, "sm:hidden")} title={value}>
        {short}
      </span>
      <span className={cn(text, "hidden sm:inline")}>{value}</span>
    </>
  );
}

/** Every skill any column lists: the job's required ones first, then nice-to-have, then others. */
function skillRows(items: Compared[], required: string[], preferred: string[]) {
  const lower = (list: string[]) => new Set(list.map((s) => s.toLowerCase()));
  const needed = lower(required);
  const nice = lower(preferred);
  return [...new Set(items.flatMap((item) => item.skills))]
    .map((skill) => {
      const key = skill.toLowerCase();
      const order = needed.has(key) ? 0 : nice.has(key) ? 1 : 2;
      return { skill, order, tag: ["Required", "Nice-to-have", null][order] };
    })
    .sort((a, b) => a.order - b.order || a.skill.localeCompare(b.skill));
}

export function CompareSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading comparison">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

function Comparison({ jobId, ids }: { jobId: string; ids: string[] }) {
  const key = ids.join(",");
  const load = React.useCallback(
    async () => unwrap(await compareJobApplications(jobId, key.split(","))),
    [jobId, key]
  );
  const { state, refetch } = useResource(load);
  const { state: jobState } = useJob(jobId);
  const job = jobState.phase === "success" ? jobState.job : null;

  if (state.phase === "loading") return <CompareSkeleton />;
  if (state.phase === "error") {
    return state.notFound ? (
      <EmptyState
        icon={Columns3}
        title="One of these applications is no longer on the shortlist"
        headingLevel={1}
        description="It may have been moved or removed. Choose again from the shortlist."
        action={
          <Link href={shortlistHref(jobId)} className={buttonVariants({ variant: "outline" })}>
            Back to shortlist
          </Link>
        }
      />
    ) : (
      <ErrorState
        title="Couldn't load the comparison"
        headingLevel={1}
        description="Something went wrong while fetching these applications."
        error={state.error}
        onRetry={refetch}
      />
    );
  }

  // Only the typed B-24 fields are read below: nothing else in a response can reach the page.
  const { items, advisory_note } = state.data;
  const count = items.length;
  const sameModel = new Set(items.map((item) => item.model_version).filter(Boolean)).size <= 1;
  const skills = skillRows(items, job?.required_skills ?? [], job?.preferred_skills ?? []);

  return (
    <div className="space-y-4">
      <aside
        role="note"
        aria-label="About this comparison"
        className="surface rounded-xl px-4 py-3 text-sm leading-relaxed"
      >
        <p className="text-foreground">{advisory_note}</p>
        <p className={cn(MUTED, "mt-1")}>
          Names and other identifying details are left out. Columns follow the order you picked.
        </p>
        <p className="mt-1.5">
          <ScoringInfoLink />
        </p>
      </aside>

      <Panel title="Overview" count={count}>
        <Row label="Score" items={items} cell={(item) => <ScoreCell item={item} />} />
        <Row
          label="Model version"
          items={items}
          cell={(item) => <ModelVersion value={item.model_version} shorten={sameModel} />}
        />
      </Panel>

      <Panel title="Score breakdown" count={count}>
        {COMPONENT_ORDER.map((name) => (
          <Row
            key={name}
            label={COMPONENT_LABELS[name]}
            items={items}
            cell={(item) => <ComponentCell item={item} name={name} />}
          />
        ))}
      </Panel>

      <Panel title="Experience" count={count}>
        <Row
          label="Total years"
          items={items}
          cell={(item) =>
            item.experience_years === null ? (
              <span className={MUTED}>Not stated</span>
            ) : (
              <span className="text-foreground tabular-nums">
                {item.experience_years} {item.experience_years === 1 ? "year" : "years"}
              </span>
            )
          }
        />
      </Panel>

      <Panel
        title="Skills"
        note="Only recognised skill names are listed. Check the CV for anything else."
        count={count}
      >
        {skills.length === 0 ? (
          <tr>
            <td colSpan={count + 1} className={cn(CELL, MUTED)}>
              No recognised skills.
            </td>
          </tr>
        ) : (
          skills.map(({ skill, tag }) => (
            <Row
              key={skill}
              label={
                <>
                  <span className="text-foreground">{skill}</span>
                  {tag && <span className="block text-[11px] font-normal">{tag}</span>}
                </>
              }
              items={items}
              cell={(item) =>
                item.skills.includes(skill) ? (
                  <span className="text-foreground inline-flex items-center gap-1 text-xs">
                    <Check className="text-link size-3.5 shrink-0" aria-hidden="true" />
                    Listed
                  </span>
                ) : (
                  <span className={cn(MUTED, "inline-flex items-center gap-1")}>
                    <Minus className="size-3.5 shrink-0" aria-hidden="true" />
                    Not listed
                  </span>
                )
              }
            />
          ))
        )}
      </Panel>
    </div>
  );
}

/**
 * F-19 / US-14: two or three applications side by side (B-24), anonymous and read-only. The page
 * asks only for the comparison and the job: no names, profiles or explanations are fetched.
 */
export function CompareView({ jobId }: { jobId: string }) {
  const ids = parseIds(useSearchParams().get("ids"));
  const valid = ids.length >= MIN_COMPARE && ids.length <= MAX_COMPARE;
  const back = shortlistHref(jobId, valid ? ids : []);

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: back, label: "Back to shortlist", text: "Shortlist" }}
        title="Compare"
        meta={
          <Badge variant="info" className="gap-1">
            <Info className="size-3" aria-hidden="true" />
            Advisory
          </Badge>
        }
      />
      {valid ? (
        <Comparison jobId={jobId} ids={ids} />
      ) : (
        <EmptyState
          icon={Columns3}
          title="Choose two or three candidates to compare"
          description="Tick them on the shortlist, then press Compare."
          action={
            <Link href={back} className={buttonVariants({ variant: "outline" })}>
              Go to the shortlist
            </Link>
          }
        />
      )}
    </div>
  );
}
