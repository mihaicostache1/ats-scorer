"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type LabelProps,
} from "recharts";
import { cn } from "@/lib/utils";

/**
 * F-23 charts (Recharts). Two series at most: a solid one and a hatched one, so they are told apart
 * without colour; every bar is labelled with its value; and each chart is followed by a table with
 * the same numbers.
 */

export interface Series {
  key: "a" | "b";
  name: string;
}

export interface ChartDatum {
  label: string;
  a: number | null;
  b: number | null;
  /** Text drawn above the bar, e.g. "2.2% ▼". */
  aText: string;
  bText: string;
}

export interface ChartTableRow {
  label: string;
  cells: string[];
}

function Swatch({ hatched }: { hatched: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-3 rounded-[3px]",
        hatched
          ? "bg-[repeating-linear-gradient(135deg,var(--fair-off)_0_2px,transparent_2px_4px)] ring-1 ring-(--fair-off)"
          : "bg-(--fair-on)"
      )}
    />
  );
}

/**
 * The value above a bar, on one line, with the "below the line" marker stacked above it. Recharts'
 * own label wraps to the bar's width, which pushed the marker down onto the reference line.
 */
function BarLabel({ x, y, width, value }: LabelProps) {
  if (value === undefined || value === null || value === "") return null;
  const [text, marker] = String(value).split(" ▼");
  const center = Number(x) + Number(width) / 2;
  return (
    <text
      textAnchor="middle"
      fill="var(--foreground)"
      fontSize={11}
      // A halo in the surface colour keeps the value readable where it crosses the dashed line.
      stroke="var(--popover)"
      strokeWidth={4}
      strokeLinejoin="round"
      paintOrder="stroke"
    >
      {marker !== undefined && (
        <tspan x={center} y={Number(y) - 18}>
          ▼
        </tspan>
      )}
      <tspan x={center} y={Number(y) - 5}>
        {text}
      </tspan>
    </text>
  );
}

const axis = { fill: "var(--muted-foreground)", fontSize: 12 };

/** Evenly spaced ticks from zero: quarters of the domain. */
const ticks = (max: number) => [0, 1, 2, 3, 4].map((i) => Math.round((max * i * 100) / 4) / 100);

export function ComparisonChart({
  title,
  summary,
  data,
  series,
  domainMax,
  formatTick,
  thresholds,
  tableHeaders,
  tableRows,
}: {
  title: string;
  /** One sentence saying what the chart shows, for people who don't see it. */
  summary: string;
  data: ChartDatum[];
  series: Series[];
  domainMax: number;
  formatTick: (value: number) => string;
  /**
   * Dashed reference lines, one per report shown. Two reports can use different yardsticks, so
   * each is drawn at its own value and named.
   */
  thresholds?: { value: number; label: string }[];
  tableHeaders: string[];
  tableRows: ChartTableRow[];
}) {
  const id = React.useId();
  const hatch = `${id}-hatch`.replace(/:/g, "");
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2">
        <span className="text-foreground block text-sm font-semibold">{title}</span>
        <span className="text-muted-foreground block text-[12.5px]">{summary}</span>
      </figcaption>
      {series.length > 1 && (
        <ul aria-label="Legend" className="mb-1 flex flex-wrap gap-x-4 gap-y-1">
          {series.map((s) => (
            <li key={s.key} className="text-foreground flex items-center gap-1.5 text-[12.5px]">
              <Swatch hatched={s.key === "b"} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div className="h-64 w-full">
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ width: 520, height: 256 }}
        >
          <BarChart
            data={data}
            margin={{ top: 32, right: 8, bottom: 0, left: 0 }}
            barGap={2}
            barCategoryGap="24%"
            title={title}
          >
            <defs>
              <pattern
                id={hatch}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="6" height="6" fill="var(--fair-off)" fillOpacity="0.22" />
                <rect width="3" height="6" fill="var(--fair-off)" />
              </pattern>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tick={axis} tickLine={false} stroke="var(--border-strong)" />
            <YAxis
              width={44}
              domain={[0, domainMax]}
              ticks={ticks(domainMax)}
              tick={axis}
              tickLine={false}
              axisLine={false}
              tickFormatter={formatTick}
            />
            <Tooltip
              cursor={{ fill: "var(--secondary)", opacity: 0.6 }}
              formatter={(value) => formatTick(Number(value))}
              contentStyle={{
                background: "var(--popover)",
                border: "1px solid var(--border-strong)",
                borderRadius: 8,
                color: "var(--foreground)",
                fontSize: 12.5,
              }}
              labelStyle={{ color: "var(--foreground)", fontWeight: 600 }}
              itemStyle={{ color: "var(--foreground)" }}
            />
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                fill={s.key === "a" ? "var(--fair-on)" : `url(#${hatch})`}
                stroke={s.key === "b" ? "var(--fair-off)" : undefined}
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
              >
                <LabelList dataKey={`${s.key}Text`} content={BarLabel} />
              </Bar>
            ))}
            {thresholds?.map((threshold, index) => (
              <ReferenceLine
                key={`${threshold.label}-${threshold.value}`}
                y={threshold.value}
                stroke="var(--foreground)"
                strokeDasharray="6 4"
                label={{
                  value: threshold.label,
                  position: index === 0 ? "insideBottomRight" : "insideTopRight",
                  fill: "var(--foreground)",
                  fontSize: 11,
                }}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2">
        <summary className="text-link focus-visible:ring-ring w-fit cursor-pointer rounded-sm text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none">
          Show the data table
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <caption className="sr-only">{title}: data</caption>
            <thead className="border-border text-muted-foreground border-b">
              <tr>
                {tableHeaders.map((header) => (
                  <th key={header} scope="col" className="py-1.5 pr-3 text-left font-medium">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {tableRows.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className="text-foreground py-1.5 pr-3 text-left font-medium">
                    {row.label}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td key={i} className="text-foreground py-1.5 pr-3 tabular-nums">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
