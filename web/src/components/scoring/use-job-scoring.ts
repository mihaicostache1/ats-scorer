"use client";

import * as React from "react";
import { getJob } from "@/api";
import type { components } from "@/api/generated/schema";

type JobResponse = components["schemas"]["JobResponse"];
export type ScoringStatus = JobResponse["scoring_status"];

export const SCORING_POLL_MS = 4000;
export const SCORING_POLL_MAX_FAILURES = 5;

/**
 * F-18: follows a job's background rescoring (B-22). While `scoring_status` is `rescoring` it asks
 * `GET /jobs/{id}` every few seconds; it stops by itself once the status settles (`ready`, `failed`
 * or `idle`), when the component unmounts (leaving the page), or after repeated failures. It waits
 * while the tab is hidden and checks again as soon as it is visible.
 *
 * `job` is the copy the page already has; `onSettled` runs once when a rescore finishes, so the
 * page can reload the scores.
 */
export function useJobScoring(
  job: JobResponse | null,
  { onSettled }: { onSettled?: (job: JobResponse) => void } = {}
) {
  // A polled copy only counts for the `job` it was polled from; a newer `job` from the page wins.
  const [polled, setPolled] = React.useState<{ base: JobResponse; data: JobResponse } | null>(null);
  const [lost, setLost] = React.useState(false);
  const current = polled && polled.base === job ? polled.data : job;

  const latest = React.useRef({ onSettled, job });
  React.useEffect(() => {
    latest.current = { onSettled, job };
  });

  const jobId = job?.id;
  const active = current?.scoring_status === "rescoring" && !lost;

  React.useEffect(() => {
    if (!active || !jobId) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(run, SCORING_POLL_MS);
    };

    const run = async () => {
      // A hidden tab doesn't ask; `visibilitychange` checks again when it is shown.
      if (document.hidden) return;
      let data: JobResponse | undefined;
      try {
        data = (await getJob(jobId)).data;
      } catch {
        data = undefined;
      }
      if (cancelled) return;
      if (!data) {
        failures++;
        if (failures >= SCORING_POLL_MAX_FAILURES) setLost(true);
        else schedule();
        return;
      }
      failures = 0;
      const base = latest.current.job;
      if (base) setPolled({ base, data });
      if (data.scoring_status === "rescoring") schedule();
      else latest.current.onSettled?.(data);
    };

    const onVisibility = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void run();
      }
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, jobId]);

  /** Tries again after polling gave up. */
  const retry = React.useCallback(() => setLost(false), []);

  return {
    status: current?.scoring_status ?? null,
    computedAt: current?.scores_computed_at ?? null,
    /** Polling stopped after repeated failures; the status may be out of date. */
    lost,
    retry,
  };
}
