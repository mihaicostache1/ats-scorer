"use client";

import * as React from "react";
import { getJobStages, listAuditEvents, listJobs, listUsers } from "@/api";
import type { components } from "@/api/generated/schema";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";
import { EMPTY_LOOKUPS, jobIdOf, type AuditEvent, type AuditLookups } from "./audit-describe";
import { toFilterQuery, type AuditFilters } from "./audit-filters";

type Page = components["schemas"]["PaginatedAuditEvents"];

export type AuditState =
  | { phase: "loading" }
  // `data` stays while a newer page loads, so the table doesn't jump.
  | { phase: "success"; data: Page; refreshing: boolean }
  | { phase: "error"; error: string; status: number | null };

/** One page of the audit log (B-26). `filters` null means "don't ask" (e.g. a reversed range). */
export function useAuditEvents(filters: AuditFilters | null) {
  const query = filters
    ? JSON.stringify({ ...toFilterQuery(filters), page: filters.page, size: filters.size })
    : null;
  const [state, setState] = React.useState<AuditState>({ phase: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  const latest = React.useRef(0);

  React.useEffect(() => {
    const requestId = ++latest.current;
    if (query === null) return;
    const run = async () => {
      let next: AuditState;
      try {
        const { data, error, response } = await listAuditEvents(JSON.parse(query));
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
  }, [query, attempt]);

  const refetch = React.useCallback(() => setAttempt((n) => n + 1), []);
  return { state, refetch };
}

async function allPages<T>(
  load: (page: number) => Promise<{ items: T[]; pagination: { has_next: boolean } } | undefined>
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 20; page++) {
    const data = await load(page);
    if (!data) break;
    items.push(...data.items);
    if (!data.pagination.has_next) break;
  }
  return items;
}

const loadUsers = async () =>
  new Map(
    (await allPages(async (page) => (await listUsers({ page, per_page: 100 })).data)).map((u) => [
      u.id,
      { name: u.full_name, email: u.email },
    ])
  );

const loadJobs = async () => {
  // Archived jobs are only listed when asked for, and old events still name them.
  const [current, archived] = await Promise.all([
    allPages(async (page) => (await listJobs({ page, per_page: 100 })).data),
    allPages(async (page) => (await listJobs({ status: "archived", page, per_page: 100 })).data),
  ]);
  return new Map([...current, ...archived].map((j) => [j.id, j.title]));
};

/**
 * Names for the ids in the log. Users are loaded **once per visit** on purpose: listing them is
 * itself written to the audit log (`list_users`). Stage names are fetched for the jobs whose moves
 * are on screen. Anything that can't be loaded simply stays an id.
 */
export function useAuditLookups(events: readonly AuditEvent[]): AuditLookups {
  const [lookups, setLookups] = React.useState<AuditLookups>(EMPTY_LOOKUPS);
  const requests = React.useRef<{
    users?: ReturnType<typeof loadUsers>;
    jobs?: ReturnType<typeof loadJobs>;
    stages: Set<string>;
  }>({ stages: new Set() });

  React.useEffect(() => {
    const cache = requests.current;
    cache.users ??= loadUsers();
    cache.jobs ??= loadJobs();
    void cache.users.then(
      (users) => setLookups((prev) => ({ ...prev, users })),
      () => {}
    );
    void cache.jobs.then(
      (jobs) => setLookups((prev) => ({ ...prev, jobs })),
      () => {}
    );
  }, []);

  const moved = [
    ...new Set(
      events
        .filter((e) => e.action === "move_application_stage")
        .map(jobIdOf)
        .filter((id): id is string => id !== null)
    ),
  ].join(",");

  React.useEffect(() => {
    for (const jobId of moved ? moved.split(",") : []) {
      if (requests.current.stages.has(jobId)) continue;
      requests.current.stages.add(jobId);
      void getJobStages(jobId).then(
        ({ data }) => {
          if (!data) return;
          setLookups((prev) => ({
            ...prev,
            stages: new Map([...prev.stages, ...data.map((s) => [s.id, s.name] as const)]),
          }));
        },
        () => {}
      );
    }
  }, [moved]);

  return lookups;
}
