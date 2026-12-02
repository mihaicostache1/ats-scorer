"use client";

import * as React from "react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  actionLabel,
  actorName,
  describeEvent,
  entityLabel,
  formatEventTime,
  humanize,
  jobIdOf,
  type AuditEvent,
  type AuditLookups,
} from "./audit-describe";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground text-[12.5px]">{label}</dt>
      <dd className="text-foreground min-w-0 text-[13.5px] break-words">{children}</dd>
    </div>
  );
}

const mono = "font-mono text-[12px] break-all";
const none = <span className="text-muted-foreground">—</span>;

const value = (v: unknown) => {
  if (v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "—";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
};

/** Pages that still make sense to open from this event. Deleted records get none. */
function links(event: AuditEvent) {
  const result: { href: string; label: string }[] = [];
  const jobId = jobIdOf(event);
  if (jobId) result.push({ href: `/jobs/${jobId}`, label: "Open job" });
  if (event.target_entity === "candidate" && event.target_id && !event.action.includes("delete")) {
    result.push({ href: `/candidates/${event.target_id}`, label: "Open candidate" });
  }
  if (event.target_entity === "user") result.push({ href: "/users", label: "Open team" });
  return result;
}

function Detail({ event, lookups }: { event: AuditEvent; lookups: AuditLookups }) {
  const person = event.user_id ? lookups.users.get(event.user_id) : undefined;
  const details = Object.entries(event.details);
  return (
    <div className="space-y-6">
      <dl className="divide-border divide-y">
        <Fact label="When">
          <time dateTime={event.created_at}>{formatEventTime(event.created_at)}</time>
        </Fact>
        <Fact label="Actor">
          {actorName(event, lookups)}
          {person && <span className="text-muted-foreground block text-xs">{person.email}</span>}
          {event.user_id && (
            <span className={`${mono} text-muted-foreground block`}>{event.user_id}</span>
          )}
        </Fact>
        <Fact label="Action">
          {actionLabel(event.action)}
          <span className={`${mono} text-muted-foreground block`}>{event.action}</span>
        </Fact>
        <Fact label="Entity">
          {entityLabel(event.target_entity)}
          {event.target_id && (
            <span className={`${mono} text-muted-foreground block`}>{event.target_id}</span>
          )}
        </Fact>
        <Fact label="IP address">
          {event.ip_address ? <span className={mono}>{event.ip_address}</span> : none}
        </Fact>
        <Fact label="Browser">{event.user_agent ?? none}</Fact>
        <Fact label="Event ID">
          <span className={mono}>{event.id}</span>
        </Fact>
      </dl>

      <section aria-labelledby="audit-details-heading">
        <h3 id="audit-details-heading" className="text-foreground mb-1 text-sm font-semibold">
          Details
        </h3>
        {details.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing else was recorded.</p>
        ) : (
          <>
            <dl className="divide-border divide-y">
              {details.map(([key, v]) => (
                <Fact key={key} label={humanize(key)}>
                  {value(v)}
                </Fact>
              ))}
            </dl>
            <h4 className="text-muted-foreground mt-4 mb-1.5 text-xs font-medium">Raw record</h4>
            <pre
              tabIndex={0}
              aria-label="Raw details as JSON"
              className="border-border bg-background-secondary text-foreground focus-visible:ring-ring max-h-64 overflow-auto rounded-lg border p-3 font-mono text-[12px] focus-visible:ring-2 focus-visible:outline-none"
            >
              {JSON.stringify(event.details, null, 2)}
            </pre>
          </>
        )}
      </section>
    </div>
  );
}

/** F-22: one audit entry in full, in a glass drawer. Read-only: the log can't be changed. */
export function AuditEventSheet({
  event,
  lookups,
  onClose,
}: {
  /** The drawer is open while set. */
  event: AuditEvent | null;
  lookups: AuditLookups;
  onClose: () => void;
}) {
  // Keeps the content in place while the drawer animates out.
  const [shown, setShown] = React.useState(event);
  if (event && event !== shown) setShown(event);
  const current = event ?? shown;
  const actions = current ? links(current) : [];
  // Focus starts at the top: the first focusable thing in the body is the raw record at the
  // bottom, and landing there would open the drawer already scrolled past its title.
  const title = React.useRef<HTMLHeadingElement>(null);

  return (
    <Sheet
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent closeLabel="Close event details" initialFocus={title}>
        <SheetHeader>
          <SheetTitle ref={title} tabIndex={-1} className="outline-none">
            Audit event
          </SheetTitle>
          <SheetDescription>
            {current ? describeEvent(current, lookups) : "No event selected"}
          </SheetDescription>
        </SheetHeader>
        <SheetBody>{current && <Detail event={current} lookups={lookups} />}</SheetBody>
        {actions.length > 0 && (
          <SheetFooter>
            {actions.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={buttonVariants({ variant: "outline" })}
              >
                {link.label}
              </Link>
            ))}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
