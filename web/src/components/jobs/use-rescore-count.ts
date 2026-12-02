"use client";

import * as React from "react";
import { getRankedCandidates } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";

/** CV states the scorer skips until processing finishes (B-22 `PROCESSING_CV_STATUSES`). */
const PROCESSING = new Set(["queued", "extracting", "extracted"]);
const PAGE_SIZE = 100;

/**
 * How many of a job's candidates a rescore will touch (F-18). B-22 rescores every application on
 * the job except those whose latest CV is still being processed. Ranked and "needs manual review"
 * candidates never have a CV in processing, so only the "not scored yet" group is checked row by
 * row.
 */
export async function loadRescoreCount(jobId: string): Promise<number> {
  let count = 0;
  for (let page = 1; ; page++) {
    const data = unwrap(
      await getRankedCandidates(jobId, { per_page: PAGE_SIZE, unranked_page: page })
    );
    if (page === 1) {
      count += data.ranked.pagination.total_items + data.needs_manual_review.pagination.total_items;
    }
    count += data.unranked.items.filter((row) => !PROCESSING.has(row.cv_status ?? "")).length;
    if (!data.unranked.pagination.has_next) return count;
  }
}

/** The number of candidates a rescore of this job would touch; null while loading or if unknown. */
export function useRescoreCount(jobId: string | undefined) {
  const load = React.useCallback(async () => (jobId ? loadRescoreCount(jobId) : null), [jobId]);
  const { state } = useResource(load);
  return state.phase === "success" ? state.data : null;
}
