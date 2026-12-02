"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { PipelineStage } from "./stage-meta";

const plural = (n: number) => `${n} ${n === 1 ? "candidate" : "candidates"}`;

/**
 * F-16: filter a job's candidates by stage (US-10, "stage tabs show counts"). Counts come live from
 * the API and follow optimistic moves. Each tab is a toggle button; the pressed one is the filter.
 */
export function StageTabs({
  stages,
  counts,
  failed = false,
  selected,
  onSelect,
}: {
  stages: readonly PipelineStage[];
  /** Applications per stage id, or null while loading. */
  counts: Record<string, number> | null;
  failed?: boolean;
  /** The selected stage id, or undefined for all stages. */
  selected: string | undefined;
  onSelect: (stageId: string | undefined) => void;
}) {
  const total = counts ? Object.values(counts).reduce((sum, n) => sum + n, 0) : null;
  const tabs = [
    { id: undefined, name: "All stages", count: total },
    ...stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      count: counts?.[stage.id] ?? null,
    })),
  ];

  return (
    <nav aria-label="Filter by stage">
      <ul className="flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const active = tab.id === selected;
          return (
            <li key={tab.id ?? "all"}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(tab.id)}
                className={cn(
                  "focus-visible:ring-ring inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  active
                    ? "border-electric bg-electric-soft text-foreground"
                    : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground"
                )}
              >
                {tab.name}
                <span
                  aria-hidden="true"
                  className={cn(
                    "min-w-5 rounded-full px-1.5 font-mono text-[11.5px] tabular-nums",
                    active ? "bg-electric/15" : "bg-secondary"
                  )}
                >
                  {tab.count ?? (failed ? "–" : "…")}
                </span>
                {tab.count !== null && <span className="sr-only">, {plural(tab.count)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {failed && (
        <p className="text-muted-foreground mt-1.5 text-xs">
          Stage counts couldn&apos;t be loaded. The filters still work.
        </p>
      )}
    </nav>
  );
}
