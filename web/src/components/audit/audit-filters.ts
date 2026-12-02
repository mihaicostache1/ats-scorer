import { parsePositiveInt } from "@/lib/url-state";

/**
 * F-22: the audit log's filters and paging, kept in the URL (`?actor=&action=&entity=&from=&to=
 * &page=&size=`) so they survive a refresh and work with Back/Forward. Invalid values are ignored.
 */

export const PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_SIZE = 50;

export interface AuditFilters {
  actor?: string;
  action?: string;
  entity?: string;
  /** UTC calendar days, `YYYY-MM-DD`, both inclusive. */
  from?: string;
  to?: string;
  page: number;
  size: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z_]{1,100}$/;
const ENTITY = /^[a-z_]{1,50}$/;

/**
 * A real calendar day, or undefined. Years before 1970 are refused: typing a year into a date field
 * passes through values like 0002 and 0202 on the way to 2026.
 */
export function parseDay(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(value)) return undefined;
  return date.getUTCFullYear() >= 1970 ? value : undefined;
}

const matching = (value: string | null, pattern: RegExp) =>
  value && pattern.test(value) ? value : undefined;

export function parseAuditFilters(params: URLSearchParams): AuditFilters {
  const size = Number(params.get("size"));
  return {
    actor: matching(params.get("actor"), UUID),
    action: matching(params.get("action"), ACTION),
    entity: matching(params.get("entity"), ENTITY),
    from: parseDay(params.get("from")),
    to: parseDay(params.get("to")),
    page: parsePositiveInt(params.get("page")),
    size: PAGE_SIZES.find((allowed) => allowed === size) ?? DEFAULT_SIZE,
  };
}

/** URL params for the filters, leaving defaults out so the default URL stays clean. */
export function auditParams(filters: AuditFilters): Record<string, string | number | undefined> {
  return {
    actor: filters.actor,
    action: filters.action,
    entity: filters.entity,
    from: filters.from,
    to: filters.to,
    page: filters.page > 1 ? filters.page : undefined,
    size: filters.size === DEFAULT_SIZE ? undefined : filters.size,
  };
}

/** The B-26 filter query, shared by the list and the export (which takes no paging). */
export function toFilterQuery(filters: AuditFilters) {
  return {
    ...(filters.actor ? { actor_id: filters.actor } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.entity ? { entity: filters.entity } : {}),
    ...(filters.from ? { from_date: filters.from } : {}),
    ...(filters.to ? { to_date: filters.to } : {}),
  };
}

export const hasFilters = (f: AuditFilters) =>
  Boolean(f.actor || f.action || f.entity || f.from || f.to);

/** The API answers 422 to a reversed range, so it is explained here and not sent. */
export const isReversedRange = (f: AuditFilters) => Boolean(f.from && f.to && f.from > f.to);
