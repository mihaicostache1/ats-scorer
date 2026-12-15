import type { components } from "@/api/generated/schema";

/**
 * F-22: audit events in words. The log (B-26) stores action codes, ids and a few operational
 * details; this turns them into sentences. Nothing is guessed: what can't be resolved is shown as
 * a short id. Candidates are never looked up by name, since the log is pseudonymous on purpose.
 */

export type AuditEvent = components["schemas"]["AuditEventResponse"];

export interface AuditPerson {
  name: string;
  email: string;
}

export interface AuditLookups {
  users: ReadonlyMap<string, AuditPerson>;
  /** Job id → title. */
  jobs: ReadonlyMap<string, string>;
  /** Pipeline stage id → name. */
  stages: ReadonlyMap<string, string>;
}

export const EMPTY_LOOKUPS: AuditLookups = { users: new Map(), jobs: new Map(), stages: new Map() };

export const ENTITY_LABELS: Record<string, string> = {
  application: "Application",
  audit_event: "Audit log",
  candidate: "Candidate",
  cv_document: "CV",
  decision_event: "Decision records",
  job: "Job",
  organization: "Organization",
  user: "User",
  user_invitation: "Invitation",
};

export const shortId = (id: string) => id.slice(0, 8);

/** "update_job" → "Update job", for codes this screen doesn't know yet. */
export const humanize = (code: string) => {
  const words = code.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const entityLabel = (entity: string) => ENTITY_LABELS[entity] ?? humanize(entity);

type Details = AuditEvent["details"];
const text = (d: Details, key: string) => (typeof d[key] === "string" ? (d[key] as string) : null);
const count = (d: Details, key: string) => (typeof d[key] === "number" ? (d[key] as number) : null);
const list = (d: Details, key: string) =>
  Array.isArray(d[key]) ? (d[key] as unknown[]).filter((v) => typeof v === "string") : [];

const plural = (n: number | null, one: string, many = `${one}s`) =>
  n === null ? many : `${n} ${n === 1 ? one : many}`;

/** "changed_fields": ["/contact/name", "title"] → " (contact name, title)". */
function fields(d: Details): string {
  const names = list(d, "changed_fields").map((f) =>
    String(f).replace(/^\//, "").replace(/[/_]/g, " ")
  );
  if (names.length === 0) return "";
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? ` (${shown} and ${names.length - 3} more)` : ` (${shown})`;
}

interface Context {
  event: AuditEvent;
  d: Details;
  /** The job this event concerns, by title when known. */
  job: string;
  /** The user this event concerns, by name when known. */
  user: string;
  lookups: AuditLookups;
}

const stageName = (c: Context, idKey: string, legacyKey: string) => {
  const id = text(c.d, idKey);
  if (id) return c.lookups.stages.get(id) ?? `stage ${shortId(id)}`;
  return text(c.d, legacyKey);
};

const ACTIONS: Record<string, { label: string; describe: (c: Context) => string }> = {
  create_org: {
    label: "Organization created",
    describe: ({ d }) =>
      `Created the organization${text(d, "name") ? ` “${text(d, "name")}”` : ""}`,
  },
  create_user: {
    label: "Account created",
    describe: ({ d }) => `Created the first ${text(d, "role") ?? "user"} account`,
  },
  login: { label: "Sign in", describe: () => "Signed in" },
  list_users: { label: "Team list viewed", describe: () => "Viewed the team list" },
  invite_user: {
    label: "User invited",
    describe: ({ d }) =>
      `Invited ${text(d, "email") ?? "someone"}${text(d, "role") ? ` as ${text(d, "role")}` : ""}`,
  },
  accept_invitation: {
    label: "Invitation accepted",
    describe: ({ d }) => `Accepted an invitation${text(d, "role") ? ` as ${text(d, "role")}` : ""}`,
  },
  change_user_role: {
    label: "Role changed",
    describe: ({ d, user }) =>
      `Changed the role of ${user} from ${text(d, "from") ?? "?"} to ${text(d, "to") ?? "?"}`,
  },
  deactivate_user: { label: "User deactivated", describe: ({ user }) => `Deactivated ${user}` },
  create_job: {
    label: "Job created",
    describe: ({ d, job }) =>
      text(d, "title") ? `Created the job “${text(d, "title")}”` : `Created ${job}`,
  },
  update_job: { label: "Job updated", describe: ({ d, job }) => `Updated ${job}${fields(d)}` },
  change_job_status: {
    label: "Job status changed",
    describe: ({ d, job }) =>
      `Changed ${job} from ${text(d, "from") ?? "?"} to ${text(d, "to") ?? "?"}`,
  },
  archive_job: { label: "Job archived", describe: ({ job }) => `Archived ${job}` },
  create_candidate: { label: "Candidate added", describe: () => "Added a candidate" },
  update_candidate: {
    label: "Candidate updated",
    describe: ({ d }) => `Updated a candidate${fields(d)}`,
  },
  correct_parsed_profile: {
    label: "Parsed CV corrected",
    describe: ({ d }) => `Reviewed a candidate's parsed CV${fields(d)}`,
  },
  delete_candidate: {
    label: "Candidate deleted",
    describe: ({ d }) => {
      const n = count(d, "applications_deleted");
      return `Permanently deleted a candidate${n === null ? "" : ` and ${plural(n, "application")}`}`;
    },
  },
  export_candidate: {
    label: "Candidate data exported",
    describe: () => "Exported a candidate's data",
  },
  upload_cv: { label: "CV uploaded", describe: () => "Uploaded a CV" },
  retry_cv: { label: "CV processing retried", describe: () => "Queued a failed CV again" },
  download_cv: { label: "CV downloaded", describe: () => "Downloaded a CV" },
  create_application: {
    label: "Application created",
    describe: ({ job }) => `Added a candidate to ${job}`,
  },
  move_application_stage: {
    label: "Stage changed",
    describe: (c) => {
      const from = stageName(c, "from_stage_id", "from");
      const to = stageName(c, "to_stage_id", "to");
      return `Moved an application on ${c.job}${from ? ` from ${from}` : ""}${to ? ` to ${to}` : ""}`;
    },
  },
  export_decision_events: {
    label: "Decision records exported",
    describe: ({ d }) => `Exported ${plural(count(d, "event_count"), "decision record")}`,
  },
  export_audit_events: {
    label: "Audit log exported",
    describe: ({ d }) => `Exported ${plural(count(d, "event_count"), "audit event")} as CSV`,
  },
  read_retention_policy: {
    label: "Retention policy viewed",
    describe: () => "Viewed the retention policy",
  },
  update_retention_policy: {
    label: "Retention policy changed",
    describe: ({ d }) =>
      `Changed candidate retention from ${plural(count(d, "previous_months"), "month")} to ${plural(
        count(d, "retention_months"),
        "month"
      )}`,
  },
  change_retention_auto_purge: {
    label: "Automatic deletion changed",
    describe: ({ d }) =>
      d.enabled === true
        ? "Turned on automatic deletion of candidates past their retention deadline"
        : "Turned off automatic deletion; scheduled runs only report",
  },
  run_retention_purge: {
    label: "Retention run",
    describe: ({ d }) =>
      d.dry_run === true
        ? `Scheduled retention run (dry run): ${plural(count(d, "due_count"), "candidate")} overdue, nothing deleted`
        : `Scheduled retention run: erased ${plural(count(d, "deleted_count"), "candidate")}, skipped ${count(d, "skipped_count") ?? 0}`,
  },
  list_candidates_due_for_deletion: {
    label: "Due deletions viewed",
    describe: () => "Viewed candidates due for deletion",
  },
  bulk_delete_retention_candidates: {
    label: "Expired candidates deleted",
    describe: ({ d }) => `Deleted ${plural(count(d, "deleted_count"), "expired candidate")}`,
  },
  extend_candidate_retention: {
    label: "Retention extended",
    describe: ({ d }) =>
      `Extended a candidate's retention${
        text(d, "retain_until") ? ` until ${text(d, "retain_until")!.slice(0, 10)}` : ""
      }`,
  },
};

export const AUDIT_ACTIONS = Object.entries(ACTIONS)
  .map(([code, { label }]) => ({ code, label }))
  .sort((a, b) => a.label.localeCompare(b.label));

export const actionLabel = (code: string) => ACTIONS[code]?.label ?? humanize(code);

/** The job an event concerns: its target, or the `job_id` in its details. */
export function jobIdOf(event: AuditEvent): string | null {
  if (event.target_entity === "job" && event.target_id) return event.target_id;
  return text(event.details, "job_id");
}

export function describeEvent(event: AuditEvent, lookups: AuditLookups = EMPTY_LOOKUPS): string {
  const jobId = jobIdOf(event);
  const title = jobId ? lookups.jobs.get(jobId) : undefined;
  const userId = event.target_entity === "user" ? event.target_id : null;
  const context: Context = {
    event,
    d: event.details,
    job: title ? `“${title}”` : jobId ? `job ${shortId(jobId)}` : "a job",
    user: userId ? (lookups.users.get(userId)?.name ?? `user ${shortId(userId)}`) : "a user",
    lookups,
  };
  const known = ACTIONS[event.action];
  if (known) return known.describe(context);
  return `${humanize(event.action)} (${entityLabel(event.target_entity).toLowerCase()})`;
}

export function actorName(event: AuditEvent, lookups: AuditLookups = EMPTY_LOOKUPS): string {
  if (!event.user_id) return "System";
  return lookups.users.get(event.user_id)?.name ?? `User ${shortId(event.user_id)}`;
}

const TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
});

/** "1 Dec 2026, 14:45:03 UTC". UTC, as the date filters are UTC days. */
export const formatEventTime = (iso: string) => `${TIME.format(new Date(iso))} UTC`;
