"use client";

import * as React from "react";

import { Panel } from "@/components/fairness/fairness-parts";
import { ErrorState } from "@/components/common/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { ResourceState } from "@/components/candidates/use-resource";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nextScheduledRun, RUN_TIME_LABEL, type RetentionPolicy } from "./retention";

/**
 * The automation switch. It only shows what the API has saved: flipping it never changes it, it
 * asks `onRequestChange` to open a confirmation, and the saved policy comes back through props.
 */
export function AutomationPanel({
  policy,
  now,
  onRequestChange,
  onRetry,
}: {
  policy: ResourceState<RetentionPolicy>;
  now: Date;
  onRequestChange: (enable: boolean) => void;
  onRetry: () => void;
}) {
  const labelId = React.useId();
  const descId = React.useId();

  return (
    <Panel
      title="Automatic deletion"
      description="Decide whether the daily run only reports who is overdue, or deletes them."
    >
      {policy.phase === "loading" && (
        <div className="space-y-3" aria-busy="true">
          <p role="status" className="sr-only">
            Loading the deletion policy
          </p>
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      )}

      {policy.phase === "error" && (
        <ErrorState
          className="min-h-0 py-6"
          title="Couldn't load the retention settings"
          description={policy.error}
          onRetry={onRetry}
        />
      )}

      {policy.phase === "success" && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p id={labelId} className="text-foreground text-sm font-medium">
                Delete overdue candidates automatically
              </p>
              <p
                id={descId}
                className={cn(
                  "text-[13px] leading-relaxed",
                  policy.data.auto_purge_enabled ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {policy.data.auto_purge_enabled
                  ? `On: candidates past their deadline are erased every day at ${RUN_TIME_LABEL}.`
                  : "Off: the daily run is a dry run. It lists who is overdue and deletes nobody."}
              </p>
            </div>
            <Switch
              checked={policy.data.auto_purge_enabled}
              aria-labelledby={labelId}
              aria-describedby={descId}
              onCheckedChange={(checked) => onRequestChange(checked)}
            />
          </div>

          <dl className="border-border grid gap-x-8 gap-y-2 border-t pt-4 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Retention period</dt>
              <dd className="text-foreground">
                {policy.data.retention_months}{" "}
                {policy.data.retention_months === 1 ? "month" : "months"} after the last application
                closes
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Next scheduled run</dt>
              <dd className="text-foreground">
                {formatDateTime(nextScheduledRun(now).toISOString())}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Panel>
  );
}
