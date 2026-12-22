"use client";

import * as React from "react";
import Link from "next/link";
import { History } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { Callout, Panel } from "@/components/fairness/fairness-parts";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { ResourceState } from "@/components/candidates/use-resource";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  isReportStale,
  lastScheduledRun,
  RUN_TIME_LABEL,
  shortId,
  summarizeReport,
  type RetentionReport,
  type RetentionReportItem,
} from "./retention";

/** Items shown in the details list; a report can hold every overdue candidate. */
export const ITEM_LIMIT = 50;

const OUTCOME: Record<
  RetentionReportItem["outcome"],
  { label: string; variant: "warning" | "destructive" | "secondary" }
> = {
  due: { label: "Would be deleted", variant: "warning" },
  deleted: { label: "Erased", variant: "destructive" },
  skipped: { label: "Skipped, no longer eligible", variant: "secondary" },
};

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="surface rounded-lg px-3.5 py-3">
      <dt className="text-muted-foreground text-[12px]">{label}</dt>
      <dd className="text-foreground mt-0.5 text-2xl font-semibold tabular-nums">{value}</dd>
      <p className="text-muted-foreground mt-0.5 text-[11.5px] leading-snug">{hint}</p>
    </div>
  );
}

/**
 * The newest scheduled run (B-29). The report has no status or error field, so what this shows is
 * derived: counts come from its items, and a report older than the last scheduled run is flagged,
 * because a run that fails writes no report at all.
 */
export function LastRunPanel({
  report,
  now,
  onRetry,
}: {
  report: ResourceState<RetentionReport>;
  now: Date;
  onRetry: () => void;
}) {
  return (
    <Panel
      title="Last run"
      description="What the most recent scheduled run found, and what it did."
    >
      {report.phase === "loading" && (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}

      {report.phase === "error" && report.notFound && (
        <EmptyState
          icon={History}
          className="min-h-0 py-8"
          title="No run has happened yet"
          description={`The first scheduled run is at ${RUN_TIME_LABEL}. It is a dry run until automatic deletion is turned on.`}
        />
      )}

      {report.phase === "error" && !report.notFound && (
        <ErrorState
          className="min-h-0 py-6"
          title="Couldn't load the last run"
          description={report.error}
          onRetry={onRetry}
        />
      )}

      {report.phase === "success" && <ReportView report={report.data} now={now} />}
    </Panel>
  );
}

function ReportView({ report, now }: { report: RetentionReport; now: Date }) {
  const summary = summarizeReport(report);
  const live = summary.mode === "live";
  const stale = isReportStale(report, now);
  const shown = report.items.slice(0, ITEM_LIMIT);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={live ? "destructive" : "info"}>{live ? "Live run" : "Dry run"}</Badge>
        <p className="text-foreground text-sm">
          Run for <time dateTime={summary.runDate}>{formatDate(summary.runDate)}</time>, reported{" "}
          <time dateTime={summary.ranAt}>{formatDateTime(summary.ranAt)}</time>
        </p>
      </div>

      {stale && (
        <Callout tone="warning" title="The latest scheduled run has not reported" role="status">
          This report is for {formatDate(summary.runDate)}, but a run was due{" "}
          {formatDateTime(lastScheduledRun(now).toISOString())}. A run that fails writes no report
          and is retried, so it may have failed. Check the worker if this persists.
        </Callout>
      )}

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Candidates processed"
          value={summary.processed}
          hint="Overdue when the run started"
        />
        <Stat
          label={live ? "Erased" : "Would be erased"}
          value={live ? summary.deleted : summary.due}
          hint={live ? "Deleted for good" : "Nothing was deleted"}
        />
        <Stat label="Skipped" value={summary.skipped} hint="No longer eligible when rechecked" />
        <Stat label="Errors" value={0} hint="A failed run leaves no report" />
      </dl>

      <p className="text-muted-foreground text-[13px] leading-relaxed">
        Retention erases candidates; it does not anonymize them. The report records outcomes, not
        errors, so a count of zero means the run finished without reporting any.
      </p>

      {report.items.length > 0 && (
        <details className="border-border group rounded-lg border">
          <summary className="text-foreground focus-visible:ring-ring cursor-pointer rounded-lg px-3.5 py-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none">
            Candidates in this report ({report.items.length})
          </summary>
          <div className="border-border overflow-x-auto border-t">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Candidates in the latest retention report</caption>
              <thead className="text-muted-foreground border-border border-b">
                <tr>
                  {["Candidate", "Deletion was due", "Outcome"].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="h-9 px-3.5 text-[12px] font-medium whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.candidate_id} className="border-border border-b last:border-0">
                    <td className="px-3.5 py-2 font-mono text-[12.5px]">
                      {item.outcome === "deleted" ? (
                        // An erased candidate has no profile to open.
                        <span title={item.candidate_id}>{shortId(item.candidate_id)}</span>
                      ) : (
                        <Link
                          href={`/candidates/${item.candidate_id}`}
                          title={item.candidate_id}
                          className="text-link focus-visible:ring-ring rounded underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                        >
                          {shortId(item.candidate_id)}
                        </Link>
                      )}
                    </td>
                    <td className="text-muted-foreground px-3.5 py-2 tabular-nums">
                      {formatDate(item.deletion_due_at)}
                    </td>
                    <td className="px-3.5 py-2">
                      <Badge variant={OUTCOME[item.outcome].variant}>
                        {OUTCOME[item.outcome].label}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {report.items.length > shown.length && (
              <p className="text-muted-foreground border-border border-t px-3.5 py-2 text-[12.5px]">
                Showing the first {shown.length} of {report.items.length}.
              </p>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
