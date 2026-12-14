import type { components } from "@/api/generated/schema";
import type { PipelineStage } from "@/components/stages/stage-meta";
import { formatListScore } from "@/components/scoring/bands";

export type StageHistoryEntry = components["schemas"]["StageHistoryResponse"];

/**
 * F-25: turns the B-20 stage history into the rows the timeline shows.
 *
 * The API sends every viewer the same payload (notes, reasons and the user who made the move
 * included), so the limit for roles without `decision-history:full` is applied here, once, before
 * anything is rendered: a redacted row has no field that could carry a restricted value, and no
 * component can show one by accident. `history.test.ts` checks the output object itself.
 */

export interface TimelineRow {
  id: string;
  movedAt: string;
  /** "Applied", or "Moved from Screening to Interview". */
  title: string;
  /** The stage the application was in after this entry; for the "current" marker. */
  toStageName: string;
  /** Score when the move was made, as a whole number; null when it had none. */
  score: string | null;
  /** Who moved it. Absent for the limited view and for the first placement by the system. */
  actor?: string;
  /** A rejection reason (label) or the legacy free text, as written. */
  reason?: string;
  note?: string;
  /** The model that produced `score`, shortened. */
  modelVersion?: string;
}

/** Who may see what: `full` is admins and recruiters, `limited` is viewers. */
export type HistoryView = "full" | "limited";

export interface ActorContext {
  /** Names by user ID: admins can list users, so only they have this. */
  names?: ReadonlyMap<string, string>;
  /** The signed-in user. A recruiter can't look others up, so only their own moves have a name. */
  selfId?: string;
}

/**
 * Admins see names. Everyone else sees "You" for their own moves and "A team member" for the rest,
 * because looking users up is admin-only. A move with no user (the system placed it) has no actor.
 */
export function actorLabel(
  movedBy: string | null,
  { names, selfId }: ActorContext
): string | undefined {
  if (!movedBy) return undefined;
  if (movedBy === selfId) return "You";
  return names?.get(movedBy) ?? "A team member";
}

/** "hybrid-1.2.0+w.c754da5b.e…" → "hybrid-1.2.0": enough to tell versions apart. */
export function shortModelVersion(version: string): string {
  return version.split("+")[0] ?? version;
}

const clean = (text: string | null): string | undefined => {
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
};

export function buildTimeline(
  entries: readonly StageHistoryEntry[],
  {
    stages,
    reasonLabels,
    view,
    actors,
  }: {
    stages: readonly PipelineStage[];
    reasonLabels: ReadonlyMap<string, string>;
    view: HistoryView;
    actors: ActorContext;
  }
): TimelineRow[] {
  const stageName = (id: string | null) =>
    id === null ? null : (stages.find((stage) => stage.id === id)?.name ?? "an unknown stage");

  // Oldest first, as the API sends it; a stable sort keeps same-instant entries in that order.
  const ordered = [...entries].sort(
    (a, b) => new Date(a.moved_at).getTime() - new Date(b.moved_at).getTime()
  );

  return ordered.map((entry) => {
    const from = stageName(entry.from_stage_id);
    const to = stageName(entry.to_stage_id) ?? "an unknown stage";
    const base: TimelineRow = {
      id: entry.id,
      movedAt: entry.moved_at,
      title: from === null ? "Applied" : `Moved from ${from} to ${to}`,
      toStageName: to,
      score: entry.overall_score === null ? null : formatListScore(entry.overall_score),
    };
    if (view === "limited") return base;

    const reason = clean(entry.reason);
    return {
      ...base,
      actor: actorLabel(entry.moved_by, actors),
      reason: reason === undefined ? undefined : (reasonLabels.get(reason) ?? reason),
      note: clean(entry.note),
      modelVersion: entry.model_version ? shortModelVersion(entry.model_version) : undefined,
    };
  });
}
