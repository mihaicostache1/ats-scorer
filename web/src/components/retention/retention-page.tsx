"use client";

import * as React from "react";

import { getLatestRetentionReport, getRetentionPolicy, listCandidatesDueForRetention } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { PageHeader } from "@/components/layout/page-header";
import { AutomationPanel } from "./automation-panel";
import {
  DisableAutomationDialog,
  EnableAutomationDialog,
  type OverdueCount,
} from "./automation-dialogs";
import { DUE_PAGE_SIZE, DuePreviewPanel } from "./due-preview-panel";
import { LastRunPanel } from "./last-run-panel";
import type { RetentionPolicy } from "./retention";

/**
 * F-26: data retention for admins. The daily run (B-29) only reports who is overdue until an admin
 * turns automatic deletion on, which erases them. Each section loads on its own, so one failing
 * doesn't hide the others.
 */
export function RetentionPage() {
  const [now] = React.useState(() => new Date());
  const [page, setPage] = React.useState(1);
  // The policy the API last saved. It wins over the first read, so the switch never shows a
  // change that wasn't confirmed and saved.
  const [saved, setSaved] = React.useState<RetentionPolicy | null>(null);
  const [asking, setAsking] = React.useState<"enable" | "disable" | null>(null);

  const loadPolicy = React.useCallback(async () => unwrap(await getRetentionPolicy()), []);
  const loadDue = React.useCallback(
    async () =>
      unwrap(await listCandidatesDueForRetention({ days: 0, page, per_page: DUE_PAGE_SIZE })),
    [page]
  );
  const loadReport = React.useCallback(async () => unwrap(await getLatestRetentionReport()), []);

  const policy = useResource(loadPolicy);
  const due = useResource(loadDue);
  const report = useResource(loadReport);

  const policyState =
    saved && policy.state.phase !== "error"
      ? ({ phase: "success", data: saved } as const)
      : policy.state;
  const autoDelete = policyState.phase === "success" ? policyState.data.auto_purge_enabled : null;

  const overdue: OverdueCount =
    due.state.phase === "success"
      ? due.state.data.pagination.total_items
      : due.state.phase === "loading"
        ? "loading"
        : "unknown";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Data retention"
        description="Candidates are kept for a set time after their last application closes. A scheduled run checks every day for those past their deadline."
      />

      <AutomationPanel
        policy={policyState}
        now={now}
        onRequestChange={(enable) => setAsking(enable ? "enable" : "disable")}
        onRetry={policy.refetch}
      />
      <DuePreviewPanel
        due={due.state}
        page={page}
        onPageChange={setPage}
        onRetry={due.refetch}
        autoDelete={autoDelete}
      />
      <LastRunPanel report={report.state} now={now} onRetry={report.refetch} />

      <EnableAutomationDialog
        open={asking === "enable"}
        onOpenChange={(open) => !open && setAsking(null)}
        onSaved={setSaved}
        overdue={overdue}
        now={now}
      />
      <DisableAutomationDialog
        open={asking === "disable"}
        onOpenChange={(open) => !open && setAsking(null)}
        onSaved={setSaved}
      />
    </div>
  );
}
