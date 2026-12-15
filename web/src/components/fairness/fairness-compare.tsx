"use client";

import * as React from "react";
import { Info } from "lucide-react";

import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ComparisonChart } from "./fairness-charts";
import { Callout, Panel, StandingBadge } from "./fairness-parts";
import {
  attributeLabel,
  attributes,
  defaultRun,
  differences,
  formatRate,
  formatRatio,
  groupLabel,
  reportLabel,
  rowsFor,
  standing,
  summaryFor,
  type FairnessReport,
  type ReportEnvelope,
} from "./fairness-report";

export interface LoadedReport {
  envelope: ReportEnvelope;
  /** Null when the stored JSON isn't a version 1.0 report. */
  report: FairnessReport | null;
}

const signed = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return "no change";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(2)}`;
};

const TH = "h-9 px-3 text-left text-[12px] font-medium whitespace-nowrap first:pl-0";
const TD = "px-3 py-2 align-middle first:pl-0";

function GroupComparison({
  current,
  other,
  runId,
  attribute,
}: {
  current: FairnessReport;
  other: FairnessReport;
  runId: string;
  attribute: string;
}) {
  // Each report is judged against its own yardstick, and its badge says which.
  const threshold = current.settings.four_fifths_threshold;
  const otherThreshold = other.settings.four_fifths_threshold;
  const theirs = new Map(rowsFor(other, runId, attribute).map((row) => [row.group, row]));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <caption className="text-foreground pb-1 text-left text-sm font-semibold">
          {attributeLabel(attribute)}
        </caption>
        <thead className="border-border text-muted-foreground border-b">
          <tr>
            <th scope="col" className={TH}>
              Group
            </th>
            <th scope="col" className={TH}>
              This report: rate, ratio
            </th>
            <th scope="col" className={TH}>
              Standing
            </th>
            <th scope="col" className={TH}>
              Compared: rate, ratio
            </th>
            <th scope="col" className={TH}>
              Standing
            </th>
            <th scope="col" className={TH}>
              Ratio change
            </th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rowsFor(current, runId, attribute).map((row) => {
            const match = theirs.get(row.group);
            return (
              <tr key={row.group}>
                <th scope="row" className={cn(TD, "text-foreground text-left font-medium")}>
                  {groupLabel(row.group)}
                </th>
                <td className={cn(TD, "whitespace-nowrap tabular-nums")}>
                  {formatRate(row.selection_rate)}, {formatRatio(row.impact_ratio)}
                </td>
                <td className={TD}>
                  <StandingBadge value={standing(row)} threshold={threshold} />
                </td>
                <td className={cn(TD, "whitespace-nowrap tabular-nums")}>
                  {match
                    ? `${formatRate(match.selection_rate)}, ${formatRatio(match.impact_ratio)}`
                    : "Not in that report"}
                </td>
                <td className={TD}>
                  {match && <StandingBadge value={standing(match)} threshold={otherThreshold} />}
                </td>
                <td className={cn(TD, "whitespace-nowrap tabular-nums")}>
                  {match && match.impact_ratio !== null && row.impact_ratio !== null
                    ? signed(match.impact_ratio - row.impact_ratio)
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Two imported reports side by side, to see what changed between releases or run settings. */
export function CompareReports({
  current,
  reports,
  compareId,
  runId,
  onSelect,
}: {
  current: { envelope: ReportEnvelope; report: FairnessReport };
  reports: LoadedReport[];
  compareId: string | undefined;
  runId: string;
  onSelect: (id: string | undefined) => void;
}) {
  const selectId = React.useId();
  const others = reports.filter((r) => r.envelope.id !== current.envelope.id && r.report);
  const chosen = others.find((r) => r.envelope.id === compareId);
  const other = chosen?.report ?? null;
  const a = current.report;
  const redaction = a.runs.find((r) => r.run_id === runId)?.redaction;
  const hasRun = other?.runs.some((r) => r.run_id === runId) ?? false;
  const diffs = other ? differences(a, other) : [];
  const shared = other && hasRun ? attributes(a, runId) : [];
  const threshold = a.settings.four_fifths_threshold;
  const otherThreshold = other?.settings.four_fifths_threshold ?? threshold;
  const sameThreshold = threshold === otherThreshold;

  return (
    <Panel
      title="Compare model versions"
      description={`Read this report against another imported one, ${
        redaction ? "with redaction on" : "with redaction off"
      } in both.`}
    >
      {others.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          There is only one readable report. Import another to compare model versions.
        </p>
      ) : (
        <div className="space-y-5">
          <div className="grid max-w-xl gap-1.5">
            <label htmlFor={selectId} className="text-foreground text-[13px] font-medium">
              Compare with
            </label>
            <Select
              id={selectId}
              value={chosen?.envelope.id ?? ""}
              onChange={(e) => onSelect(e.target.value || undefined)}
            >
              <option value="">Choose a report…</option>
              {others.map((r) => (
                <option key={r.envelope.id} value={r.envelope.id}>
                  {reportLabel(r.envelope, r.report)}
                </option>
              ))}
            </Select>
          </div>

          {other && (
            <>
              <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
                {[
                  ["This report", current.envelope, a] as const,
                  ["Compared with", chosen!.envelope, other] as const,
                ].map(([label, envelope, report]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-muted-foreground text-xs">{label}</dt>
                    <dd className="text-foreground">{reportLabel(envelope, report)}</dd>
                    <dd className="text-muted-foreground font-mono text-[11.5px] break-all">
                      {envelope.model_version}
                    </dd>
                  </div>
                ))}
              </dl>

              {diffs.length > 0 && (
                <Callout title="These two reports are not directly comparable">
                  They were built differently ({diffs.join("; ")}), so a change may come from the
                  test set or its settings rather than from the model.
                </Callout>
              )}
              {a.model_version === other.model_version && (
                <Callout tone="info" icon={Info} title="Both reports have the same model version">
                  Any difference comes from how the check was run, for example{" "}
                  {Boolean(defaultRun(a).embeddings) !== Boolean(defaultRun(other).embeddings)
                    ? "one used embeddings and the other did not"
                    : "the date or the test set"}
                  .
                </Callout>
              )}

              {!hasRun ? (
                <p className="text-muted-foreground text-sm">
                  The other report has no run called {runId}.
                </p>
              ) : (
                <>
                  <ComparisonChart
                    title="Lowest impact ratio by grouping"
                    summary={`Each bar is the lowest judged impact ratio. ${
                      sameThreshold
                        ? `The dashed line is the ${formatRatio(threshold)} yardstick.`
                        : `The dashed lines are each report's own yardstick: ${formatRatio(
                            threshold
                          )} for this report, ${formatRatio(otherThreshold)} for the compared one.`
                    }`}
                    series={[
                      { key: "a", name: "This report" },
                      { key: "b", name: "Compared report" },
                    ]}
                    data={shared.map((attribute) => {
                      const mine = summaryFor(a, runId, attribute)?.min_impact_ratio ?? null;
                      const theirs = summaryFor(other, runId, attribute)?.min_impact_ratio ?? null;
                      const text = (v: number | null, line: number) =>
                        v === null ? "not judged" : `${formatRatio(v)}${v < line ? " ▼" : ""}`;
                      return {
                        label: attributeLabel(attribute),
                        a: mine,
                        b: theirs,
                        aText: text(mine, threshold),
                        bText: text(theirs, otherThreshold),
                      };
                    })}
                    domainMax={1.2}
                    formatTick={(v) => v.toFixed(2)}
                    thresholds={
                      sameThreshold
                        ? [{ value: threshold, label: `${formatRatio(threshold)} yardstick` }]
                        : [
                            {
                              value: threshold,
                              label: `${formatRatio(threshold)} this report`,
                            },
                            {
                              value: otherThreshold,
                              label: `${formatRatio(otherThreshold)} compared`,
                            },
                          ]
                    }
                    tableHeaders={["Grouping", "This report", "Compared report"]}
                    tableRows={shared.map((attribute) => ({
                      label: attributeLabel(attribute),
                      cells: [
                        formatRatio(summaryFor(a, runId, attribute)?.min_impact_ratio ?? null),
                        formatRatio(summaryFor(other, runId, attribute)?.min_impact_ratio ?? null),
                      ],
                    }))}
                  />
                  {shared.map((attribute) => (
                    <GroupComparison
                      key={attribute}
                      current={a}
                      other={other}
                      runId={runId}
                      attribute={attribute}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
