"use client";

import * as React from "react";
import { getRankedCandidates } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";

/** CV states the scorer skips until processing finishes (B-22 `PROCESSING_CV_STATUSES`). */
const PROCESSING = new Set(["queued", "extracting", "extracted"]);
const PAGE_SIZE = 100;
/**
 * How many pages of "not scored yet" candidates are read row by row. Every ranked-candidates
 * request makes the API load and check the job's whole list (docs/performance.md), so walking
 * 10,000 unscored candidates at 100 a page would be 100 such requests, one after another, to put a
 * number in a notice. Past this many pages the count is an upper bound, and says so.
 */
export const MAX_UNRANKED_PAGES = 3;

export interface RescoreCount {
  count: number;
  /** True when some "not scored yet" candidates were counted without checking their CV state. */
  approximate: boolean;
}

/**
 * How many of a job's candidates a rescore will touch (F-18). B-22 rescores every application on
 * the job except those whose latest CV is still being processed. Ranked and "needs manual review"
 * candidates never have a CV in processing, so only the "not scored yet" group is checked row by
 * row, for its first `MAX_UNRANKED_PAGES` pages; any beyond that are counted as they are.
 */
export async function loadRescoreCount(jobId: string): Promise<RescoreCount> {
  let count = 0;
  for (let page = 1; ; page++) {
    const data = unwrap(
      await getRankedCandidates(jobId, { per_page: PAGE_SIZE, unranked_page: page })
    );
    if (page === 1) {
      count += data.ranked.pagination.total_items + data.needs_manual_review.pagination.total_items;
    }
    count += data.unranked.items.filter((row) => !PROCESSING.has(row.cv_status ?? "")).length;
    if (!data.unranked.pagination.has_next) return { count, approximate: false };
    if (page >= MAX_UNRANKED_PAGES) {
      const unchecked = data.unranked.pagination.total_items - page * PAGE_SIZE;
      return { count: count + Math.max(0, unchecked), approximate: true };
    }
  }
}

/**
 * The number of candidates a rescore of this job would touch (F-18), counted only once `request()`
 * has been called, which the notice does when a change would rescore. Opening the edit page, or
 * changing a department, costs no request at all. `count` is null until it is known.
 */
export function useRescoreCount(jobId: string | undefined) {
  const [requested, setRequested] = React.useState(false);
  const load = React.useCallback(
    async () => (requested && jobId ? loadRescoreCount(jobId) : null),
    [jobId, requested]
  );
  const { state } = useResource(load);
  const request = React.useCallback(() => setRequested(true), []);
  return { count: state.phase === "success" ? state.data : null, request };
}
