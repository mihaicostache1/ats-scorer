import { beforeEach, describe, expect, it } from "vitest";
import type { PipelineStage } from "@/components/stages/stage-meta";
import { createBoardAnnouncements, type CardDragData } from "./announcements";
import type { BoardCard } from "./board-model";

const stage = (id: string, name: string, stage_type: string): PipelineStage => ({
  id,
  org_id: "org",
  job_id: null,
  name,
  stage_order: 1,
  stage_type,
});
const APPLIED = stage("s1", "Applied", "applied");
const INTERVIEW = stage("s2", "Interview", "interview");
const REJECTED = stage("s3", "Rejected", "rejected");

const active = {
  id: "app-1",
  data: {
    current: { card: { full_name: "Alex Mercer" } as BoardCard, stage: APPLIED } as CardDragData,
  },
  rect: { current: { initial: null, translated: null } },
};
const over = (s: PipelineStage | null) =>
  s ? { id: s.id, data: { current: { stage: s } }, rect: {} as never, disabled: false } : null;

// dnd-kit passes more fields than these; the announcements read only the two that matter.
let board = createBoardAnnouncements();
beforeEach(() => {
  board = createBoardAnnouncements();
});
const call = (name: keyof typeof board, target: PipelineStage | null) =>
  (board[name] as (event: unknown) => string | undefined)({ active, over: over(target) });

describe("board announcements", () => {
  it("names the candidate and the stages, never a drag id", () => {
    expect(call("onDragStart", null)).toBe(
      "Picked up Alex Mercer, in Applied. Press the left or right arrow key to choose a stage."
    );
    expect(call("onDragOver", INTERVIEW)).toBe("Alex Mercer is over Interview.");
    expect(call("onDragOver", APPLIED)).toBe("Alex Mercer is over Applied, where it started.");
    expect(call("onDragOver", null)).toBe("Alex Mercer is not over a stage.");
  });

  it("doesn't let the pick-up be talked over by dnd-kit's instant 'over where it started'", () => {
    expect(call("onDragStart", null)).toContain("Picked up Alex Mercer");
    // dnd-kit reports the starting stage right after pick-up; announcing it would replace the
    // pick-up before it is read. Nothing is returned, so the live region keeps the first message.
    expect(call("onDragOver", APPLIED)).toBeUndefined();
    // Moving on and coming back is news again.
    expect(call("onDragOver", INTERVIEW)).toBe("Alex Mercer is over Interview.");
    expect(call("onDragOver", APPLIED)).toBe("Alex Mercer is over Applied, where it started.");
  });

  it("starts fresh for the next drag", () => {
    call("onDragStart", null);
    call("onDragEnd", APPLIED);
    call("onDragStart", null);
    expect(call("onDragOver", APPLIED)).toBeUndefined();
  });

  it("says where it was dropped, and that a rejection needs a reason", () => {
    expect(call("onDragEnd", INTERVIEW)).toBe("Dropped Alex Mercer on Interview.");
    expect(call("onDragEnd", REJECTED)).toBe(
      "Dropped Alex Mercer on Rejected. Choose a reason to reject them."
    );
  });

  it("says nothing moved when dropped where it started, off a stage, or cancelled", () => {
    expect(call("onDragEnd", APPLIED)).toBe("Alex Mercer stays in Applied.");
    expect(call("onDragEnd", null)).toBe("Alex Mercer stays in Applied.");
    expect(call("onDragCancel", null)).toBe("Cancelled. Alex Mercer stays in Applied.");
  });
});
