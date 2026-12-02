"use client";

import * as React from "react";
import { listApplications } from "@/api";
import { unwrap } from "@/components/candidates/use-resource";
import type { PipelineStage } from "./stage-meta";

type Counts = Record<string, number>;

type CountsState = { phase: "loading" } | { phase: "success"; counts: Counts } | { phase: "error" };

/**
 * Applications per stage for one job, exact from the API (`total_items` of a one-item page per
 * stage). `adjust` moves a count optimistically; the next `refetch` replaces it with the server's.
 */
export function useStageCounts(jobId: string, stages: readonly PipelineStage[]) {
  const [state, setState] = React.useState<CountsState>({ phase: "loading" });
  const [adjustments, setAdjustments] = React.useState<Counts>({});
  const [attempt, setAttempt] = React.useState(0);
  const latest = React.useRef(0);
  const stageKey = stages.map((stage) => stage.id).join(",");

  React.useEffect(() => {
    if (!stageKey) return;
    const requestId = ++latest.current;
    const run = async () => {
      let next: CountsState;
      try {
        const totals = await Promise.all(
          stageKey.split(",").map(async (stageId) => {
            const page = unwrap(
              await listApplications({ job_id: jobId, stage_id: stageId, per_page: 1 })
            );
            return [stageId, page.pagination.total_items] as const;
          })
        );
        next = { phase: "success", counts: Object.fromEntries(totals) };
      } catch {
        next = { phase: "error" };
      }
      if (requestId !== latest.current) return;
      setState(next);
      // Fresh numbers from the server already include every confirmed move.
      if (next.phase === "success") setAdjustments({});
    };
    void run();
  }, [jobId, stageKey, attempt]);

  const adjust = React.useCallback((from: string, to: string) => {
    setAdjustments((prev) => ({
      ...prev,
      [from]: (prev[from] ?? 0) - 1,
      [to]: (prev[to] ?? 0) + 1,
    }));
  }, []);

  const refetch = React.useCallback(() => setAttempt((n) => n + 1), []);

  const counts: Counts | null =
    state.phase === "success"
      ? Object.fromEntries(
          Object.entries(state.counts).map(([id, n]) => [
            id,
            Math.max(0, n + (adjustments[id] ?? 0)),
          ])
        )
      : null;

  return { counts, failed: state.phase === "error", adjust, refetch };
}
