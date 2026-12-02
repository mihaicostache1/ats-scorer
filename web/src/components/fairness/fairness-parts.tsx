import * as React from "react";
import { AlertTriangle, Check, HelpCircle, Minus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  formatInterval,
  formatPlaces,
  formatRate,
  formatRatio,
  groupLabel,
  standing,
  standingText,
  straddles,
  type GroupRow,
  type Standing,
} from "./fairness-report";

/** A titled glass card. */
export function Panel({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={cn("surface min-w-0 rounded-xl", className)}>
      <div className="border-border border-b px-4 py-3.5 sm:px-5">
        <h2 id={id} className="text-foreground text-[15px] font-semibold">
          {title}
        </h2>
        {description && (
          <p className="text-muted-foreground mt-0.5 text-[12.5px] leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

const TONES = {
  warning: { accent: "before:bg-warning", icon: "text-warning" },
  info: { accent: "before:bg-info", icon: "text-info" },
} as const;

/** A glass notice. The tone colours only the edge and icon; the words carry the meaning. */
export function Callout({
  tone = "warning",
  icon: Icon = AlertTriangle,
  title,
  children,
  role = "note",
}: {
  tone?: keyof typeof TONES;
  icon?: LucideIcon;
  title: string;
  children?: React.ReactNode;
  role?: "note" | "status";
}) {
  const id = React.useId();
  return (
    <div
      role={role}
      aria-labelledby={id}
      className={cn(
        "surface relative overflow-hidden rounded-xl py-3.5 pr-4 pl-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
        TONES[tone].accent
      )}
    >
      <p id={id} className="text-foreground flex items-start gap-2 text-sm font-semibold">
        <Icon className={cn("mt-0.5 size-4 shrink-0", TONES[tone].icon)} aria-hidden="true" />
        {title}
      </p>
      {children && (
        <div className="text-muted-foreground mt-1 pl-6 text-[13px] leading-relaxed">
          {children}
        </div>
      )}
    </div>
  );
}

const STANDING_STYLE: Record<Standing, { icon: LucideIcon; iconClass: string; border: string }> = {
  below: { icon: AlertTriangle, iconClass: "text-destructive", border: "border-destructive/40" },
  above: { icon: Check, iconClass: "text-success", border: "border-border-strong" },
  small: { icon: HelpCircle, iconClass: "text-warning", border: "border-warning/40 border-dashed" },
  none: { icon: Minus, iconClass: "text-muted-foreground", border: "border-border-strong" },
};

/** Icon, border style and words together, so the state never depends on colour. */
export function StandingBadge({ value, threshold }: { value: Standing; threshold: number }) {
  const { icon: Icon, iconClass, border } = STANDING_STYLE[value];
  return (
    <span
      data-standing={value}
      className={cn(
        "text-foreground inline-flex min-h-6 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[12px] font-medium",
        border
      )}
    >
      <Icon className={cn("size-3.5 shrink-0", iconClass)} aria-hidden="true" />
      {standingText(value, threshold)}
    </span>
  );
}

/** The ratio on a scale, with the yardstick as a dashed line. Decorative: the numbers are beside it. */
function Track({
  ratio,
  ci,
  threshold,
  scale,
}: {
  ratio: number | null;
  ci: [number, number] | null;
  threshold: number;
  scale: number;
}) {
  const at = (value: number) => `${(Math.min(value, scale) / scale) * 100}%`;
  return (
    <div aria-hidden="true" className="bg-secondary relative h-3 w-32 rounded-sm">
      {ratio !== null && (
        <div
          className={cn(
            "absolute inset-y-0 left-0 rounded-sm",
            ratio < threshold
              ? "bg-[repeating-linear-gradient(135deg,var(--destructive)_0_3px,transparent_3px_6px)]"
              : "bg-electric/70"
          )}
          style={{ width: at(ratio) }}
        />
      )}
      {ci !== null && (
        <div
          className="bg-foreground absolute top-1/2 h-px -translate-y-1/2"
          style={{ left: at(ci[0]), width: `calc(${at(ci[1])} - ${at(ci[0])})` }}
        />
      )}
      <div
        data-threshold-line=""
        className="border-foreground absolute -inset-y-1 border-l-2 border-dashed"
        style={{ left: at(threshold) }}
      />
    </div>
  );
}

const TH = "h-9 px-3 text-left text-[12px] font-medium whitespace-nowrap first:pl-0 last:pr-0";
const TD = "px-3 py-2.5 align-middle first:pl-0 last:pr-0";

/** Impact ratios for one attribute's groups, with the yardstick and each group's standing. */
export function ImpactTable({
  rows,
  threshold,
  reference,
  caption,
}: {
  rows: GroupRow[];
  threshold: number;
  reference: string | null;
  caption: string;
}) {
  const scale = Math.max(1.25, ...rows.map((r) => r.impact_ratio_ci95?.[1] ?? r.impact_ratio ?? 0));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-border text-muted-foreground border-b">
          <tr>
            <th scope="col" className={TH}>
              Group
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Candidates
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Shortlisted
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Rate
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Impact ratio
            </th>
            <th scope="col" className={TH}>
              95% interval
            </th>
            <th scope="col" className={TH}>
              Against the {formatRatio(threshold)} line
            </th>
            <th scope="col" className={TH}>
              Standing
            </th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rows.map((row) => {
            const state = standing(row);
            return (
              <tr
                key={row.group}
                data-flagged={state === "below" || undefined}
                className={cn(state === "below" && "bg-destructive-soft/40")}
              >
                <th scope="row" className={cn(TD, "text-foreground text-left font-medium")}>
                  <span
                    className={cn(
                      "block border-l-[3px] pl-2",
                      state === "below" ? "border-destructive" : "border-transparent"
                    )}
                  >
                    {groupLabel(row.group)}
                    {row.group === reference && (
                      <span className="text-muted-foreground block text-[11px] font-normal">
                        Reference group
                      </span>
                    )}
                  </span>
                </th>
                <td className={cn(TD, "text-right tabular-nums")}>{row.candidates}</td>
                <td className={cn(TD, "text-right tabular-nums")}>
                  {formatPlaces(row.shortlisted)}
                </td>
                <td className={cn(TD, "text-right tabular-nums")}>
                  {formatRate(row.selection_rate)}
                </td>
                <td className={cn(TD, "text-foreground text-right font-mono tabular-nums")}>
                  {formatRatio(row.impact_ratio)}
                </td>
                <td className={cn(TD, "whitespace-nowrap tabular-nums")}>
                  {formatInterval(row.impact_ratio_ci95)}
                  {straddles(row.impact_ratio_ci95, threshold) && (
                    <span className="text-muted-foreground block text-[11px]">
                      includes {formatRatio(threshold)}
                    </span>
                  )}
                </td>
                <td className={TD}>
                  <Track
                    ratio={row.impact_ratio}
                    ci={row.impact_ratio_ci95}
                    threshold={threshold}
                    scale={scale}
                  />
                </td>
                <td className={cn(TD, "min-w-40")}>
                  <StandingBadge value={state} threshold={threshold} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Two attributes crossed: rows are the first's groups, columns the second's. */
export function IntersectionMatrix({
  rows,
  threshold,
  rowGroups,
  columnGroups,
  caption,
}: {
  rows: GroupRow[];
  threshold: number;
  rowGroups: string[];
  columnGroups: string[];
  caption: string;
}) {
  const find = (a: string, b: string) => rows.find((r) => r.group === `${a}+${b}`);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[26rem] table-fixed text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-border border-b">
          <tr>
            <td className="w-28" />
            {columnGroups.map((column) => (
              <th key={column} scope="col" className={cn(TH, "text-foreground")}>
                {groupLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rowGroups.map((rowGroup) => (
            <tr key={rowGroup}>
              <th scope="row" className={cn(TD, "text-foreground text-left font-medium")}>
                {groupLabel(rowGroup)}
              </th>
              {columnGroups.map((column) => {
                const row = find(rowGroup, column);
                return (
                  <td key={column} className={cn(TD, "align-top")}>
                    {row ? (
                      <div className="space-y-1.5">
                        <p>
                          <span className="text-foreground font-mono text-base font-semibold tabular-nums">
                            {formatRatio(row.impact_ratio)}
                          </span>
                          <span className="text-muted-foreground ml-1.5 text-xs">ratio</span>
                        </p>
                        <p className="text-muted-foreground text-xs tabular-nums">
                          {formatRate(row.selection_rate)} shortlisted ·{" "}
                          {formatPlaces(row.shortlisted)} places
                        </p>
                        <StandingBadge value={standing(row)} threshold={threshold} />
                      </div>
                    ) : (
                      <span className="text-muted-foreground">No data</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
