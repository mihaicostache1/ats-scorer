"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Download, Loader2, ScrollText, SearchX, X } from "lucide-react";

import { exportAuditEvents } from "@/api";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { Pagination } from "@/components/common/pagination";
import { TABLE } from "@/components/jobs/jobs-table";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton, SkeletonTableRow } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";
import { staggerStyle } from "@/lib/motion";
import { buildUrl } from "@/lib/url-state";
import { cn } from "@/lib/utils";
import {
  actionLabel,
  actorName,
  AUDIT_ACTIONS,
  describeEvent,
  ENTITY_LABELS,
  entityLabel,
  formatEventTime,
  shortId,
  type AuditEvent,
  type AuditLookups,
} from "./audit-describe";
import { AuditEventSheet } from "./audit-event-sheet";
import {
  auditParams,
  hasFilters,
  isReversedRange,
  PAGE_SIZES,
  parseAuditFilters,
  parseDay,
  toFilterQuery,
  type AuditFilters,
} from "./audit-filters";
import { useAuditEvents, useAuditLookups } from "./use-audit-data";

const DATE_DEBOUNCE_MS = 400;
const COLUMNS = 5;

export function AuditLogSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading audit log">
      <Skeleton className="h-9 w-40" />
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-foreground text-[13px] font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

/** A date field whose half-typed text stays local; the URL follows once it is a real day. */
function DateField({
  id,
  label,
  value,
  invalid,
  describedBy,
  onCommit,
}: {
  id: string;
  label: string;
  value: string | undefined;
  invalid: boolean;
  describedBy?: string;
  onCommit: (value: string | undefined) => void;
}) {
  const [text, setText] = React.useState(value ?? "");
  const [synced, setSynced] = React.useState(value);
  if (value !== synced) {
    // The URL changed from outside (Back/Forward, "Clear filters"): adopt it.
    setSynced(value);
    setText(value ?? "");
  }
  React.useEffect(() => {
    const day = parseDay(text);
    if (day === value || (text !== "" && day === undefined)) return;
    const timer = setTimeout(() => onCommit(day), DATE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, value, onCommit]);

  return (
    <Field label={label} id={id}>
      <Input
        id={id}
        type="date"
        value={text}
        error={invalid}
        aria-describedby={describedBy}
        onChange={(event) => setText(event.target.value)}
      />
    </Field>
  );
}

function Filters({
  filters,
  lookups,
  onChange,
  onClear,
}: {
  filters: AuditFilters;
  lookups: AuditLookups;
  onChange: (change: Partial<AuditFilters>) => void;
  onClear: () => void;
}) {
  const id = React.useId();
  const first = React.useRef<HTMLSelectElement>(null);
  const reversed = isReversedRange(filters);
  const hintId = `${id}-dates`;
  const commitFrom = React.useCallback((from?: string) => onChange({ from }), [onChange]);
  const commitTo = React.useCallback((to?: string) => onChange({ to }), [onChange]);

  const users = [...lookups.users].sort((a, b) => a[1].name.localeCompare(b[1].name));
  // A value from the URL that isn't in the list yet stays selectable.
  const unknownActor = filters.actor && !lookups.users.has(filters.actor) ? filters.actor : null;
  const unknownAction =
    filters.action && !AUDIT_ACTIONS.some((a) => a.code === filters.action) ? filters.action : null;
  const unknownEntity =
    filters.entity && !(filters.entity in ENTITY_LABELS) ? filters.entity : null;

  return (
    <section role="search" aria-label="Filter the audit log" className="surface rounded-xl">
      <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Actor" id={`${id}-actor`}>
          <Select
            ref={first}
            id={`${id}-actor`}
            value={filters.actor ?? ""}
            onChange={(e) => onChange({ actor: e.target.value || undefined })}
          >
            <option value="">Anyone</option>
            {unknownActor && <option value={unknownActor}>User {shortId(unknownActor)}</option>}
            {users.map(([userId, person]) => (
              <option key={userId} value={userId}>
                {person.name} ({person.email})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Action" id={`${id}-action`}>
          <Select
            id={`${id}-action`}
            value={filters.action ?? ""}
            onChange={(e) => onChange({ action: e.target.value || undefined })}
          >
            <option value="">Any action</option>
            {unknownAction && <option value={unknownAction}>{actionLabel(unknownAction)}</option>}
            {AUDIT_ACTIONS.map((a) => (
              <option key={a.code} value={a.code}>
                {a.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Entity" id={`${id}-entity`}>
          <Select
            id={`${id}-entity`}
            value={filters.entity ?? ""}
            onChange={(e) => onChange({ entity: e.target.value || undefined })}
          >
            <option value="">Any entity</option>
            {unknownEntity && <option value={unknownEntity}>{entityLabel(unknownEntity)}</option>}
            {Object.entries(ENTITY_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <DateField
          id={`${id}-from`}
          label="From"
          value={filters.from}
          invalid={reversed}
          describedBy={hintId}
          onCommit={commitFrom}
        />
        <DateField
          id={`${id}-to`}
          label="To"
          value={filters.to}
          invalid={reversed}
          describedBy={hintId}
          onCommit={commitTo}
        />
      </div>
      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5">
        <p
          id={hintId}
          role={reversed ? "alert" : undefined}
          className={cn("text-xs", reversed ? "text-destructive" : "text-muted-foreground")}
        >
          {reversed
            ? "“From” is after “To”. Change one of the dates."
            : "Dates are whole days in UTC, both included."}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasFilters(filters)}
          onClick={() => {
            onClear();
            first.current?.focus();
          }}
        >
          <X aria-hidden="true" />
          Clear filters
        </Button>
      </div>
    </section>
  );
}

function EventsTable({
  events,
  lookups,
  loading,
  refreshing,
  onOpen,
}: {
  events: AuditEvent[];
  lookups: AuditLookups;
  loading: boolean;
  refreshing: boolean;
  onOpen: (event: AuditEvent) => void;
}) {
  return (
    <div className="overflow-x-auto" aria-busy={loading || refreshing}>
      <table className={cn(TABLE.table, "transition-opacity", refreshing && "opacity-60")}>
        <caption className="sr-only">Audit events, newest first</caption>
        <thead className={TABLE.head}>
          <tr>
            <th scope="col" className={cn(TABLE.th, "hidden md:table-cell")}>
              Time
            </th>
            <th scope="col" className={cn(TABLE.th, "hidden sm:table-cell")}>
              Actor
            </th>
            <th scope="col" className={TABLE.th}>
              Event
            </th>
            <th scope="col" className={cn(TABLE.th, "hidden lg:table-cell")}>
              Entity
            </th>
            <th scope="col" className={TABLE.th}>
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {loading
            ? Array.from({ length: 8 }).map((_, i) => (
                <SkeletonTableRow key={i} columns={COLUMNS} />
              ))
            : events.map((event, index) => {
                const summary = describeEvent(event, lookups);
                const when = formatEventTime(event.created_at);
                const who = actorName(event, lookups);
                return (
                  <tr
                    key={event.id}
                    style={staggerStyle(Math.min(index, 10))}
                    className={TABLE.row}
                  >
                    <td
                      className={cn(
                        TABLE.td,
                        "text-muted-foreground hidden whitespace-nowrap tabular-nums md:table-cell"
                      )}
                    >
                      <time dateTime={event.created_at}>{when}</time>
                    </td>
                    <td className={cn(TABLE.td, "hidden whitespace-nowrap sm:table-cell")}>
                      {who}
                    </td>
                    <td className={cn(TABLE.td, "break-words")}>
                      <span className="text-foreground">{summary}</span>
                      {/* On narrow screens the hidden columns move under the event. */}
                      <span className="text-muted-foreground mt-0.5 block text-xs md:hidden">
                        <span className="sm:hidden">{who} · </span>
                        {when}
                      </span>
                    </td>
                    <td className={cn(TABLE.td, "text-muted-foreground hidden lg:table-cell")}>
                      {entityLabel(event.target_entity)}
                    </td>
                    <td className={cn(TABLE.td, "text-right")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-haspopup="dialog"
                        aria-label={`Details: ${summary}, ${when}`}
                        onClick={() => onOpen(event)}
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                );
              })}
        </tbody>
      </table>
    </div>
  );
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * F-22: the organization's audit log (B-26), for admins. Filters and paging live in the URL; each
 * row opens a detail drawer; the matching rows can be exported as CSV.
 */
export function AuditLog() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = parseAuditFilters(searchParams);
  const reversed = isReversedRange(filters);

  const { state, refetch } = useAuditEvents(reversed ? null : filters);
  const data = state.phase === "success" ? state.data : null;
  const events = data?.items ?? [];
  const lookups = useAuditLookups(events);

  const [selected, setSelected] = React.useState<AuditEvent | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");

  const key = JSON.stringify(auditParams(filters));
  const go = React.useCallback(
    (change: Partial<AuditFilters>, mode: "push" | "replace" = "push") => {
      const current = parseAuditFilters(
        new URLSearchParams(
          Object.entries(JSON.parse(key) as Record<string, string | number>).map(
            ([name, v]) => [name, String(v)] as [string, string]
          )
        )
      );
      // Any change other than turning the page starts again from the first page.
      const next = { ...current, page: 1, ...change };
      const url = buildUrl(pathname, auditParams(next));
      if (mode === "replace") router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    [key, pathname, router]
  );
  const changeFilters = React.useCallback((change: Partial<AuditFilters>) => go(change), [go]);
  const clear = () => router.push(pathname, { scroll: false });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.size)) : null;
  React.useEffect(() => {
    if (totalPages !== null && filters.page > totalPages) go({ page: totalPages }, "replace");
  }, [totalPages, filters.page, go]);

  const exportCsv = async () => {
    setExporting(true);
    setAnnouncement("Preparing the CSV file…");
    try {
      const { data: blob, error, response } = await exportAuditEvents(toFilterQuery(filters));
      if (!blob) {
        toast.error(parseApiFailure(error, response.status).message, "Couldn't export the log");
        setAnnouncement("The export failed.");
        return;
      }
      const name = `audit-events-${new Date().toISOString().slice(0, 10)}.csv`;
      saveFile(blob, name);
      toast.success(`Saved ${name}.`, "Export ready");
      setAnnouncement(`${name} downloaded.`);
      // The export is itself a new entry in the log.
      refetch();
    } catch {
      toast.error(NETWORK_ERROR_MESSAGE, "Couldn't export the log");
      setAnnouncement("The export failed.");
    } finally {
      setExporting(false);
    }
  };

  const loading = state.phase === "loading" || (totalPages !== null && filters.page > totalPages);
  const refreshing = state.phase === "success" && state.refreshing;

  let body: React.ReactNode;
  if (reversed) {
    body = (
      <EmptyState
        icon={SearchX}
        title="Check the date range"
        description="“From” is after “To”, so there is nothing to show."
      />
    );
  } else if (state.phase === "error") {
    body =
      state.status === 403 ? (
        <AccessDenied
          within="section"
          title="You don't have access to the audit log"
          description="The server only shows it to admins."
        />
      ) : (
        <ErrorState
          title="Couldn't load the audit log"
          description="Something went wrong while fetching the events."
          error={state.error}
          onRetry={refetch}
        />
      );
  } else if (data && data.total === 0) {
    body = hasFilters(filters) ? (
      <EmptyState
        icon={SearchX}
        title="No events match these filters"
        description="Widen the dates or choose another actor, action or entity."
        action={
          <Button variant="outline" onClick={clear}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={ScrollText}
        title="No audit events yet"
        description="Actions in your organization will appear here."
      />
    );
  } else {
    body = (
      <div className="surface overflow-hidden rounded-xl">
        <EventsTable
          events={events}
          lookups={lookups}
          loading={loading}
          refreshing={refreshing}
          onOpen={setSelected}
        />
        {data && totalPages !== null && (
          <>
            <Pagination
              page={data.page}
              perPage={data.size}
              totalItems={data.total}
              totalPages={totalPages}
              noun={data.total === 1 ? "event" : "events"}
              onPageChange={(page) => go({ page })}
              disabled={refreshing}
            />
            <div className="border-border flex items-center justify-end gap-2 border-t px-5 py-2.5">
              <label htmlFor="audit-page-size" className="text-muted-foreground text-xs">
                Rows per page
              </label>
              <div className="w-24">
                <Select
                  id="audit-page-size"
                  value={filters.size}
                  onChange={(e) => go({ size: Number(e.target.value) })}
                  className="h-8"
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Who did what in your organization, newest first. Entries can't be edited or removed. Exporting is recorded too."
        actions={
          <Button
            type="button"
            onClick={exportCsv}
            disabled={exporting || reversed || !data || data.total === 0}
          >
            {exporting ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Download aria-hidden="true" />
            )}
            {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        }
      />
      <Filters filters={filters} lookups={lookups} onChange={changeFilters} onClear={clear} />
      {body}
      <AuditEventSheet event={selected} lookups={lookups} onClose={() => setSelected(null)} />
      <p className="sr-only" aria-live="polite">
        {announcement || (data ? `${data.total} events found` : "")}
      </p>
    </div>
  );
}
