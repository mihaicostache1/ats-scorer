import { describe, expect, it } from "vitest";
import { actorLabel, buildTimeline, shortModelVersion, type StageHistoryEntry } from "./history";
import type { PipelineStage } from "@/components/stages/stage-meta";

const stage = (id: string, name: string, order: number, type = "custom"): PipelineStage => ({
  id,
  org_id: "org",
  job_id: "job",
  name,
  stage_order: order,
  stage_type: type,
});
const STAGES = [stage("s1", "Applied", 1), stage("s2", "Screening", 2), stage("s3", "Rejected", 3)];

const entry = (over: Partial<StageHistoryEntry>): StageHistoryEntry => ({
  id: "h1",
  application_id: "app",
  from_stage_id: null,
  to_stage_id: "s1",
  reason: null,
  note: null,
  overall_score: null,
  model_version: null,
  moved_by: null,
  moved_at: "2026-11-01T09:00:00Z",
  ...over,
});

const ENTRIES = [
  entry({
    id: "h2",
    from_stage_id: "s1",
    to_stage_id: "s2",
    moved_at: "2026-11-03T10:30:00Z",
    moved_by: "me",
    overall_score: 74.8,
    model_version: "hybrid-1.2.0+w.c754da5b.e.4369",
    note: "Strong skills match",
  }),
  entry({
    id: "h3",
    from_stage_id: "s2",
    to_stage_id: "s3",
    moved_at: "2026-11-09T08:00:00Z",
    moved_by: "other",
    reason: "skills_mismatch",
    note: "Internal: salary expectations",
    overall_score: 48,
  }),
  entry({ id: "h1", moved_at: "2026-11-01T09:00:00Z" }),
];

const reasonLabels = new Map([["skills_mismatch", "Skills do not match the role"]]);
const build = (
  view: "full" | "limited",
  actors = { selfId: "me" } as Parameters<typeof actorLabel>[1]
) => buildTimeline(ENTRIES, { stages: STAGES, reasonLabels, view, actors });

describe("buildTimeline", () => {
  it("orders by time, oldest first, and names the moves", () => {
    const rows = build("full");
    expect(rows.map((r) => r.id)).toEqual(["h1", "h2", "h3"]);
    expect(rows.map((r) => r.title)).toEqual([
      "Applied",
      "Moved from Applied to Screening",
      "Moved from Screening to Rejected",
    ]);
  });

  it("shows the score at that moment as a whole number, or none", () => {
    const rows = build("full");
    expect(rows.map((r) => r.score)).toEqual([null, "74", "48"]);
  });

  it("maps a rejection code to its label and keeps legacy text as written", () => {
    const rows = buildTimeline(
      [entry({ reason: "skills_mismatch" }), entry({ id: "h9", reason: "  Free text  " })],
      { stages: STAGES, reasonLabels, view: "full", actors: {} }
    );
    expect(rows[0].reason).toBe("Skills do not match the role");
    expect(rows[1].reason).toBe("Free text");
  });

  it("never shows a raw id for a stage it does not know", () => {
    const [row] = buildTimeline([entry({ from_stage_id: "gone", to_stage_id: "also-gone" })], {
      stages: STAGES,
      reasonLabels,
      view: "full",
      actors: {},
    });
    expect(row.title).toBe("Moved from an unknown stage to an unknown stage");
    expect(JSON.stringify(row)).not.toContain("gone");
  });

  it("gives the full view the actor, reason, note and model", () => {
    const [, second, third] = build("full");
    expect(second).toMatchObject({
      actor: "You",
      note: "Strong skills match",
      modelVersion: "hybrid-1.2.0",
    });
    expect(third).toMatchObject({ actor: "A team member", reason: "Skills do not match the role" });
  });

  describe("limited view (viewers)", () => {
    it("keeps only the movement, the time and the score", () => {
      for (const row of build("limited")) {
        expect(Object.keys(row).sort()).toEqual(["id", "movedAt", "score", "title", "toStageName"]);
      }
    });

    it("carries no note, reason, actor, model or user id anywhere in the output", () => {
      const json = JSON.stringify(build("limited"));
      for (const secret of [
        "Strong skills match",
        "Internal: salary expectations",
        "Skills do not match",
        "skills_mismatch",
        "hybrid-1.2.0",
        "You",
        "A team member",
        "other",
      ]) {
        expect(json).not.toContain(secret);
      }
    });
  });
});

describe("actorLabel", () => {
  it("shows names to admins, who can look them up", () => {
    const names = new Map([["u2", "Maya Okafor"]]);
    expect(actorLabel("u2", { names, selfId: "u1" })).toBe("Maya Okafor");
    expect(actorLabel("u1", { names, selfId: "u1" })).toBe("You");
  });

  it("falls back to 'A team member' when a name is not known", () => {
    expect(actorLabel("u2", { selfId: "u1" })).toBe("A team member");
    expect(actorLabel("u2", { names: new Map(), selfId: "u1" })).toBe("A team member");
  });

  it("has no actor for a move the system made", () => {
    expect(actorLabel(null, { selfId: "u1" })).toBeUndefined();
  });
});

it("shortens a model version to its release", () => {
  expect(shortModelVersion("hybrid-1.2.0+w.c754da5b.e.4369349b")).toBe("hybrid-1.2.0");
  expect(shortModelVersion("tfidf-skills-0.1.0")).toBe("tfidf-skills-0.1.0");
});
