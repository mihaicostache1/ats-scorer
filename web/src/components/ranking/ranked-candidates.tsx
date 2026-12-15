"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Briefcase, Info, Lock, Users } from "lucide-react";

import { Can } from "@/components/auth/can";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { Pagination } from "@/components/common/pagination";
import { CV_STATUS_BADGE } from "@/components/candidates/cv-status";
import { TABLE } from "@/components/jobs/jobs-table";
import { useJob } from "@/components/jobs/use-job";
import { PageHeader } from "@/components/layout/page-header";
import { ScoreBand } from "@/components/scoring/band-badge";
import { BAND_HELP } from "@/components/scoring/bands";
import { getJobStages } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { sortStages } from "@/components/stages/stage-meta";
import { StageSelect } from "@/components/stages/stage-select";
import { StageTabs } from "@/components/stages/stage-tabs";
import { useStageCounts } from "@/components/stages/use-stage-counts";
import { useStageMove, withOverride } from "@/components/stages/use-stage-move";
import { scoreStatusLabel } from "@/components/scoring/score-breakdown";
import { ScoreExplanationPanel } from "@/components/scoring/score-explanation-panel";
import { ScoringStatus } from "@/components/scoring/scoring-status";
import { HumanReviewBadge } from "@/components/decision-history/human-review-badge";
import { ScoringInfoLink } from "@/components/scoring-info/scoring-info-link";
import { useJobScoring } from "@/components/scoring/use-job-scoring";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton, SkeletonTableRow } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { staggerStyle } from "@/lib/motion";
import { buildUrl, parsePositiveInt } from "@/lib/url-state";
import { RankedFiltersBar, type FilterChange } from "./ranked-filters-bar";
import {
  DEFAULT_SORT,
  filterParams,
  hasActiveFilters,
  hasFitFilter,
  parseRankedFilters,
  sameFilters,
  type RankedSort,
} from "./ranked-filters";
import { cn } from "@/lib/utils";
import {
  RANKED_PAGE_SIZE,
  useRankedCandidates,
  type RankedCandidate,
  type RankedCandidatesResponse,
  type RankedGroup,
} from "./use-ranked-candidates";

const RANKED_DESCRIPTION: Record<RankedSort, string> = {
  score_desc:
    "Sorted by score for this job, highest first. The order within a band matters as much as the band.",
  score_asc: "Sorted by score for this job, lowest first.",
  newest: "Sorted by application date, newest first. Scores are shown as stored.",
  oldest: "Sorted by application date, oldest first. Scores are shown as stored.",
};

/** Drops empty values, for rebuilding search params from `filterParams`. */
const cleanParams = (params: Record<string, string | undefined>) =>
  Object.fromEntries(
    Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined)
  );

/** URL query param for each group's page (the same names the API uses). */
const PAGE_PARAM = {
  ranked: "ranked_page",
  needs_manual_review: "review_page",
  unranked: "unranked_page",
} as const satisfies Record<RankedGroup, string>;

const SECTION_ID = {
  ranked: "ranked",
  needs_manual_review: "needs-review",
  unranked: "not-scored",
} as const satisfies Record<RankedGroup, string>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Labels the whole page as advisory. Rendered in every state, including loading and errors. */
function AdvisoryBadge() {
  return (
    <Badge variant="info" className="gap-1">
      <Info className="size-3" aria-hidden="true" />
      Advisory
    </Badge>
  );
}

function Header({
  jobId,
  jobTitle,
  scoring,
}: {
  jobId: string;
  jobTitle?: string;
  /** F-18: always rendered, so the header never changes size as scores update. */
  scoring: React.ReactNode;
}) {
  return (
    <PageHeader
      back={{ href: `/jobs/${jobId}`, label: "Back to job", text: jobTitle ?? "Job" }}
      title="Ranked candidates"
      meta={
        <>
          <AdvisoryBadge />
          {jobTitle && <span className="text-muted-foreground text-[13px]">{jobTitle}</span>}
          {scoring}
        </>
      }
    />
  );
}

export function RankedCandidatesSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading ranked candidates">
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-8 w-32" />
      </div>
      <div className="surface overflow-hidden rounded-xl">
        <table className="w-full">
          <tbody>
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonTableRow key={i} columns={5} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Always visible, never dismissible: the score ranks, people decide. */
function AdvisoryPanel({ note }: { note: string }) {
  return (
    <aside
      role="note"
      aria-label="About these scores"
      className="border-border bg-background-secondary flex gap-3 rounded-xl border px-5 py-4"
    >
      <Info className="text-electric mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="space-y-1.5 text-sm leading-relaxed">
        <p className="text-foreground">{note}</p>
        <p className="text-muted-foreground text-[13px]">{BAND_HELP}</p>
        <p>
          <ScoringInfoLink />
        </p>
      </div>
    </aside>
  );
}

function SummaryStrip({ data }: { data: RankedCandidatesResponse }) {
  const review = data.needs_manual_review.pagination.total_items;
  const chip =
    "focus-visible:ring-ring inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none";
  return (
    <nav aria-label="Candidate groups" className="flex flex-wrap gap-2">
      <a href={`#${SECTION_ID.ranked}`} className={cn(chip, "border-border hover:bg-secondary")}>
        Ranked
        <span className="font-mono tabular-nums">{data.ranked.pagination.total_items}</span>
      </a>
      <a
        href={`#${SECTION_ID.needs_manual_review}`}
        className={cn(
          chip,
          review > 0
            ? "border-warning/30 bg-warning-soft text-warning hover:bg-warning-soft/70"
            : "border-border hover:bg-secondary"
        )}
      >
        Needs manual review
        <span className="font-mono tabular-nums">{review}</span>
      </a>
      <a href={`#${SECTION_ID.unranked}`} className={cn(chip, "border-border hover:bg-secondary")}>
        Not scored yet
        <span className="font-mono tabular-nums">{data.unranked.pagination.total_items}</span>
      </a>
    </nav>
  );
}

function ParseStatus({ status }: { status: RankedCandidate["cv_status"] }) {
  if (!status) return <span className="text-muted-foreground">No CV</span>;
  const badge = CV_STATUS_BADGE[status];
  return <Badge variant={badge.variant}>{badge.label}</Badge>;
}

function CandidateCell({ row, showApplied }: { row: RankedCandidate; showApplied?: boolean }) {
  return (
    <>
      <Link href={`/candidates/${row.candidate_id}`} className={TABLE.link}>
        {row.full_name}
      </Link>
      {showApplied && (
        <div className="text-muted-foreground mt-0.5 text-[12.5px]">
          Applied {formatDate(row.applied_at)}
        </div>
      )}
      {row.human_only_assessment && (
        <div className="mt-1">
          <HumanReviewBadge />
        </div>
      )}
    </>
  );
}

interface Column {
  key: string;
  header: string;
  className?: string;
  cell: (row: RankedCandidate, index: number) => React.ReactNode;
}

function GroupSection({
  group,
  title,
  description,
  data,
  columns,
  noun,
  empty,
  refreshing,
  stale,
  onPageChange,
}: {
  group: RankedGroup;
  title: string;
  description: string;
  data: RankedCandidatesResponse;
  columns: Column[];
  noun: [string, string];
  empty: string;
  refreshing: boolean;
  /**
   * F-18: the job is being rescored, so these are the previous scores. Undefined for groups that
   * don't show scores; for the others the note's line is always reserved, so it never shifts rows.
   */
  stale?: boolean;
  onPageChange: (page: number) => void;
}) {
  const { items, pagination } = data[group];
  const id = SECTION_ID[group];
  const isReview = group === "needs_manual_review";
  return (
    <section aria-labelledby={`${id}-heading`} id={id} className="scroll-mt-20 space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={`${id}-heading`} className="text-foreground text-title-3">
          {title}
        </h2>
        <Badge
          variant={isReview && pagination.total_items > 0 ? "warning" : "secondary"}
          className="font-mono tabular-nums"
        >
          <span aria-hidden="true">{pagination.total_items}</span>
          <span className="sr-only">{plural(pagination.total_items, noun[0], noun[1])}</span>
        </Badge>
      </div>
      <p className="text-muted-foreground max-w-[75ch] text-sm">{description}</p>
      {stale !== undefined && (
        <p
          aria-hidden={!stale}
          className={cn(
            "text-info flex min-h-5 items-center gap-1.5 text-[12.5px] font-medium transition-opacity duration-(--motion-base)",
            stale ? "opacity-100" : "opacity-0"
          )}
        >
          {stale && "These are the previous scores. They update when rescoring finishes."}
        </p>
      )}
      <div
        className={cn(
          "surface overflow-hidden rounded-xl",
          isReview && pagination.total_items > 0 && "border-warning/30"
        )}
      >
        <div className="overflow-x-auto" aria-busy={refreshing || stale || undefined}>
          <table className={cn(TABLE.table, "transition-opacity", refreshing && "opacity-60")}>
            <caption className="sr-only">{title}</caption>
            <thead className={TABLE.head}>
              <tr>
                {columns.map((col) => (
                  <th key={col.key} scope="col" className={cn(TABLE.th, col.className)}>
                    {col.header || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {items.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="text-muted-foreground px-5 py-6 text-center text-sm"
                  >
                    {empty}
                  </td>
                </tr>
              ) : (
                items.map((row, index) => (
                  <tr key={row.application_id} style={staggerStyle(index)} className={TABLE.row}>
                    {columns.map((col) => (
                      <td key={col.key} className={cn(TABLE.td, col.className)}>
                        {col.cell(row, index)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          perPage={RANKED_PAGE_SIZE}
          totalItems={pagination.total_items}
          totalPages={pagination.total_pages}
          noun={pagination.total_items === 1 ? noun[0] : noun[1]}
          label={`Pagination, ${title}`}
          onPageChange={onPageChange}
          disabled={refreshing}
        />
      </div>
    </section>
  );
}

/** What a row can do: open its score explanation (F-15) and change its stage (F-16). */
interface RowActions {
  onExplain: (row: RankedCandidate) => void;
  renderStage: (row: RankedCandidate) => React.ReactNode;
}

function stageCol({ renderStage }: RowActions): Column {
  return { key: "stage", header: "Stage", cell: (row) => renderStage(row) };
}
const parseCol: Column = {
  key: "parse",
  header: "Parse status",
  cell: (row) => <ParseStatus status={row.cv_status} />,
};
const appliedCol: Column = {
  key: "applied",
  header: "Applied",
  className: "hidden lg:table-cell text-muted-foreground whitespace-nowrap tabular-nums",
  cell: (row) => formatDate(row.applied_at),
};

/** Opens the score explanation (F-15). Only rows with a score to explain get one. */
function explainCol({ onExplain }: RowActions): Column {
  return {
    key: "explain",
    header: "",
    className: "text-right",
    cell: (row) =>
      row.score !== null ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Why this score: ${row.full_name}`}
          onClick={() => onExplain(row)}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "whitespace-nowrap")}
        >
          <Info aria-hidden="true" />
          <span className="hidden sm:inline">Why this score</span>
        </button>
      ) : null,
  };
}

/**
 * `showRank` is off when the list isn't sorted by score from the top (F-17): a row's position is
 * then not its rank. The score itself is always shown as stored.
 */
function rankedColumns(page: number, actions: RowActions, showRank = true): Column[] {
  return [
    ...(showRank
      ? [
          {
            key: "rank",
            header: "#",
            className: "w-12",
            cell: (_: RankedCandidate, i: number) => (
              <span className="text-muted-foreground font-mono text-[13px] tabular-nums">
                #{(page - 1) * RANKED_PAGE_SIZE + i + 1}
              </span>
            ),
          },
        ]
      : []),
    {
      key: "candidate",
      header: "Candidate",
      cell: (row) => <CandidateCell row={row} showApplied />,
    },
    {
      key: "score",
      header: "Score",
      cell: (row) =>
        row.score !== null && row.band !== null ? (
          <ScoreBand score={row.score} band={row.band} />
        ) : (
          <span className="text-muted-foreground text-xs">{scoreStatusLabel(row.status)}</span>
        ),
    },
    stageCol(actions),
    parseCol,
    {
      key: "experience",
      header: "Experience",
      className: "hidden lg:table-cell text-muted-foreground whitespace-nowrap tabular-nums",
      cell: (row) =>
        row.experience_years === null
          ? "—"
          : plural(Math.floor(row.experience_years * 10) / 10, "year", "years"),
    },
    explainCol(actions),
  ];
}

function reviewColumns(actions: RowActions): Column[] {
  return [
    { key: "candidate", header: "Candidate", cell: (row) => <CandidateCell row={row} /> },
    parseCol,
    stageCol(actions),
    appliedCol,
    {
      key: "action",
      header: "",
      className: "text-right",
      cell: (row) => (
        <Link
          href={`/candidates/${row.candidate_id}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Check CV<span className="sr-only"> of {row.full_name}</span>
        </Link>
      ),
    },
  ];
}

function unrankedColumns(actions: RowActions): Column[] {
  return [
    { key: "candidate", header: "Candidate", cell: (row) => <CandidateCell row={row} /> },
    {
      key: "status",
      header: "Score",
      cell: (row) => (
        <span className="text-muted-foreground text-xs">{scoreStatusLabel(row.status)}</span>
      ),
    },
    stageCol(actions),
    parseCol,
    appliedCol,
    // Being rescored: the previous result can still be explained.
    explainCol(actions),
  ];
}

/**
 * F-14: a job's candidates ranked by score (B-19), with bands from L-18. Candidates whose CV
 * failed or needs a check have their own "Needs manual review" group and are never ranked last.
 * The list is advisory: nothing is hidden or rejected, and every candidate is one click away.
 * Each group's page lives in the URL (`?ranked_page=&review_page=&unranked_page=`).
 */
export function RankedCandidates({ jobId }: { jobId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const pages = {
    ranked: parsePositiveInt(searchParams.get(PAGE_PARAM.ranked)),
    needs_manual_review: parsePositiveInt(searchParams.get(PAGE_PARAM.needs_manual_review)),
    unranked: parsePositiveInt(searchParams.get(PAGE_PARAM.unranked)),
  };

  const { state: jobState } = useJob(jobId);
  const jobTitle = jobState.phase === "success" ? jobState.job.title : undefined;
  // The candidate whose score explanation (F-15) is open.
  const [explaining, setExplaining] = React.useState<RankedCandidate | null>(null);

  // F-16: the job's stages, the stage filter (`?stage=`) and its live counts.
  const loadStages = React.useCallback(
    async () => sortStages(unwrap(await getJobStages(jobId))),
    [jobId]
  );
  const { state: stagesState } = useResource(loadStages);
  const stages = React.useMemo(
    () => (stagesState.phase === "success" ? stagesState.data : []),
    [stagesState]
  );
  const stageCounts = useStageCounts(jobId, stages);

  // F-17: stage, score, skill, experience and sort, all from the URL. Values the job doesn't offer
  // are dropped once its stages and skills are known.
  const skills =
    jobState.phase === "success"
      ? (jobState.job.required_skills ?? [])
      : jobState.phase === "error"
        ? []
        : null;
  const stageIds = stagesState.phase === "loading" ? null : stages.map((stage) => stage.id);
  const filters = parseRankedFilters(searchParams, { skills, stageIds });
  const asWritten = parseRankedFilters(searchParams, { skills: null, stageIds: null });
  const stageFilter = filters.stage;

  const { state, refetch } = useRankedCandidates({
    jobId,
    rankedPage: pages.ranked,
    reviewPage: pages.needs_manual_review,
    unrankedPage: pages.unranked,
    filters,
  });

  // F-18: follow a background rescore (B-22); reload the list and counts once it finishes.
  const scoring = useJobScoring(jobState.phase === "success" ? jobState.job : null, {
    onSettled: () => {
      refetch();
      stageCounts.refetch();
    },
  });
  const scoringStatus = (
    <ScoringStatus
      status={jobState.phase === "error" ? "idle" : scoring.status}
      computedAt={scoring.computedAt}
      lost={scoring.lost}
    />
  );
  const rescoring = scoring.status === "rescoring";

  const { overrides, pending, move, announcer } = useStageMove({
    onMoved: () => {
      // The server's numbers replace the optimistic ones; a filtered list drops moved rows.
      refetch();
      stageCounts.refetch();
    },
    onFailed: ({ from, to }) => stageCounts.adjust(to.id, from.id),
  });

  // Every URL this page builds carries the filters; a filter change also resets the pages.
  const filterKey = JSON.stringify(filterParams(filters));
  const go = React.useCallback(
    (
      next: Partial<Record<RankedGroup, number>> & { filters?: FilterChange },
      mode: "push" | "replace" = "push"
    ) => {
      const current = JSON.parse(filterKey) as Record<string, string | undefined>;
      const merged = { ...pages, ...next };
      if (next.filters) {
        merged.ranked = 1;
        merged.needs_manual_review = 1;
        merged.unranked = 1;
      }
      const nextFilters = next.filters
        ? filterParams({
            ...parseRankedFilters(new URLSearchParams(cleanParams(current)), {
              skills: null,
              stageIds: null,
            }),
            ...next.filters,
          })
        : current;
      const url = buildUrl(pathname, {
        ...nextFilters,
        [PAGE_PARAM.ranked]: merged.ranked > 1 ? merged.ranked : undefined,
        [PAGE_PARAM.needs_manual_review]:
          merged.needs_manual_review > 1 ? merged.needs_manual_review : undefined,
        [PAGE_PARAM.unranked]: merged.unranked > 1 ? merged.unranked : undefined,
      });
      if (mode === "replace") router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pages` is derived from these three.
    [pathname, router, filterKey, pages.ranked, pages.needs_manual_review, pages.unranked]
  );
  const changeFilters = React.useCallback(
    (change: FilterChange, mode: "push" | "replace") => go({ filters: change }, mode),
    [go]
  );
  const clearAll = React.useCallback(
    () => router.push(pathname, { scroll: false }),
    [router, pathname]
  );

  // A stage or skill the job doesn't have (another job's, or a typo) is dropped from the URL.
  const needsFix = skills !== null && stageIds !== null && !sameFilters(asWritten, filters);
  React.useEffect(() => {
    if (needsFix) go({}, "replace");
  }, [needsFix, go]);

  const actions: RowActions = {
    onExplain: setExplaining,
    renderStage: (row) => {
      const override = overrides[row.application_id];
      const current = withOverride({ stageId: row.stage_id, stageName: row.stage_name }, override);
      const stageType = stages.find((stage) => stage.id === current.stageId)?.stage_type ?? null;
      return (
        <StageSelect
          candidateName={row.full_name}
          jobTitle={jobTitle}
          stageId={current.stageId}
          stageName={current.stageName}
          stageType={stageType}
          status={null}
          stages={stages}
          pending={pending.has(row.application_id)}
          onMove={(to, input) => {
            stageCounts.adjust(current.stageId, to.id);
            void move({
              applicationId: row.application_id,
              name: row.full_name,
              from: { id: current.stageId, name: current.stageName },
              to,
              reason: input?.reason,
              note: input?.note,
            });
          }}
        />
      );
    },
  };

  // A stale page past a group's end snaps to its last page. An empty group has one (empty) page.
  const data = state.phase === "success" ? state.data : null;
  const outOfRange: Partial<Record<RankedGroup, number>> = {};
  if (data) {
    for (const group of ["ranked", "needs_manual_review", "unranked"] as const) {
      const last = Math.max(1, data[group].pagination.total_pages);
      if (pages[group] > last) outOfRange[group] = last;
    }
  }
  const outOfRangeKey = JSON.stringify(outOfRange);
  React.useEffect(() => {
    const fix = JSON.parse(outOfRangeKey) as Partial<Record<RankedGroup, number>>;
    if (Object.keys(fix).length > 0) go(fix, "replace");
  }, [outOfRangeKey, go]);

  const header = <Header jobId={jobId} jobTitle={jobTitle} scoring={scoringStatus} />;

  if (state.phase === "loading" || Object.keys(outOfRange).length > 0) {
    return (
      <div className="space-y-6">
        {header}
        <RankedCandidatesSkeleton />
      </div>
    );
  }

  if (state.phase === "error") {
    let body: React.ReactNode;
    if (state.status === 404) {
      body = (
        <EmptyState
          icon={Briefcase}
          title="Job not found"
          description="It may have been removed, or the link is wrong."
          action={
            <Link href="/jobs" className={buttonVariants({ variant: "outline" })}>
              Back to jobs
            </Link>
          }
        />
      );
    } else if (state.status === 403) {
      body = (
        <EmptyState
          icon={Lock}
          title="You can't see this list"
          description="Only recruiters and admins can see the ranked list of a job's candidates."
          action={
            <Link href={`/jobs/${jobId}`} className={buttonVariants({ variant: "outline" })}>
              Back to job
            </Link>
          }
        />
      );
    } else {
      body = (
        <ErrorState
          title="Couldn't load the ranked list"
          description="Something went wrong while fetching this job's candidates."
          error={state.error}
          onRetry={refetch}
        />
      );
    }
    return (
      <div className="space-y-6">
        {header}
        {body}
      </div>
    );
  }

  const { data: ranked, refreshing } = state;
  const total =
    ranked.ranked.pagination.total_items +
    ranked.needs_manual_review.pagination.total_items +
    ranked.unranked.pagination.total_items;
  const filtering = hasActiveFilters({ ...filters, sort: DEFAULT_SORT });
  const onlyStage = stageFilter !== undefined && !hasFitFilter(filters);
  // All of the job's candidates, whatever the filters: the stage counts add up to it.
  const jobTotal = stageCounts.counts
    ? Object.values(stageCounts.counts).reduce((sum, n) => sum + n, 0)
    : null;

  return (
    <div className="space-y-6">
      {header}
      <AdvisoryPanel note={ranked.advisory_note} />

      {stages.length > 0 && (total > 0 || filtering) && (
        <StageTabs
          stages={stages}
          counts={stageCounts.counts}
          failed={stageCounts.failed}
          selected={stageFilter}
          onSelect={(stage) => changeFilters({ stage }, "push")}
        />
      )}

      {(total > 0 || filtering) && (
        <RankedFiltersBar
          filters={filters}
          skills={skills}
          shown={total}
          total={jobTotal}
          onChange={changeFilters}
          onClearAll={clearAll}
        />
      )}

      {total === 0 && filtering ? (
        <EmptyState
          icon={Users}
          title={
            onlyStage
              ? `No candidates in ${stages.find((s) => s.id === stageFilter)?.name ?? "this stage"}`
              : "No candidates match these filters"
          }
          description={
            onlyStage
              ? "Choose another stage, or show every stage."
              : "Try a lower minimum score or fewer filters. Filters never change a score."
          }
          action={
            <Button
              variant="outline"
              onClick={onlyStage ? () => changeFilters({ stage: undefined }, "push") : clearAll}
            >
              {onlyStage ? "Show all stages" : "Clear all filters"}
            </Button>
          }
        />
      ) : total === 0 ? (
        <EmptyState
          icon={Users}
          title="No candidates have applied to this job yet"
          description="Once candidates apply, they appear here ranked by how closely their CV matches this job's requirements."
          action={
            <Can action="candidate:write">
              <Link href="/candidates" className={buttonVariants({ variant: "outline" })}>
                Go to candidates
              </Link>
            </Can>
          }
        />
      ) : (
        <>
          <SummaryStrip data={ranked} />

          <GroupSection
            group="ranked"
            title="Ranked"
            description={RANKED_DESCRIPTION[filters.sort]}
            data={ranked}
            columns={rankedColumns(
              ranked.ranked.pagination.page,
              actions,
              filters.sort === DEFAULT_SORT
            )}
            noun={["ranked candidate", "ranked candidates"]}
            empty="No candidates have a score for this job yet."
            refreshing={refreshing}
            stale={rescoring}
            onPageChange={(page) => go({ ranked: page })}
          />

          <GroupSection
            group="needs_manual_review"
            title="Needs manual review"
            description="Their CV could not be read or needs a person to check it, so they have no score. They are not ranked last: open each CV and decide."
            data={ranked}
            columns={reviewColumns(actions)}
            noun={["candidate", "candidates"]}
            empty="No CVs need a manual check."
            refreshing={refreshing}
            onPageChange={(page) => go({ needs_manual_review: page })}
          />

          <GroupSection
            group="unranked"
            title="Not scored yet"
            description="Their score is being worked out or refreshed after a change. They join the ranked list when it is ready."
            data={ranked}
            columns={unrankedColumns(actions)}
            noun={["candidate", "candidates"]}
            empty="Every candidate with a readable CV has a score."
            refreshing={refreshing}
            onPageChange={(page) => go({ unranked: page })}
          />
        </>
      )}

      <p className="sr-only" aria-live="polite">
        {`${plural(total, "candidate", "candidates")}, ${ranked.needs_manual_review.pagination.total_items} needing manual review`}
      </p>
      {announcer}

      <ScoreExplanationPanel
        applicationId={explaining?.application_id ?? null}
        onClose={() => setExplaining(null)}
        candidateName={explaining?.full_name}
        jobTitle={jobTitle}
        actions={
          explaining && (
            <Link
              href={`/candidates/${explaining.candidate_id}`}
              className={buttonVariants({ variant: "outline" })}
            >
              Open candidate profile
            </Link>
          )
        }
      />
    </div>
  );
}
