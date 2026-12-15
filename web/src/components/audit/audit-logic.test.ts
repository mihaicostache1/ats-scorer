import { describe, expect, it } from "vitest";
import {
  actorName,
  AUDIT_ACTIONS,
  describeEvent,
  formatEventTime,
  type AuditEvent,
  type AuditLookups,
} from "./audit-describe";
import {
  auditParams,
  hasFilters,
  isReversedRange,
  parseAuditFilters,
  toFilterQuery,
} from "./audit-filters";
import { buildUrl } from "@/lib/url-state";

const ACTOR = "00000000-0000-4000-8000-00000000000a";
const parse = (search: string) => parseAuditFilters(new URLSearchParams(search));

describe("audit filters in the URL (F-22)", () => {
  it("reads every filter and the paging", () => {
    expect(
      parse(
        `actor=${ACTOR}&action=download_cv&entity=cv_document&from=2026-11-01&to=2026-11-30&page=3&size=100`
      )
    ).toEqual({
      actor: ACTOR,
      action: "download_cv",
      entity: "cv_document",
      from: "2026-11-01",
      to: "2026-11-30",
      page: 3,
      size: 100,
    });
  });

  it.each([
    "actor=nope",
    "action=DROP TABLE",
    "entity=a-b",
    "from=2026-02-30",
    "from=0202-01-01",
    "to=yesterday",
    "page=0",
    "size=7",
  ])("ignores an invalid value: %s", (search) => {
    const filters = parse(search);
    expect(hasFilters(filters)).toBe(false);
    expect(filters.page).toBe(1);
    expect(filters.size).toBe(50);
  });

  it("keeps defaults out of the URL and round-trips the rest", () => {
    expect(Object.values(auditParams(parse(""))).every((v) => v === undefined)).toBe(true);
    const filters = parse("action=login&page=2&size=25");
    const query = buildUrl("/audit", auditParams(filters)).split("?")[1];
    expect(parseAuditFilters(new URLSearchParams(query))).toEqual(filters);
  });

  it("maps to the B-26 query, without paging", () => {
    expect(toFilterQuery(parse(`actor=${ACTOR}&from=2026-11-01&page=4`))).toEqual({
      actor_id: ACTOR,
      from_date: "2026-11-01",
    });
  });

  it("spots a reversed range", () => {
    expect(isReversedRange(parse("from=2026-12-02&to=2026-12-01"))).toBe(true);
    expect(isReversedRange(parse("from=2026-12-01&to=2026-12-01"))).toBe(false);
  });
});

const JOB = "11111111-1111-4111-8111-111111111111";
const event = (over: Partial<AuditEvent>): AuditEvent => ({
  id: "e",
  org_id: "o",
  user_id: ACTOR,
  action: "login",
  target_entity: "user",
  target_id: null,
  details: {},
  ip_address: null,
  user_agent: null,
  created_at: "2026-12-01T14:45:03Z",
  ...over,
});
const lookups: AuditLookups = {
  users: new Map([[ACTOR, { name: "Demo Admin", email: "admin@demo.com" }]]),
  jobs: new Map([[JOB, "Backend Engineer"]]),
  stages: new Map([
    ["s1", "Applied"],
    ["s2", "Shortlisted"],
  ]),
};

describe("audit event descriptions (F-22)", () => {
  it("names the job and the stages of a move", () => {
    const move = event({
      action: "move_application_stage",
      target_entity: "application",
      details: { job_id: JOB, from_stage_id: "s1", to_stage_id: "s2" },
    });
    expect(describeEvent(move, lookups)).toBe(
      "Moved an application on “Backend Engineer” from Applied to Shortlisted"
    );
    expect(describeEvent(move)).toBe(
      "Moved an application on job 11111111 from stage s1 to stage s2"
    );
  });

  it("names the user concerned", () => {
    expect(
      describeEvent(
        event({
          action: "change_user_role",
          target_id: ACTOR,
          details: { from: "viewer", to: "admin" },
        }),
        lookups
      )
    ).toBe("Changed the role of Demo Admin from viewer to admin");
  });

  it("describes retention switches and scheduled runs (F-26)", () => {
    const org = { target_entity: "organization" };
    expect(
      describeEvent(
        event({ ...org, action: "change_retention_auto_purge", details: { enabled: true } })
      )
    ).toBe("Turned on automatic deletion of candidates past their retention deadline");
    expect(
      describeEvent(
        event({ ...org, action: "change_retention_auto_purge", details: { enabled: false } })
      )
    ).toBe("Turned off automatic deletion; scheduled runs only report");
    expect(
      describeEvent(
        event({
          action: "run_retention_purge",
          target_entity: "retention_purge_report",
          details: { dry_run: true, due_count: 3, deleted_count: 0, skipped_count: 0 },
        })
      )
    ).toBe("Scheduled retention run (dry run): 3 candidates overdue, nothing deleted");
    expect(
      describeEvent(
        event({
          action: "run_retention_purge",
          target_entity: "retention_purge_report",
          details: { dry_run: false, due_count: 3, deleted_count: 2, skipped_count: 1 },
        })
      )
    ).toBe("Scheduled retention run: erased 2 candidates, skipped 1");
  });

  it.each(AUDIT_ACTIONS.map((a) => a.code))(
    "has a sentence for %s, even without details",
    (code) => {
      const sentence = describeEvent(event({ action: code, target_entity: "job" }));
      expect(sentence.length).toBeGreaterThan(5);
      expect(sentence).not.toMatch(/undefined|null|\[object/);
    }
  );

  it("stays readable for an action it doesn't know", () => {
    expect(describeEvent(event({ action: "purge_things", target_entity: "cv_document" }))).toBe(
      "Purge things (cv)"
    );
  });

  it("names the actor, or the system", () => {
    expect(actorName(event({}), lookups)).toBe("Demo Admin");
    expect(actorName(event({ user_id: null }), lookups)).toBe("System");
    expect(actorName(event({}))).toBe("User 00000000");
  });

  it("shows times in UTC", () => {
    expect(formatEventTime("2026-12-01T14:45:03Z")).toBe("1 Dec 2026, 14:45:03 UTC");
  });
});
