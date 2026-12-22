import { describe, expect, it } from "vitest";
import type { PipelineStage } from "@/components/stages/stage-meta";
import type { StageOverride } from "@/components/stages/use-stage-move";
import { arrange, effectiveStageId, SHORTLIST_STAGE_TYPES, type BoardCard } from "./board-model";

const stage = (id: string, name: string, stage_type: string, order: number): PipelineStage => ({
  id,
  org_id: "org",
  job_id: null,
  name,
  stage_order: order,
  stage_type,
});
const APPLIED = stage("s1", "Applied", "applied", 1);
const INTERVIEW = stage("s2", "Interview", "interview", 2);
const REJECTED = stage("s3", "Rejected", "rejected", 3);
const STAGES = [APPLIED, INTERVIEW, REJECTED];

const card = (id: string, stageId: string): BoardCard =>
  ({
    application_id: id,
    candidate_id: `c-${id}`,
    full_name: `Person ${id}`,
    stage_id: stageId,
    stage_name: "",
    status: "scored",
    score: 70,
    band: "moderate",
    applied_at: "2026-11-20T10:00:00Z",
  }) as BoardCard;

const override = (to: PipelineStage): StageOverride => ({
  stageId: to.id,
  stageName: to.name,
  stageType: to.stage_type,
  status: "active",
  rejectionReason: null,
});

describe("effectiveStageId", () => {
  it("is the server's stage until something moves the card", () => {
    expect(effectiveStageId(card("a", "s1"), {}, null)).toBe("s1");
  });

  it("follows an optimistic move, and a rejection that is waiting for its reason", () => {
    const moved = { a: override(INTERVIEW) };
    expect(effectiveStageId(card("a", "s1"), moved, null)).toBe("s2");
    expect(effectiveStageId(card("a", "s1"), moved, { card: card("a", "s1"), to: REJECTED })).toBe(
      "s3"
    );
    // Someone else's card is untouched by it.
    expect(effectiveStageId(card("b", "s1"), {}, { card: card("a", "s1"), to: REJECTED })).toBe(
      "s1"
    );
  });
});

describe("arrange", () => {
  const loaded = { s1: [card("a", "s1"), card("b", "s1")], s2: [card("c", "s2")], s3: [] };

  it("keeps each column's loaded order when nothing moved", () => {
    const { cards, delta } = arrange(STAGES, loaded, (c) => c.stage_id);
    expect(cards.s1.map((c) => c.application_id)).toEqual(["a", "b"]);
    expect(cards.s2.map((c) => c.application_id)).toEqual(["c"]);
    expect(delta).toEqual({ s1: 0, s2: 0, s3: 0 });
  });

  it("shows a moved card at the top of its new column and corrects both counts", () => {
    const { cards, delta } = arrange(STAGES, loaded, (c) =>
      c.application_id === "a" ? "s2" : c.stage_id
    );
    expect(cards.s1.map((c) => c.application_id)).toEqual(["b"]);
    expect(cards.s2.map((c) => c.application_id)).toEqual(["a", "c"]);
    expect(delta).toEqual({ s1: -1, s2: 1, s3: 0 });
  });

  it("shows a card once, in its new stage, when both columns have loaded a copy", () => {
    // The target was refetched and now has the card; the source still holds the old copy.
    const both = {
      s1: [card("a", "s1"), card("b", "s1")],
      s2: [card("a", "s2"), card("c", "s2")],
      s3: [],
    };
    const { cards, delta } = arrange(STAGES, both, (c) =>
      c.application_id === "a" ? "s2" : c.stage_id
    );
    const ids = Object.values(cards)
      .flat()
      .map((c) => c.application_id);
    expect(ids.filter((id) => id === "a")).toHaveLength(1);
    expect(cards.s2.map((c) => c.application_id)).toEqual(["a", "c"]);
    // The server's s2 total already counts the card, so s2 needs no correction. s1's total still
    // counts it, so s1 is one too high.
    expect(delta).toEqual({ s1: -1, s2: 0, s3: 0 });
  });

  it("leaves out a card whose stage isn't on the board (a viewer's board has no Rejected)", () => {
    const shortlist = [APPLIED, INTERVIEW];
    const { cards } = arrange(shortlist, { s1: [card("a", "s1")], s2: [] }, () => "s3");
    expect(Object.values(cards).flat()).toEqual([]);
  });
});

describe("SHORTLIST_STAGE_TYPES", () => {
  it("is the set the shortlist endpoint returns, without Applied and Rejected", () => {
    expect(SHORTLIST_STAGE_TYPES).toEqual(["screening", "interview", "offer", "hired"]);
  });
});
