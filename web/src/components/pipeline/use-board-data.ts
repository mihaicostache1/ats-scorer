"use client";

import * as React from "react";
import { getJobShortlist, getRankedCandidates } from "@/api";
import { ApiRequestError, unwrap } from "@/components/candidates/use-resource";
import type {
  RankedCandidatesResponse,
  RankedGroup,
} from "@/components/ranking/use-ranked-candidates";
import type { PipelineStage } from "@/components/stages/stage-meta";
import { NETWORK_ERROR_MESSAGE } from "@/lib/api-error";
import { SHORTLIST_STAGE_TYPES, type BoardCard } from "./board-model";

/** Cards a column asks for at a time, from each of the API's three groups. */
export const COLUMN_PAGE_SIZE = 10;
/** The shortlist is small by design; this many pages (of 100) is the most a viewer's board reads. */
const SHORTLIST_PAGE_SIZE = 100;
const SHORTLIST_MAX_PAGES = 5;

const GROUPS: readonly RankedGroup[] = ["ranked", "needs_manual_review", "unranked"];

export type ColumnView =
  | { phase: "loading" }
  | { phase: "error"; error: string }
  | {
      phase: "ready";
      /** Scored candidates by score, then those whose CV needs a check, then those not scored yet. */
      cards: BoardCard[];
      /** The column's exact size on the server. */
      total: number;
      hasMore: boolean;
      /** Reloading after a move; the cards stay on screen meanwhile. */
      refreshing: boolean;
      loadingMore: boolean;
      moreFailed: boolean;
    };

type Groups = Record<RankedGroup, BoardCard[]>;

interface Loaded {
  rounds: number;
  groups: Groups;
  total: number;
  hasMore: boolean;
}

type Column =
  | { phase: "loading" }
  | { phase: "error"; error: string }
  | {
      phase: "ready";
      loaded: Loaded;
      refreshing: boolean;
      loadingMore: boolean;
      moreFailed: boolean;
    };

const describe = (err: unknown) =>
  err instanceof ApiRequestError ? err.message : NETWORK_ERROR_MESSAGE;

function dedupe(cards: BoardCard[]): BoardCard[] {
  const seen = new Set<string>();
  return cards.filter((card) => !seen.has(card.application_id) && seen.add(card.application_id));
}

/** Scored candidates first, then those whose CV needs a check, then those not scored yet. */
const flatten = (groups: Groups): BoardCard[] => dedupe(GROUPS.flatMap((group) => groups[group]));

/** A round is page n of every group. Later rounds follow earlier ones within each group. */
function merge(responses: RankedCandidatesResponse[]): Loaded {
  const last = responses[responses.length - 1];
  const groups = Object.fromEntries(
    GROUPS.map((group) => [group, responses.flatMap((response) => response[group].items)])
  ) as Groups;
  return {
    rounds: responses.length,
    groups,
    total: GROUPS.reduce((sum, group) => sum + last[group].pagination.total_items, 0),
    hasMore: GROUPS.some((group) => last[group].pagination.total_pages > responses.length),
  };
}

function extend(loaded: Loaded, next: RankedCandidatesResponse): Loaded {
  const rounds = loaded.rounds + 1;
  const groups = Object.fromEntries(
    GROUPS.map((group) => [group, [...loaded.groups[group], ...next[group].items]])
  ) as Groups;
  return {
    rounds,
    groups,
    total: GROUPS.reduce((sum, group) => sum + next[group].pagination.total_items, 0),
    hasMore: GROUPS.some((group) => next[group].pagination.total_pages > rounds),
  };
}

const view = (column: Column): ColumnView =>
  column.phase === "ready"
    ? {
        phase: "ready",
        cards: flatten(column.loaded.groups),
        total: column.loaded.total,
        hasMore: column.loaded.hasMore,
        refreshing: column.refreshing,
        loadingMore: column.loadingMore,
        moreFailed: column.moreFailed,
      }
    : column;

/**
 * The board's cards, one column at a time.
 *
 * Admins and recruiters read each stage on its own from the ranked endpoint (B-19), so a slow stage
 * doesn't hold up the others and "Show more" asks only for that stage's next page. Viewers read
 * the shortlist (US-13) in one go and see only its stages. `refetch` reloads columns after a move
 * and keeps their cards on screen until the new ones arrive.
 */
export function useBoardData({
  jobId,
  stages,
  mode,
}: {
  jobId: string;
  stages: readonly PipelineStage[];
  mode: "full" | "shortlist";
}) {
  const [columns, setColumns] = React.useState<Record<string, Column>>({});
  const [failure, setFailure] = React.useState<string | null>(null);
  const [partial, setPartial] = React.useState(false);
  const columnsRef = React.useRef(columns);
  columnsRef.current = columns;
  const sequence = React.useRef<Record<string, number>>({});
  const stageKey = stages.map((stage) => stage.id).join(",");

  const set = React.useCallback(
    (stageId: string, next: Column | ((previous: Column | undefined) => Column)) =>
      setColumns((previous) => ({
        ...previous,
        [stageId]: typeof next === "function" ? next(previous[stageId]) : next,
      })),
    []
  );

  const fetchRound = React.useCallback(
    async (stageId: string, round: number) =>
      unwrap(
        await getRankedCandidates(jobId, {
          stage_id: stageId,
          per_page: COLUMN_PAGE_SIZE,
          page: round,
        })
      ),
    [jobId]
  );

  /** Reads pages 1…`rounds` of one stage. With `keep`, cards already shown stay until it's done. */
  const load = React.useCallback(
    async (stageId: string, rounds: number, keep: boolean) => {
      const id = (sequence.current[stageId] = (sequence.current[stageId] ?? 0) + 1);
      set(stageId, (previous) =>
        keep && previous?.phase === "ready"
          ? { ...previous, refreshing: true }
          : { phase: "loading" }
      );
      try {
        const responses = await Promise.all(
          Array.from({ length: rounds }, (_, index) => fetchRound(stageId, index + 1))
        );
        if (id !== sequence.current[stageId]) return;
        set(stageId, {
          phase: "ready",
          loaded: merge(responses),
          refreshing: false,
          loadingMore: false,
          moreFailed: false,
        });
      } catch (err) {
        if (id !== sequence.current[stageId]) return;
        set(stageId, (previous) =>
          previous?.phase === "ready"
            ? { ...previous, refreshing: false }
            : { phase: "error", error: describe(err) }
        );
      }
    },
    [fetchRound, set]
  );

  const loadShortlist = React.useCallback(
    async (keep: boolean) => {
      const id = (sequence.current["*"] = (sequence.current["*"] ?? 0) + 1);
      setFailure(null);
      if (!keep) setColumns({});
      try {
        const pages: RankedCandidatesResponse[] = [];
        for (let page = 1; page <= SHORTLIST_MAX_PAGES; page++) {
          const response = unwrap(
            await getJobShortlist(jobId, { page, per_page: SHORTLIST_PAGE_SIZE })
          );
          pages.push(response);
          if (!GROUPS.some((group) => response[group].pagination.total_pages > page)) break;
        }
        if (id !== sequence.current["*"]) return;
        const last = pages[pages.length - 1];
        setPartial(GROUPS.some((group) => last[group].pagination.total_pages > pages.length));
        const next: Record<string, Column> = {};
        for (const stage of stages) {
          const groups = Object.fromEntries(
            GROUPS.map((group) => [
              group,
              pages
                .flatMap((page) => page[group].items)
                .filter((card) => card.stage_id === stage.id),
            ])
          ) as Groups;
          const total = GROUPS.reduce((sum, group) => sum + groups[group].length, 0);
          next[stage.id] = {
            phase: "ready",
            loaded: { rounds: 1, groups, total, hasMore: false },
            refreshing: false,
            loadingMore: false,
            moreFailed: false,
          };
        }
        setColumns(next);
      } catch (err) {
        if (id === sequence.current["*"]) setFailure(describe(err));
      }
    },
    [jobId, stages]
  );

  // Every stage loads on its own, as soon as the stages are known.
  React.useEffect(() => {
    if (!stageKey) return;
    if (mode === "shortlist") {
      void loadShortlist(false);
      return;
    }
    for (const stageId of stageKey.split(",")) void load(stageId, 1, false);
    // `load` and `loadShortlist` change only with the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, stageKey, mode]);

  const refetch = React.useCallback(
    (stageIds: readonly string[]) => {
      if (mode === "shortlist") {
        void loadShortlist(true);
        return;
      }
      for (const stageId of new Set(stageIds)) {
        const current = columnsRef.current[stageId];
        void load(stageId, current?.phase === "ready" ? current.loaded.rounds : 1, true);
      }
    },
    [load, loadShortlist, mode]
  );

  const retry = React.useCallback(
    (stageId: string) => {
      if (mode === "shortlist") void loadShortlist(false);
      else void load(stageId, 1, false);
    },
    [load, loadShortlist, mode]
  );

  const loadMore = React.useCallback(
    async (stageId: string) => {
      const current = columnsRef.current[stageId];
      if (current?.phase !== "ready" || !current.loaded.hasMore) return;
      if (current.loadingMore || current.refreshing) return;
      const id = (sequence.current[stageId] = (sequence.current[stageId] ?? 0) + 1);
      set(stageId, { ...current, loadingMore: true, moreFailed: false });
      try {
        const next = await fetchRound(stageId, current.loaded.rounds + 1);
        if (id !== sequence.current[stageId]) return;
        set(stageId, {
          phase: "ready",
          loaded: extend(current.loaded, next),
          refreshing: false,
          loadingMore: false,
          moreFailed: false,
        });
      } catch {
        if (id !== sequence.current[stageId]) return;
        set(stageId, { ...current, loadingMore: false, moreFailed: true });
      }
    },
    [fetchRound, set]
  );

  const views: Record<string, ColumnView> = {};
  for (const stage of stages) {
    const column = columns[stage.id];
    views[stage.id] = column ? view(column) : { phase: "loading" };
  }
  return { columns: views, failure, partial, refetch, retry, loadMore };
}

/** The stages a viewer's board shows, in pipeline order. */
export function visibleStages(stages: readonly PipelineStage[], mode: "full" | "shortlist") {
  return mode === "full"
    ? [...stages]
    : stages.filter((stage) => SHORTLIST_STAGE_TYPES.includes(stage.stage_type));
}
