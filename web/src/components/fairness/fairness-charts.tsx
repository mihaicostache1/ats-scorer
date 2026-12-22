"use client";

import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ChartDatum, ChartTableRow, Series } from "./chart-types";

export type { ChartDatum, ChartTableRow, Series } from "./chart-types";

/**
 * F-23 charts (Recharts), loaded on demand (F-30). Two series at most: a solid one and a hatched
 * one, so they are told apart without colour; every bar is labelled with its value; and each chart
 * is followed by a table with the same numbers.
 *
 * What is on screen at once: the title, the one-line summary, the legend and the data table. They
 * need no library. Only the drawing waits for Recharts, in a slot that is already its final size
 * (`CHART_HEIGHT`), so nothing moves when it arrives. The code is requested when the first chart
 * renders, which is after the page's own content has: preloading it earlier (on mount) made it
 * compete with that content for bandwidth and the main thread, and lowered the page's score.
 */

/** The drawing's height, reserved before it loads. Matches the chart's `h-64`. */
const CHART_HEIGHT = "h-64";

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

const lazyCanvas = () => React.lazy(() => import("./comparison-chart-canvas"));
/**
 * One shared component, so a chart that remounts (a tab switch) finds the module already loaded and
 * doesn't suspend again. A failed import is remembered by `React.lazy`, so a retry swaps in a new one.
 */
let Canvas = lazyCanvas();

/**
 * What stands in for the drawing while its code loads: the chart's own box, in frosted glass, with
 * bars of different heights in the shimmer. One labelled `status` for a screen reader; the bars are
 * decoration. Under reduced motion the shimmer stops (globals.css), and the slot never changes
 * size, so the chart replaces it without moving anything.
 */
function ChartSkeleton({ title }: { title: string }) {
  return (
    <div
      role="status"
      aria-label={`Loading chart: ${title}`}
      className={cn(
        CHART_HEIGHT,
        "flex w-full items-end gap-[4%] rounded-xl border border-(--glass-border) bg-[color-mix(in_srgb,var(--electric)_4%,transparent)] px-[6%] pt-10 pb-8"
      )}
    >
      {[46, 72, 38, 88, 60, 52].map((height, i) => (
        <Skeleton key={i} className="flex-1 rounded-b-none" style={{ height: `${height}%` }} />
      ))}
    </div>
  );
}

/** If the drawing code can't be fetched, say so in the same box; the table below has the numbers. */
class ChartBoundary extends React.Component<
  { title: string; onRetry: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className={cn(
          CHART_HEIGHT,
          "text-muted-foreground flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-(--glass-border) px-4 text-center text-[13px]"
        )}
      >
        <p>Couldn&apos;t load the chart. The table below has the same numbers.</p>
        <button
          type="button"
          onClick={() => {
            this.setState({ failed: false });
            this.props.onRetry();
          }}
          className="text-link focus-visible:ring-ring min-h-11 rounded-sm px-2 font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
        >
          Try again
        </button>
      </div>
    );
  }
}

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
  const [, setAttempt] = React.useState(0);
  const retry = React.useCallback(() => {
    Canvas = lazyCanvas();
    setAttempt((n) => n + 1);
  }, []);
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
      <div className={cn(CHART_HEIGHT, "w-full")}>
        <ChartBoundary title={title} onRetry={retry}>
          <React.Suspense fallback={<ChartSkeleton title={title} />}>
            <Canvas
              title={title}
              hatch={hatch}
              data={data}
              series={series}
              domainMax={domainMax}
              formatTick={formatTick}
              thresholds={thresholds}
            />
          </React.Suspense>
        </ChartBoundary>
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
