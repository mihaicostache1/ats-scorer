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
import { scoreStatusLabel } from "@/components/scoring/score-breakdown";
import { ScoreExplanationPanel } from "@/components/scoring/score-explanation-panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton, SkeletonTableRow } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { staggerStyle } from "@/lib/motion";
import { buildUrl, parsePositiveInt } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import {
  RANKED_PAGE_SIZE,
  useRankedCandidates,
  type RankedCandidate,
  type RankedCandidatesResponse,
  type RankedGroup,
} from "./use-ranked-candidates";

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

function Header({ jobId, jobTitle }: { jobId: string; jobTitle?: string }) {
  return (
    <PageHeader
      back={{ href: `/jobs/${jobId}`, label: "Back to job", text: jobTitle ?? "Job" }}
      title="Ranked candidates"
      meta={
        <>
          <AdvisoryBadge />
          {jobTitle && <span className="text-muted-foreground text-[13px]">{jobTitle}</span>}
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
          aria-label={plural(pagination.total_items, noun[0], noun[1])}
        >
          {pagination.total_items}
        </Badge>
      </div>
      <p className="text-muted-foreground max-w-[75ch] text-sm">{description}</p>
      <div
        className={cn(
          "surface overflow-hidden rounded-xl",
          isReview && pagination.total_items > 0 && "border-warning/30"
        )}
      >
        <div className="overflow-x-auto" aria-busy={refreshing}>
          <table className={cn(TABLE.table, "transition-opacity", refreshing && "opacity-60")}>
            <caption className="sr-only">{title}</caption>
            <thead className={TABLE.head}>
              <tr>
                {columns.map((col) => (
                  <th key={col.key} scope="col" className={cn(TABLE.th, col.className)}>
                    {col.header}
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
          onPageChange={onPageChange}
          disabled={refreshing}
        />
      </div>
    </section>
  );
}

const stageCol: Column = {
  key: "stage",
  header: "Stage",
  cell: (row) => <span className="whitespace-nowrap">{row.stage_name}</span>,
};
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

type Explain = (row: RankedCandidate) => void;

/** Opens the score explanation (F-15). Only rows with a score to explain get one. */
function explainCol(onExplain: Explain): Column {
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

function rankedColumns(page: number, onExplain: Explain): Column[] {
  return [
    {
      key: "rank",
      header: "#",
      className: "w-12",
      cell: (_, i) => (
        <span className="text-muted-foreground font-mono text-[13px] tabular-nums">
          #{(page - 1) * RANKED_PAGE_SIZE + i + 1}
        </span>
      ),
    },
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
    stageCol,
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
    explainCol(onExplain),
  ];
}

const reviewColumns: Column[] = [
  { key: "candidate", header: "Candidate", cell: (row) => <CandidateCell row={row} /> },
  parseCol,
  stageCol,
  appliedCol,
  {
    key: "action",
    header: "",
    className: "text-right",
    cell: (row) => (
      <Link
        href={`/candidates/${row.candidate_id}`}
        className={buttonVariants({ variant: "outline", size: "sm" })}
        aria-label={`Check the CV of ${row.full_name}`}
      >
        Check CV
      </Link>
    ),
  },
];

function unrankedColumns(onExplain: Explain): Column[] {
  return [
    { key: "candidate", header: "Candidate", cell: (row) => <CandidateCell row={row} /> },
    {
      key: "status",
      header: "Score",
      cell: (row) => (
        <span className="text-muted-foreground text-xs">{scoreStatusLabel(row.status)}</span>
      ),
    },
    stageCol,
    parseCol,
    appliedCol,
    // Being rescored: the previous result can still be explained.
    explainCol(onExplain),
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
  // The candidate whose score explanation (F-15) is open.
  const [explaining, setExplaining] = React.useState<RankedCandidate | null>(null);
  const { state, refetch } = useRankedCandidates({
    jobId,
    rankedPage: pages.ranked,
    reviewPage: pages.needs_manual_review,
    unrankedPage: pages.unranked,
  });

  const go = React.useCallback(
    (next: Partial<Record<RankedGroup, number>>, mode: "push" | "replace" = "push") => {
      const merged = { ...pages, ...next };
      const url = buildUrl(pathname, {
        [PAGE_PARAM.ranked]: merged.ranked > 1 ? merged.ranked : undefined,
        [PAGE_PARAM.needs_manual_review]:
          merged.needs_manual_review > 1 ? merged.needs_manual_review : undefined,
        [PAGE_PARAM.unranked]: merged.unranked > 1 ? merged.unranked : undefined,
      });
      if (mode === "replace") router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pages` is derived from these three.
    [pathname, router, pages.ranked, pages.needs_manual_review, pages.unranked]
  );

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

  const jobTitle = jobState.phase === "success" ? jobState.job.title : undefined;
  const header = <Header jobId={jobId} jobTitle={jobTitle} />;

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

  return (
    <div className="space-y-6">
      {header}
      <AdvisoryPanel note={ranked.advisory_note} />

      {total === 0 ? (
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
            description="Sorted by score for this job, highest first. The order within a band matters as much as the band."
            data={ranked}
            columns={rankedColumns(ranked.ranked.pagination.page, setExplaining)}
            noun={["ranked candidate", "ranked candidates"]}
            empty="No candidates have a score for this job yet."
            refreshing={refreshing}
            onPageChange={(page) => go({ ranked: page })}
          />

          <GroupSection
            group="needs_manual_review"
            title="Needs manual review"
            description="Their CV could not be read or needs a person to check it, so they have no score. They are not ranked last: open each CV and decide."
            data={ranked}
            columns={reviewColumns}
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
            columns={unrankedColumns(setExplaining)}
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
