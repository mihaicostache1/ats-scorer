"use client";

import * as React from "react";
import { History, Info } from "lucide-react";

import {
  getApplication,
  getApplicationHistory,
  getJobStages,
  listRejectionReasons,
  listUsers,
} from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/session-provider";
import { buildTimeline, type HistoryView, type TimelineRow } from "./history";
import { HumanReviewBadge } from "./human-review-badge";

/** Admins can look names up; this is the most one page returns. Others fall back to "A team member". */
const USER_LOOKUP_LIMIT = 100;

function HistorySkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading decision history">
      {Array.from({ length: 3 }).map((_, i) => (
        <Skeleton key={i} className="h-16 w-full rounded-xl" />
      ))}
    </div>
  );
}

function Entry({ row, current, view }: { row: TimelineRow; current: boolean; view: HistoryView }) {
  return (
    <li className="group relative pl-6">
      {/* The rail and its dot are decoration; the order and the words carry the meaning. */}
      <span
        aria-hidden="true"
        className="bg-border absolute top-5 -bottom-3 left-[5px] w-px group-last:hidden"
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-[7px] left-0 size-[11px] rounded-full border-2",
          current ? "border-electric bg-electric" : "border-border-strong bg-background"
        )}
      />
      <div className="surface rounded-xl px-3.5 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-foreground text-[13.5px] font-medium">
            {row.title}
            {current && <span className="text-muted-foreground font-normal"> · current stage</span>}
          </p>
          <time dateTime={row.movedAt} className="text-muted-foreground text-xs tabular-nums">
            {formatDateTime(row.movedAt)}
          </time>
        </div>
        <dl className="text-muted-foreground mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-xs">
          <div className="flex gap-1.5">
            <dt>Score then</dt>
            <dd className="text-foreground font-mono tabular-nums">
              {row.score ?? "none yet"}
              {row.score !== null && <span className="text-muted-foreground">/100</span>}
            </dd>
          </div>
          {view === "full" && row.modelVersion && (
            <div className="flex gap-1.5">
              <dt>Model</dt>
              <dd className="text-foreground font-mono">{row.modelVersion}</dd>
            </div>
          )}
          {view === "full" && row.actor && (
            <div className="flex gap-1.5">
              <dt>By</dt>
              <dd className="text-foreground">{row.actor}</dd>
            </div>
          )}
        </dl>
        {view === "full" && row.reason && (
          <p className="text-foreground/90 mt-2 text-[13px]">
            <span className="text-muted-foreground">Reason: </span>
            {row.reason}
          </p>
        )}
        {view === "full" && row.note && (
          <p className="text-foreground/90 mt-1 text-[13px] break-words whitespace-pre-line">
            <span className="text-muted-foreground">Note: </span>
            {row.note}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * F-25 (B-20): every stage an application entered, oldest first, with who moved it, when, why and
 * the score it had at that moment. Viewers get a limited version (stages, dates, scores): the
 * restriction is applied in `buildTimeline`, so notes, reasons and actors are never rendered for
 * them. Everything is read from the real API; nothing here recomputes a score.
 */
export function DecisionHistory({
  applicationId,
  headingLevel = 3,
}: {
  applicationId: string;
  headingLevel?: 2 | 3 | 4;
}) {
  const { can, user } = useSession();
  const view: HistoryView = can("decision-history:full") ? "full" : "limited";
  const isAdmin = user?.role === "admin";
  const selfId = user?.id;

  const load = React.useCallback(async () => {
    const application = unwrap(await getApplication(applicationId));
    const [history, stages, reasons, users] = await Promise.all([
      getApplicationHistory(applicationId).then(unwrap),
      getJobStages(application.job_id).then(unwrap),
      // Reasons, notes and names are not shown in the limited view, so they are not fetched.
      view === "full" ? listRejectionReasons().then(unwrap) : Promise.resolve([]),
      isAdmin
        ? listUsers({ per_page: USER_LOOKUP_LIMIT })
            .then((result) => result.data?.items ?? [])
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    return {
      application,
      rows: buildTimeline(history, {
        stages,
        reasonLabels: new Map(reasons.map((reason) => [reason.code, reason.label])),
        view,
        actors: { names: new Map(users.map((u) => [u.id, u.full_name])), selfId },
      }),
    };
  }, [applicationId, view, isAdmin, selfId]);
  const { state, refetch } = useResource(load);

  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const headingId = React.useId();

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading id={headingId} className="text-foreground text-[15px] font-semibold">
          Decision history
        </Heading>
        {state.phase === "success" && state.data.application.human_only_assessment && (
          <HumanReviewBadge />
        )}
      </div>

      {view === "limited" && (
        <p className="text-muted-foreground flex items-start gap-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>You see a limited history: stages, dates and the score at the time.</span>
        </p>
      )}

      {state.phase === "loading" && <HistorySkeleton />}
      {state.phase === "error" && (
        <ErrorState
          title="Couldn't load the decision history"
          description="Something went wrong while fetching this application's history."
          error={state.error}
          onRetry={refetch}
          className="min-h-[140px]"
        />
      )}
      {state.phase === "success" &&
        (state.data.rows.length === 0 ? (
          <EmptyState
            icon={History}
            title="No decisions recorded yet"
            description="Moves between stages appear here, with the score at the time."
            className="min-h-[140px]"
          />
        ) : (
          <ol aria-label="Decision history, oldest first" className="space-y-3">
            {state.data.rows.map((row, index) => (
              <Entry
                key={row.id}
                row={row}
                view={view}
                current={index === state.data.rows.length - 1}
              />
            ))}
          </ol>
        ))}
    </section>
  );
}
