import type { RankedCandidate } from "@/components/ranking/use-ranked-candidates";
import { withOverride, type StageOverride } from "@/components/stages/use-stage-move";
import type { PipelineStage } from "@/components/stages/stage-meta";

/** A card is one application as the ranked and shortlist endpoints describe it. */
export type BoardCard = RankedCandidate;

/**
 * The stages a viewer may see: the same four the shortlist endpoint returns (US-13). Applied and
 * Rejected stay out, so a hiring manager never sees the whole applicant list.
 */
export const SHORTLIST_STAGE_TYPES: readonly string[] = [
  "screening",
  "interview",
  "offer",
  "hired",
];

/** A rejection the person hasn't given a reason for yet: shown in Rejected, not sent. */
export interface Proposal {
  card: BoardCard;
  to: PipelineStage;
}

/** The stage a card is shown in: a proposed rejection, else its optimistic move, else the server's. */
export function effectiveStageId(
  card: BoardCard,
  overrides: Readonly<Record<string, StageOverride>>,
  proposal: Proposal | null
): string {
  if (proposal && proposal.card.application_id === card.application_id) return proposal.to.id;
  return withOverride({ stageId: card.stage_id }, overrides[card.application_id]).stageId;
}

export interface Arranged {
  /** What each column shows, in order: cards that just arrived first, then the loaded ones. */
  cards: Record<string, BoardCard[]>;
  /** How far each column's server total is off because of moves the server hasn't confirmed. */
  delta: Record<string, number>;
}

/**
 * Puts every loaded card in its column. A card can be in two columns' data at once (the old copy
 * in the stage it left, the fresh one in the stage it joined) and must show once, in the stage it
 * is in now. `delta` corrects each column's total for moves in flight, so a header count follows
 * a card at once and then agrees with the server when it catches up.
 */
export function arrange(
  stages: readonly PipelineStage[],
  loaded: Readonly<Record<string, readonly BoardCard[]>>,
  effective: (card: BoardCard) => string
): Arranged {
  const onBoard = new Set(stages.map((stage) => stage.id));

  // One copy per application, preferring the copy that agrees with where the card is now.
  const chosen = new Map<string, BoardCard>();
  for (const stage of stages) {
    for (const card of loaded[stage.id] ?? []) {
      const kept = chosen.get(card.application_id);
      const here = effective(card);
      if (!kept || (card.stage_id === here && kept.stage_id !== here)) {
        chosen.set(card.application_id, card);
      }
    }
  }

  const own: Record<string, BoardCard[]> = {};
  const arrivals: Record<string, BoardCard[]> = {};
  const delta: Record<string, number> = {};
  for (const stage of stages) {
    own[stage.id] = [];
    arrivals[stage.id] = [];
    delta[stage.id] = 0;
  }
  for (const card of chosen.values()) {
    const at = effective(card);
    if (!onBoard.has(at)) continue;
    if (card.stage_id === at) own[at].push(card);
    else arrivals[at].push(card);
  }
  // Cards that left a column are still in its loaded data: they count as departures.
  for (const stage of stages) {
    const departed = (loaded[stage.id] ?? []).filter((card) => effective(card) !== stage.id).length;
    delta[stage.id] = arrivals[stage.id].length - departed;
  }

  const cards: Record<string, BoardCard[]> = {};
  for (const stage of stages) cards[stage.id] = [...arrivals[stage.id], ...own[stage.id]];
  return { cards, delta };
}
