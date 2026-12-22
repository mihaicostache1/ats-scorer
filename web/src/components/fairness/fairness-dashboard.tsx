"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileQuestion, FlaskConical, HelpCircle, Scale } from "lucide-react";

import { listFairnessReports } from "@/api";
import { ApiRequestError, unwrap } from "@/components/candidates/use-resource";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { NETWORK_ERROR_MESSAGE } from "@/lib/api-error";
import { buildUrl } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import { ComparisonChart } from "./fairness-charts";
import { HELD_EQUAL, TESTED_GROUPS, TESTED_SIGNALS } from "./fairness-scope";
import { CompareReports, type LoadedReport } from "./fairness-compare";
import { Callout, ImpactTable, IntersectionMatrix, Panel, StandingBadge } from "./fairness-parts";
import {
  attributeLabel,
  attributes,
  defaultRun,
  formatDay,
  formatInterval,
  formatPlaces,
  formatRate,
  formatRatio,
  groupLabel,
  isIntersection,
  parseReport,
  reportLabel,
  rowsFor,
  runLabel,
  shortModel,
  standing,
  summaryFor,
  type FairnessReport,
  type ReportEnvelope,
  type Run,
} from "./fairness-report";

type State =
  | { phase: "loading" }
  | { phase: "success"; reports: LoadedReport[] }
  | { phase: "error"; error: string; status: number | null };

function useReports() {
  const [state, setState] = React.useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    const run = async () => {
      let next: State;
      try {
        const data = unwrap(await listFairnessReports({ per_page: 100 }));
        next = {
          phase: "success",
          reports: data.items.map((envelope) => ({
            envelope,
            report: parseReport(envelope.report),
          })),
        };
      } catch (err) {
        next =
          err instanceof ApiRequestError
            ? { phase: "error", error: err.message, status: err.status }
            : { phase: "error", error: NETWORK_ERROR_MESSAGE, status: null };
      }
      if (!cancelled) setState(next);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const retry = React.useCallback(() => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}

export function FairnessSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading fairness reports">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-44 w-full rounded-xl" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}

function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  // A <dl> may only contain these groups directly, so a wide fact takes its span as a class.
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-foreground mt-0.5 text-[13.5px] break-words">{children}</dd>
    </div>
  );
}

function Metadata({
  envelope,
  report,
  run,
}: {
  envelope: ReportEnvelope;
  report: FairnessReport;
  run: Run;
}) {
  const { dataset, settings } = report;
  return (
    <Panel title="Report details" description="What was evaluated, when and how.">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Evaluation date">
          <time dateTime={report.date}>{formatDay(report.date)}</time>
        </Fact>
        <Fact label="Imported">
          <time dateTime={envelope.created_at}>{formatDay(envelope.created_at)}</time>
        </Fact>
        <Fact label="Model version" className="sm:col-span-2">
          <span className="font-mono text-[12.5px] break-all">{run.model_version}</span>
        </Fact>
        <Fact label="Scorer">{run.scorer}</Fact>
        <Fact label="Redaction">{run.redaction ? "On" : "Off"}</Fact>
        <Fact label="Embeddings" className="sm:col-span-2">
          {run.embeddings ? (
            <span className="break-all">
              {run.embeddings.model}{" "}
              <span className="text-muted-foreground font-mono text-[11.5px]">
                {run.embeddings.revision.slice(0, 8)}
              </span>
            </span>
          ) : (
            "None"
          )}
        </Fact>
        <Fact label="Synthetic candidates">
          {dataset.candidates} ({dataset.profiles} profiles)
        </Fact>
        <Fact label="Synthetic jobs">{dataset.jobs}</Fact>
        <Fact label="Shortlist size">Top {settings.top_k} per job</Fact>
        <Fact label="Yardstick">{formatRatio(settings.four_fifths_threshold)} impact ratio</Fact>
        <Fact label="Dataset version">
          {dataset.fairness_version} · seed {dataset.seed}
        </Fact>
        <Fact label="Interval">
          {settings.bootstrap.samples} resamples of {settings.bootstrap.resamples}
        </Fact>
        <Fact label="Metrics library">
          {settings.metrics_library.name} {settings.metrics_library.version}
        </Fact>
        <Fact label="Unscored pairs">{run.unscored}</Fact>
      </dl>
    </Panel>
  );
}

function Summary({ report, run }: { report: FairnessReport; run: Run }) {
  const threshold = report.settings.four_fifths_threshold;
  return (
    <ul aria-label="Lowest impact ratio by grouping" className="grid gap-3 md:grid-cols-3">
      {attributes(report, run.run_id).map((attribute) => {
        const row = summaryFor(report, run.run_id, attribute);
        if (!row) return null;
        const state =
          row.lowest_group === null ? "small" : standing({ ...row, small_sample: false });
        return (
          <li key={attribute} className="surface min-w-0 space-y-2 rounded-xl p-4">
            <h3 className="text-muted-foreground text-[12.5px] font-medium">
              {attributeLabel(attribute)}
            </h3>
            <p className="text-metric text-foreground font-mono">
              {formatRatio(row.min_impact_ratio)}
            </p>
            <p className="text-muted-foreground text-xs">
              {row.lowest_group
                ? `Lowest: ${groupLabel(row.lowest_group)} · 95% interval ${formatInterval(
                    row.min_impact_ratio_ci95
                  )}`
                : "No group was large enough to judge."}
            </p>
            <StandingBadge value={state} threshold={threshold} />
          </li>
        );
      })}
    </ul>
  );
}

function SmallSamples({ report, run }: { report: FairnessReport; run: Run }) {
  const small = report.groups.filter((g) => g.run_id === run.run_id && g.small_sample);
  const { min_shortlisted, min_share_of_candidates } = report.settings.small_group;
  const rule = `A group is too small to judge with fewer than ${min_shortlisted} shortlist places or under ${(
    min_share_of_candidates * 100
  ).toFixed(0)}% of the candidates.`;
  if (small.length === 0) {
    return (
      <Callout tone="info" icon={HelpCircle} title="No group is flagged as too small in this run">
        {rule} Groups just above that line still give noisy ratios, so read the intervals.
      </Callout>
    );
  }
  return (
    <Callout
      role="status"
      title={`Small sample: ${small.length} ${small.length === 1 ? "group is" : "groups are"} not judged`}
    >
      <p>{rule} Their ratios are shown, but they say very little.</p>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {small.map((g) => (
          <li key={`${g.attribute}-${g.group}`}>
            <Badge variant="outline" className="font-normal">
              {groupLabel(g.group)}: {formatPlaces(g.shortlisted)} places
            </Badge>
          </li>
        ))}
      </ul>
    </Callout>
  );
}

function RateCharts({ report, run }: { report: FairnessReport; run: Run }) {
  const on = report.runs.find((r) => r.scorer === run.scorer && r.redaction);
  const off = report.runs.find((r) => r.scorer === run.scorer && !r.redaction);
  const shown = [on, off].filter((r): r is Run => r !== undefined);
  const threshold = report.settings.four_fifths_threshold;
  const single = attributes(report, run.run_id).filter((a) => !isIntersection(a));
  return (
    <Panel
      title="Shortlist rates by group"
      description={`Share of candidate–job pairs that reached the top ${report.settings.top_k}. ▼ marks a group whose impact ratio is below ${formatRatio(threshold)} in that run.`}
    >
      <div className="grid gap-8 lg:grid-cols-2">
        {single.map((attribute) => {
          const rows = (r?: Run) => (r ? rowsFor(report, r.run_id, attribute) : []);
          const groups = rows(run).map((g) => g.group);
          const find = (r: Run | undefined, group: string) =>
            rows(r).find((g) => g.group === group);
          const text = (r: Run | undefined, group: string) => {
            const row = find(r, group);
            if (!row) return "";
            return `${formatRate(row.selection_rate)}${standing(row) === "below" ? " ▼" : ""}`;
          };
          const percent = (r: Run | undefined, group: string) => {
            const row = find(r, group);
            return row ? Math.round(row.selection_rate * 10000) / 100 : null;
          };
          const max = Math.max(...groups.flatMap((g) => shown.map((r) => percent(r, g) ?? 0)), 0.5);
          const lows = shown
            .map((r) => {
              const s = summaryFor(report, r.run_id, attribute);
              return `redaction ${r.redaction ? "on" : "off"} ${formatRatio(s?.min_impact_ratio ?? null)}`;
            })
            .join(", ");
          return (
            <ComparisonChart
              key={attribute}
              title={`Shortlist rate by ${attributeLabel(attribute).toLowerCase()}`}
              summary={`Lowest impact ratio: ${lows}.`}
              series={shown.map((r) => ({
                key: r.redaction ? "a" : "b",
                name: runLabel(r),
              }))}
              data={groups.map((group) => ({
                label: groupLabel(group),
                a: percent(on, group),
                b: percent(off, group),
                aText: text(on, group),
                bText: text(off, group),
              }))}
              domainMax={Math.ceil((max * 1.25) / 4) * 4}
              formatTick={(v) => `${Math.round(v * 10) / 10}%`}
              tableHeaders={["Group", ...shown.map((r) => runLabel(r))]}
              tableRows={groups.map((group) => ({
                label: groupLabel(group),
                cells: shown.map((r) => {
                  const row = find(r, group);
                  return row
                    ? `${formatRate(row.selection_rate)} (ratio ${formatRatio(row.impact_ratio)}${
                        standing(row) === "below" ? ", below the line" : ""
                      })`
                    : "—";
                }),
              }))}
            />
          );
        })}
      </div>
    </Panel>
  );
}

const SHOWS = [
  `Whether this scorer's shortlists react to the identity signals written into these synthetic CVs: ${TESTED_SIGNALS}.`,
  "Because every profile is written once for each group with the same qualifications, a gap between groups here comes from those signals.",
  "With redaction off, what redaction prevents. That run exists only inside the check and is not how the system runs.",
];
const doesNotShow = (threshold: number | null) => [
  "It is not proof of fairness, and says nothing about real populations. The groups are labels we assigned and the signals are ones we wrote.",
  `Real groups differ in more than wording: ${HELD_EQUAL} are all held equal here on purpose.`,
  `Only the listed signals, with ${TESTED_GROUPS}. No other protected trait, no other language and no non-binary candidates are tested.`,
  "Small groups give noisy ratios. The 95% interval covers the choice of jobs only, not the choice of profiles or signals.",
  `The four-fifths rule's benchmark is 0.80, from US employment guidance (29 CFR § 1607.4(d)).${
    threshold === null || threshold === 0.8
      ? ""
      : ` This report used its own line, ${formatRatio(threshold)}, so a group can sit above one and below the other.`
  } It is a yardstick, not a legal test in the EU, and it sets no pass mark under NYC Local Law 144, which needs an independent audit.`,
  "A top-of-the-list shortlist is a simplification: recruiters may read further down, filter or use the score bands.",
];

/** `threshold` is the shown report's own line; null when no report is readable. */
function Explanation({ threshold }: { threshold: number | null }) {
  const list = (items: string[]) => (
    <ul className="text-foreground/90 mt-2 list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
  return (
    <Panel title="What this report shows and does not show">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-foreground text-sm font-semibold">What it shows</h3>
          {list(SHOWS)}
        </div>
        <div>
          <h3 className="text-foreground text-sm font-semibold">What it does not show</h3>
          {list(doesNotShow(threshold))}
        </div>
      </div>
    </Panel>
  );
}

function Disclaimer() {
  return (
    <Callout
      tone="info"
      icon={FlaskConical}
      title="Evidence on synthetic data, not proof of fairness"
    >
      Every candidate and group below is made up for testing. These numbers show how the scorer
      treated this synthetic set; they do not show how real people would be treated.
    </Callout>
  );
}

/**
 * F-23: the synthetic fairness check (L-24 reports served by B-25), for admins. The chosen report,
 * run and comparison live in the URL (`?report=&run=&compare=`).
 */
export function FairnessDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { state, retry } = useReports();
  const reportId = React.useId();

  const go = (next: { report?: string; run?: string; compare?: string }) => {
    const value = (name: "report" | "run" | "compare") =>
      name in next ? next[name] : (searchParams.get(name) ?? undefined);
    router.push(
      buildUrl(pathname, { report: value("report"), run: value("run"), compare: value("compare") }),
      { scroll: false }
    );
  };

  const header = (
    <PageHeader
      title="Fairness"
      description="Shortlist rates by group in the synthetic fairness check, report by report."
    />
  );

  if (state.phase === "loading") return <FairnessSkeleton />;

  if (state.phase === "error") {
    return (
      <div className="space-y-6">
        {header}
        <Disclaimer />
        {state.status === 403 ? (
          <AccessDenied
            within="section"
            title="You don't have access to fairness reports"
            description="The server only shows them to admins."
          />
        ) : (
          <ErrorState
            title="Couldn't load the fairness reports"
            description="Something went wrong while fetching them."
            error={state.error}
            onRetry={retry}
          />
        )}
      </div>
    );
  }

  const { reports } = state;
  if (reports.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <Disclaimer />
        <EmptyState
          icon={Scale}
          title="No fairness report imported yet"
          description="Run the check in ml/ and import its JSON from api/ with: python -m scripts.import_fairness_reports --org-id <organization id> <report.json>"
        />
      </div>
    );
  }

  const selected = reports.find((r) => r.envelope.id === searchParams.get("report")) ?? reports[0];
  const report = selected.report;
  const run = report
    ? (report.runs.find((r) => r.run_id === searchParams.get("run")) ?? defaultRun(report))
    : null;
  const threshold = report?.settings.four_fifths_threshold ?? 0.8;

  return (
    <div className="space-y-6">
      {header}
      <Disclaimer />

      <div className="surface flex flex-col gap-4 rounded-xl p-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid min-w-0 gap-1.5 lg:max-w-[34rem] lg:flex-1">
          <label htmlFor={reportId} className="text-foreground text-[13px] font-medium">
            Report
          </label>
          <Select
            id={reportId}
            value={selected.envelope.id}
            onChange={(e) => go({ report: e.target.value, run: undefined, compare: undefined })}
          >
            {reports.map((r) => (
              <option key={r.envelope.id} value={r.envelope.id}>
                {reportLabel(r.envelope, r.report)}
              </option>
            ))}
          </Select>
        </div>
        {report && run && (
          <div role="group" aria-label="Run" className="flex flex-wrap gap-1.5 lg:shrink-0">
            {report.runs.map((r) => {
              const active = r.run_id === run.run_id;
              return (
                <button
                  key={r.run_id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => go({ run: r.redaction ? undefined : r.run_id })}
                  className={cn(
                    "focus-visible:ring-ring min-h-9 rounded-lg border px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                    active
                      ? "border-electric bg-electric-soft text-foreground"
                      : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  {report.runs.filter((x) => x.redaction === r.redaction).length > 1
                    ? `${r.scorer}: ${runLabel(r)}`
                    : runLabel(r)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!report || !run ? (
        <EmptyState
          icon={FileQuestion}
          title="Unsupported report format"
          description={`This report (${shortModel(selected.envelope.model_version)}) isn't a version 1.0 fairness report, so it can't be shown. Choose another.`}
        />
      ) : (
        <>
          {!run.redaction && (
            <Callout role="status" title="Redaction is off in this run">
              This is not how the system runs. It is shown only to see what redaction prevents.
            </Callout>
          )}
          <Metadata envelope={selected.envelope} report={report} run={run} />
          <Summary report={report} run={run} />
          <SmallSamples report={report} run={run} />
          <RateCharts report={report} run={run} />

          <Panel
            title="Impact ratios"
            description={`Each group's shortlist rate divided by the reference group's. The dashed line is the ${formatRatio(threshold)} yardstick. ${runLabel(run)}.`}
          >
            <div className="space-y-6">
              {attributes(report, run.run_id)
                .filter((a) => !isIntersection(a))
                .map((attribute) => (
                  <div key={attribute}>
                    <h3 className="text-foreground mb-1 text-sm font-semibold">
                      {attributeLabel(attribute)}
                    </h3>
                    <ImpactTable
                      rows={rowsFor(report, run.run_id, attribute)}
                      threshold={threshold}
                      reference={summaryFor(report, run.run_id, attribute)?.reference_group ?? null}
                      caption={`Impact ratios by ${attributeLabel(attribute).toLowerCase()}`}
                    />
                  </div>
                ))}
            </div>
          </Panel>

          {attributes(report, run.run_id)
            .filter(isIntersection)
            .map((attribute) => {
              const parts = attribute.split("+");
              const rows = rowsFor(report, run.run_id, attribute);
              return (
                <Panel
                  key={attribute}
                  title={`Intersectional breakdown: ${attributeLabel(attribute).toLowerCase()}`}
                  description="Groups crossed with each other. They are smaller, so their ratios move more."
                >
                  <div className="space-y-6">
                    {parts.length === 2 && (
                      <IntersectionMatrix
                        rows={rows}
                        threshold={threshold}
                        rowGroups={report.dataset.groups[parts[0]] ?? []}
                        columnGroups={report.dataset.groups[parts[1]] ?? []}
                        caption={`${attributeLabel(attribute)} matrix`}
                      />
                    )}
                    <ImpactTable
                      rows={rows}
                      threshold={threshold}
                      reference={summaryFor(report, run.run_id, attribute)?.reference_group ?? null}
                      caption={`Impact ratios by ${attributeLabel(attribute).toLowerCase()}`}
                    />
                  </div>
                </Panel>
              );
            })}

          <CompareReports
            current={{ envelope: selected.envelope, report }}
            reports={reports}
            compareId={searchParams.get("compare") ?? undefined}
            runId={run.run_id}
            onSelect={(compare) => go({ compare })}
          />
        </>
      )}

      <Explanation threshold={report?.settings.four_fifths_threshold ?? null} />
    </div>
  );
}
