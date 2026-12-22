"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Briefcase, ChevronLeft, ChevronRight, Columns3, Info, Users } from "lucide-react";

import { getJobShortlist } from "@/api";
import type { components } from "@/api/generated/schema";
import { CV_STATUS_BADGE } from "@/components/candidates/cv-status";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { NotFoundState } from "@/components/common/not-found-state";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { useJob } from "@/components/jobs/use-job";
import { PageHeader } from "@/components/layout/page-header";
import { ScoreBand } from "@/components/scoring/band-badge";
import { BAND_HELP } from "@/components/scoring/bands";
import { scoreStatusLabel } from "@/components/scoring/score-breakdown";
import { ScoreExplanationPanel } from "@/components/scoring/score-explanation-panel";
import { ScoringStatus } from "@/components/scoring/scoring-status";
import { HumanReviewBadge } from "@/components/decision-history/human-review-badge";
import { ScoringInfoLink } from "@/components/scoring-info/scoring-info-link";
import { useJobScoring } from "@/components/scoring/use-job-scoring";
import { StageBadge } from "@/components/stages/stage-select";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { staggerStyle } from "@/lib/motion";
import { buildUrl, parsePositiveInt } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import { compareHref, MAX_COMPARE, MIN_COMPARE, parseIds } from "./selection";

type Shortlist = components["schemas"]["RankedCandidatesResponse"];
type Candidate = components["schemas"]["RankedCandidate"];

export const SHORTLIST_PAGE_SIZE = 20;

const GROUPS = [
  { key: "ranked", title: "Ranked", description: "Sorted by score for this job, highest first." },
  {
    key: "needs_manual_review",
    title: "Needs manual review",
    description: "Their CV needs a person to check it, so they have no score.",
  },
  { key: "unranked", title: "Not scored yet", description: "Their score is being worked out." },
] as const;

export function ShortlistSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading shortlist">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="grid gap-3 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-40 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}

function CandidateCard({
  candidate,
  index,
  selected,
  full,
  limitId,
  onToggle,
  onExplain,
}: {
  candidate: Candidate;
  index: number;
  selected: boolean;
  /** The comparison already has the maximum number of candidates. */
  full: boolean;
  limitId: string;
  onToggle: (checked: boolean) => void;
  onExplain: () => void;
}) {
  const name = candidate.full_name;
  const cv = candidate.cv_status ? CV_STATUS_BADGE[candidate.cv_status] : null;
  const blocked = full && !selected;
  return (
    <li
      style={staggerStyle(index)}
      className={cn(
        "surface animate-row-in flex min-w-0 flex-col gap-3 rounded-xl p-4",
        selected && "border-electric"
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h3 className="text-foreground min-w-0 text-[15px] font-semibold break-words">{name}</h3>
        {candidate.score !== null && candidate.band !== null ? (
          <span className="inline-flex items-center gap-1.5">
            <ScoreBand score={candidate.score} band={candidate.band} />
            <ScoringInfoLink compact />
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">
            {scoreStatusLabel(candidate.status)}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StageBadge stageName={candidate.stage_name} />
        {candidate.human_only_assessment && <HumanReviewBadge />}
        {cv && (
          <Badge variant={cv.variant}>
            <span className="sr-only">CV: </span>
            {cv.label}
          </Badge>
        )}
        <span className="text-muted-foreground text-xs">
          Applied {formatDate(candidate.applied_at)}
          {candidate.experience_years !== null &&
            ` · ${candidate.experience_years} ${candidate.experience_years === 1 ? "year" : "years"} experience`}
        </span>
      </div>

      <div className="border-border mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <label
          className={cn(
            "text-foreground flex min-h-9 items-center gap-2 text-[13px] font-medium max-sm:min-h-11 max-sm:pr-3",
            blocked ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          )}
        >
          <Checkbox
            checked={selected}
            disabled={blocked}
            onCheckedChange={(checked) => onToggle(checked === true)}
            aria-describedby={blocked ? limitId : undefined}
          />
          <span>
            Compare <span className="sr-only">{name}</span>
          </span>
        </label>
        {candidate.score !== null && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`Why this score: ${name}`}
            onClick={onExplain}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "max-sm:h-11")}
          >
            <Info aria-hidden="true" />
            Why this score
          </button>
        )}
      </div>
    </li>
  );
}

function Pager({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-center gap-3">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft aria-hidden="true" />
        Previous
      </Button>
      <span className="text-muted-foreground text-xs tabular-nums">
        Page {page} of {totalPages}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        Next
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}

const totalOf = (data: Shortlist) =>
  GROUPS.reduce((sum, group) => sum + data[group.key].pagination.total_items, 0);

/** One `page` applies to every group (B-24), so the longest group sets the number of pages. */
const pagesOf = (data: Shortlist) =>
  Math.max(1, ...GROUPS.map((group) => data[group.key].pagination.total_pages));

/**
 * F-19 / US-13: a job's shortlisted candidates (B-24), read-only for every role and made for phone
 * screens. Nothing here writes: ticking "Compare" only changes the URL (`?select=`).
 */
export function ShortlistView({ jobId }: { jobId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const page = parsePositiveInt(searchParams.get("page"));
  const selected = parseIds(searchParams.get("select")).slice(0, MAX_COMPARE);
  const full = selected.length >= MAX_COMPARE;
  const limitId = React.useId();

  const { state: jobState } = useJob(jobId);
  const job = jobState.phase === "success" ? jobState.job : null;
  const load = React.useCallback(
    async () => unwrap(await getJobShortlist(jobId, { page, per_page: SHORTLIST_PAGE_SIZE })),
    [jobId, page]
  );
  const { state, refetch } = useResource(load);
  const scoring = useJobScoring(job, { onSettled: refetch });
  const [explaining, setExplaining] = React.useState<Candidate | null>(null);

  const go = React.useCallback(
    (next: { page?: number; selected?: string[] }, mode: "push" | "replace" = "push") => {
      const nextPage = next.page ?? page;
      const url = buildUrl(pathname, {
        page: nextPage > 1 ? nextPage : undefined,
        select: (next.selected ?? selected).join(",") || undefined,
      });
      if (mode === "replace") router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    [page, pathname, router, selected]
  );

  const totalPages = state.phase === "success" ? pagesOf(state.data) : null;
  React.useEffect(() => {
    if (totalPages !== null && page > totalPages) go({ page: totalPages }, "replace");
  }, [totalPages, page, go]);

  const header = (
    <PageHeader
      back={{ href: `/jobs/${jobId}`, label: "Back to job", text: job?.title ?? "Job" }}
      title="Shortlist"
      meta={
        <>
          <Badge variant="info" className="gap-1">
            <Info className="size-3" aria-hidden="true" />
            Advisory
          </Badge>
          {job && <span className="text-muted-foreground text-[13px]">{job.title}</span>}
          <ScoringStatus
            status={jobState.phase === "error" ? "idle" : scoring.status}
            computedAt={scoring.computedAt}
            lost={scoring.lost}
          />
        </>
      }
    />
  );

  let body: React.ReactNode;
  if (state.phase === "loading") body = <ShortlistSkeleton />;
  else if (state.phase === "error") {
    body = state.notFound ? (
      <NotFoundState
        within="section"
        icon={Briefcase}
        title="Job not found"
        backHref="/jobs"
        backLabel="Back to jobs"
      />
    ) : (
      <ErrorState
        title="Couldn't load the shortlist"
        description="Something went wrong while fetching the shortlisted candidates."
        error={state.error}
        onRetry={refetch}
      />
    );
  } else {
    const data = state.data;
    const total = totalOf(data);
    body = (
      <>
        <aside
          role="note"
          aria-label="About these scores"
          className="surface space-y-1.5 rounded-xl px-4 py-3 text-sm leading-relaxed"
        >
          <p className="text-foreground">{data.advisory_note}</p>
          <p className="text-muted-foreground text-[13px]">{BAND_HELP}</p>
        </aside>

        {total === 0 ? (
          <EmptyState
            icon={Users}
            title="No candidates are shortlisted yet"
            description="Candidates appear here once the hiring team moves them to Shortlisted or later."
          />
        ) : (
          <>
            {GROUPS.map((group) => {
              const { items, pagination } = data[group.key];
              if (items.length === 0) return null;
              return (
                <section key={group.key} aria-labelledby={`${group.key}-heading`}>
                  <h2 id={`${group.key}-heading`} className="text-foreground text-title-3">
                    {group.title}{" "}
                    <span className="text-muted-foreground font-mono text-sm tabular-nums">
                      {pagination.total_items}
                    </span>
                  </h2>
                  <p className="text-muted-foreground mt-1 mb-3 text-sm">{group.description}</p>
                  <ul className="grid gap-3 lg:grid-cols-2">
                    {items.map((candidate, index) => {
                      const id = candidate.application_id;
                      return (
                        <CandidateCard
                          key={id}
                          candidate={candidate}
                          index={index}
                          selected={selected.includes(id)}
                          full={full}
                          limitId={limitId}
                          onToggle={(checked) =>
                            go({
                              selected: checked
                                ? [...selected, id]
                                : selected.filter((other) => other !== id),
                            })
                          }
                          onExplain={() => setExplaining(candidate)}
                        />
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            <Pager page={page} totalPages={pagesOf(data)} onChange={(next) => go({ page: next })} />

            {/* Always present, so ticking a box never moves the page. */}
            <div className="surface-overlay sticky bottom-3 z-10 flex min-h-16 flex-wrap items-center justify-between gap-2 rounded-xl p-3">
              <p className="text-foreground text-[13px] font-medium" role="status">
                {selected.length} of {MAX_COMPARE} selected
                <span id={limitId} className="text-muted-foreground block text-xs font-normal">
                  {full
                    ? "Untick one to choose another."
                    : `Choose ${MIN_COMPARE} or ${MAX_COMPARE} to compare.`}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="max-sm:h-11"
                  disabled={selected.length === 0}
                  onClick={() => go({ selected: [] })}
                >
                  Clear
                </Button>
                {selected.length >= MIN_COMPARE ? (
                  <Link
                    href={compareHref(jobId, selected)}
                    className={cn(buttonVariants(), "max-sm:h-11")}
                  >
                    <Columns3 aria-hidden="true" />
                    Compare
                  </Link>
                ) : (
                  <Button disabled className="max-sm:h-11">
                    <Columns3 aria-hidden="true" />
                    Compare
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      {body}
      <ScoreExplanationPanel
        applicationId={explaining?.application_id ?? null}
        onClose={() => setExplaining(null)}
        candidateName={explaining?.full_name}
        jobTitle={job?.title}
      />
    </div>
  );
}
