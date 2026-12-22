"use client";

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
import type { ChartDatum, Series } from "./chart-types";

/**
 * The Recharts drawing of a comparison chart (F-23), and nothing else. It is the only module that
 * imports Recharts (about 125 KB gzipped, with d3), so `fairness-charts.tsx` loads it on demand:
 * the fairness page's own code, its tables and its chart frames are ready without waiting for it.
 */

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

export interface ComparisonChartCanvasProps {
  title: string;
  /** Unique within the page, for the hatch pattern's `id`. */
  hatch: string;
  data: ChartDatum[];
  series: Series[];
  domainMax: number;
  formatTick: (value: number) => string;
  thresholds?: { value: number; label: string }[];
}

export default function ComparisonChartCanvas({
  title,
  hatch,
  data,
  series,
  domainMax,
  formatTick,
  thresholds,
}: ComparisonChartCanvasProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 520, height: 256 }}>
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
  );
}
