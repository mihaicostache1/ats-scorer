"use client";

import * as React from "react";
import { getRankedCandidates } from "@/api";
import type { components } from "@/api/generated/schema";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";
import { EMPTY_FILTERS, toApiQuery, type RankedFilters } from "./ranked-filters";

export type RankedCandidatesResponse = components["schemas"]["RankedCandidatesResponse"];
export type RankedCandidate = components["schemas"]["RankedCandidate"];
export type RankedGroup = "ranked" | "needs_manual_review" | "unranked";

export const RANKED_PAGE_SIZE = 20;

export interface RankedQuery {
  jobId: string;
  rankedPage: number;
  reviewPage: number;
  unrankedPage: number;
  /** Stage filter (F-16) plus score, skill, experience filters and sort (F-17). */
  filters?: RankedFilters;
}

export type RankedState =
  | { phase: "loading" }
  // `data` is kept while a newer page loads so the tables don't jump.
  | { phase: "success"; data: RankedCandidatesResponse; refreshing: boolean }
  | { phase: "error"; error: string; status: number | null };

/** Fetches a job's ranked list (B-19) whenever a group's page changes; ignores late responses. */
export function useRankedCandidates({
  jobId,
  rankedPage,
  reviewPage,
  unrankedPage,
  filters = EMPTY_FILTERS,
}: RankedQuery) {
  // A stable key, so a new object with the same filters doesn't refetch.
  const query = JSON.stringify(toApiQuery(filters));
  const [state, setState] = React.useState<RankedState>({ phase: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  const latest = React.useRef(0);

  React.useEffect(() => {
    const requestId = ++latest.current;
    const run = async () => {
      let next: RankedState;
      try {
        const { data, error, response } = await getRankedCandidates(jobId, {
          ranked_page: rankedPage,
          review_page: reviewPage,
          unranked_page: unrankedPage,
          per_page: RANKED_PAGE_SIZE,
          ...(JSON.parse(query) as ReturnType<typeof toApiQuery>),
        });
        next = data
          ? { phase: "success", data, refreshing: false }
          : {
              phase: "error",
              error: parseApiFailure(error, response.status).message,
              status: response.status,
            };
      } catch {
        next = { phase: "error", error: NETWORK_ERROR_MESSAGE, status: null };
      }
      if (requestId === latest.current) setState(next);
    };

    queueMicrotask(() => {
      if (requestId !== latest.current) return;
      setState((prev) =>
        prev.phase === "success" ? { ...prev, refreshing: true } : { phase: "loading" }
      );
    });
    void run();
  }, [jobId, rankedPage, reviewPage, unrankedPage, query, attempt]);

  const refetch = React.useCallback(() => setAttempt((n) => n + 1), []);

  return { state, refetch };
}
