"use client";

import * as React from "react";
import Link from "next/link";
import { Eye, ListChecks } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { Pagination } from "@/components/common/pagination";
import { Callout, Panel } from "@/components/fairness/fairness-parts";
import { SkeletonTableRow } from "@/components/ui/skeleton";
import type { ResourceState } from "@/components/candidates/use-resource";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DueCandidate } from "./retention";

export const DUE_PAGE_SIZE = 10;

export interface DuePage {
  items: DueCandidate[];
  pagination: {
    page: number;
    per_page: number;
    total_items: number;
    total_pages: number;
  };
}

const COLUMNS = ["Candidate", "Last application closed", "Deletion due"] as const;

/**
 * Who the next scheduled run would take, read live from the review list (B-23) with `days=0`.
 * It is a preview, not the report: the report only exists after a run.
 */
export function DuePreviewPanel({
  due,
  page,
  onPageChange,
  onRetry,
  autoDelete,
}: {
  due: ResourceState<DuePage>;
  page: number;
  onPageChange: (page: number) => void;
  onRetry: () => void;
  /** Whether the next run will delete them (true) or only report them (false). */
  autoDelete: boolean | null;
}) {
  return (
    <Panel
      title="Due at the next run"
      description="Candidates whose retention deadline has already passed, as of now."
    >
      <div className="space-y-4">
        {autoDelete !== null && (
          <Callout
            tone={autoDelete ? "warning" : "info"}
            icon={autoDelete ? undefined : Eye}
            title={
              autoDelete
                ? "These candidates will be erased at the next run"
                : "A dry run: these candidates will be listed in the report, not deleted"
            }
            role="status"
          >
            {autoDelete
              ? "Automatic deletion is on. Anyone listed here is permanently erased unless they stop being overdue first."
              : "Automatic deletion is off. Turning it on changes the next run from a report into a deletion."}
          </Callout>
        )}

        {due.phase === "error" && (
          <ErrorState
            className="min-h-0 py-6"
            title="Couldn't load the candidates who are overdue"
            description={due.error}
            onRetry={onRetry}
          />
        )}

        {due.phase === "success" && due.data.pagination.total_items === 0 && (
          <EmptyState
            icon={ListChecks}
            className="min-h-0 py-8"
            title="No candidates are overdue"
            description="The next run would delete nothing."
          />
        )}

        {(due.phase === "loading" ||
          (due.phase === "success" && due.data.pagination.total_items > 0)) && (
          <div className="border-border -mx-4 overflow-hidden border-y sm:-mx-5">
            <div className="overflow-x-auto" aria-busy={due.phase === "loading"}>
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Candidates overdue for deletion</caption>
                <thead className="border-border bg-background-secondary/60 text-muted-foreground border-b">
                  <tr>
                    {COLUMNS.map((header) => (
                      <th
                        key={header}
                        scope="col"
                        className="h-9 px-4 text-[12px] font-medium whitespace-nowrap first:pl-5 last:pr-5"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {due.phase === "loading" &&
                    Array.from({ length: 3 }).map((_, i) => (
                      <SkeletonTableRow key={i} columns={COLUMNS.length} />
                    ))}
                  {due.phase === "success" &&
                    due.data.items.map((c) => (
                      <tr key={c.candidate_id} className="border-border border-b last:border-0">
                        <td className="px-4 py-2.5 pl-5">
                          <Link
                            href={`/candidates/${c.candidate_id}`}
                            className="text-link focus-visible:ring-ring rounded font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                          >
                            {c.full_name}
                          </Link>
                        </td>
                        <td className="text-muted-foreground px-4 py-2.5 tabular-nums">
                          {formatDate(c.last_application_closed_at)}
                        </td>
                        <td
                          className={cn(
                            "text-foreground px-4 py-2.5 pr-5 tabular-nums",
                            autoDelete && "font-medium"
                          )}
                        >
                          {formatDate(c.deletion_due_at)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {due.phase === "success" && (
              <Pagination
                page={page}
                perPage={DUE_PAGE_SIZE}
                totalItems={due.data.pagination.total_items}
                totalPages={due.data.pagination.total_pages}
                noun="candidates"
                onPageChange={onPageChange}
              />
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
