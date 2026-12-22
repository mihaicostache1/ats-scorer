"use client";

import * as React from "react";
import { useDroppable } from "@dnd-kit/core";
import { Loader2, Lock } from "lucide-react";

import { isFinalStage, type PipelineStage } from "@/components/stages/stage-meta";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ColumnDropData } from "./announcements";
import type { ColumnView } from "./use-board-data";

/** A column's height while its cards load, so the board doesn't jump when they arrive. */
export const COLUMN_MIN_HEIGHT = "min-h-[22rem]";

/**
 * One stage. A frosted glass panel that is also a drop zone: it takes a ring and a faint Cobalt
 * tint while a card is over it (no movement, so reduced motion has nothing to remove).
 */
export function BoardColumn({
  stage,
  view,
  count,
  canDrop,
  empty,
  onRetry,
  onLoadMore,
  children,
}: {
  stage: PipelineStage;
  view: ColumnView;
  /** The column's size with moves in flight applied; null until the server has said. */
  count: number | null;
  /** Whether this person can drop cards here at all (viewers can't). */
  canDrop: boolean;
  /** Nothing to show in this column once moves in flight are applied. */
  empty: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  /** The cards, already arranged. */
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    data: { stage } satisfies ColumnDropData,
    disabled: !canDrop,
  });
  const headingId = React.useId();
  const final = isFinalStage(stage.stage_type);
  const ready = view.phase === "ready" ? view : null;

  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-labelledby={headingId}
      data-stage-id={stage.id}
      data-over={isOver || undefined}
      className={cn(
        "surface relative flex w-(--card-width) shrink-0 snap-start flex-col rounded-xl transition-shadow duration-(--motion-fast)",
        COLUMN_MIN_HEIGHT,
        isOver && "ring-electric/60 ring-2"
      )}
    >
      {/* The tint sits under the content so text keeps its contrast. */}
      <div
        aria-hidden
        className={cn(
          "bg-electric-soft pointer-events-none absolute inset-0 rounded-xl opacity-0 transition-opacity duration-(--motion-fast)",
          isOver && "opacity-70"
        )}
      />
      <div className="border-border relative flex items-center justify-between gap-2 border-b px-3.5 py-3">
        <h2
          id={headingId}
          className="text-foreground flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold"
        >
          <span className="truncate">{stage.name}</span>
          {final && (
            <>
              <Lock className="text-muted-foreground size-3 shrink-0" aria-hidden />
              <span className="sr-only">, a final stage</span>
            </>
          )}
        </h2>
        <p className="text-muted-foreground font-mono text-xs tabular-nums">
          {count === null ? "–" : count}
          <span className="sr-only"> {count === 1 ? "candidate" : "candidates"}</span>
        </p>
      </div>

      <div className="relative flex-1 p-2.5">
        {view.phase === "loading" && (
          <div role="status" aria-label={`Loading ${stage.name}`} className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-[6.5rem] w-full rounded-lg" />
            ))}
          </div>
        )}

        {view.phase === "error" && (
          <div
            role="alert"
            className="border-destructive/25 bg-destructive-soft/50 space-y-2 rounded-lg border p-3 text-[13px]"
          >
            <p>
              Couldn&apos;t load {stage.name}. {view.error}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}

        {ready && empty && (
          <p className="text-muted-foreground px-1 py-6 text-center text-[13px]">
            {canDrop ? "Nobody here yet. Drop a candidate on this stage." : "Nobody here yet."}
          </p>
        )}

        {ready && (
          <>
            {!empty && (
              <ul
                aria-label={`${stage.name} candidates`}
                aria-busy={ready.refreshing || undefined}
                className="space-y-2.5"
              >
                {children}
              </ul>
            )}
            {ready.hasMore && (
              <div className="pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full max-sm:h-11"
                  onClick={onLoadMore}
                  disabled={ready.loadingMore}
                >
                  {ready.loadingMore && <Loader2 className="animate-spin" aria-hidden />}
                  {ready.loadingMore ? "Loading" : "Show more"}
                  <span className="sr-only"> in {stage.name}</span>
                </Button>
                {ready.moreFailed && (
                  <p role="alert" className="text-destructive mt-2 text-[13px]">
                    Couldn&apos;t load more. Try again.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
