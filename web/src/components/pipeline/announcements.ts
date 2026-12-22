import type { Announcements, DataRef } from "@dnd-kit/core";
import type { PipelineStage } from "@/components/stages/stage-meta";
import type { BoardCard } from "./board-model";

/** What a draggable card tells dnd-kit about itself, so announcements can name it. */
export interface CardDragData {
  card: BoardCard;
  /** The stage it was in when it was picked up. */
  stage: PipelineStage;
}

/** What a column tells dnd-kit about itself. */
export interface ColumnDropData {
  stage: PipelineStage;
}

type Ref = DataRef | null | undefined;

const dragged = (ref: Ref) => ref?.current as CardDragData | undefined;
const target = (ref: Ref) => ref?.current as ColumnDropData | undefined;

/** Read out when someone focuses a drag handle (dnd-kit adds it as the handle's description). */
export const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "To pick up this candidate, press Space or Enter. Press the left or right arrow key to choose a stage, then Space or Enter to drop. Press Escape to cancel. The Move button on the card does the same without dragging.",
};

/**
 * dnd-kit's live region for a drag: names the candidate and the stages, never "draggable item 3".
 * What the API said about the move is announced separately, by `useStageMove`.
 *
 * Make one per board. dnd-kit reports "over the stage it started in" the instant a card is picked
 * up, which would replace "Picked up…" before a screen reader had read it, so that first echo is
 * skipped; the same words later (the card came back) are still announced.
 */
export function createBoardAnnouncements(): Announcements {
  let justPickedUp = false;
  return {
    ...announcements,
    onDragStart(event) {
      justPickedUp = true;
      return announcements.onDragStart?.(event);
    },
    onDragOver(event) {
      const echo = justPickedUp;
      justPickedUp = false;
      const data = dragged(event.active.data);
      const stage = target(event.over?.data)?.stage;
      if (echo && data && stage && stage.id === data.stage.id) return undefined;
      return announcements.onDragOver?.(event);
    },
    onDragEnd(event) {
      justPickedUp = false;
      return announcements.onDragEnd?.(event);
    },
    onDragCancel(event) {
      justPickedUp = false;
      return announcements.onDragCancel?.(event);
    },
  };
}

const announcements: Announcements = {
  onDragStart({ active }) {
    const data = dragged(active.data);
    if (!data) return undefined;
    return `Picked up ${data.card.full_name}, in ${data.stage.name}. Press the left or right arrow key to choose a stage.`;
  },
  onDragOver({ active, over }) {
    const data = dragged(active.data);
    if (!data) return undefined;
    const stage = target(over?.data)?.stage;
    if (!stage) return `${data.card.full_name} is not over a stage.`;
    return stage.id === data.stage.id
      ? `${data.card.full_name} is over ${stage.name}, where it started.`
      : `${data.card.full_name} is over ${stage.name}.`;
  },
  onDragEnd({ active, over }) {
    const data = dragged(active.data);
    if (!data) return undefined;
    const stage = target(over?.data)?.stage;
    if (!stage || stage.id === data.stage.id) {
      return `${data.card.full_name} stays in ${data.stage.name}.`;
    }
    return stage.stage_type === "rejected"
      ? `Dropped ${data.card.full_name} on ${stage.name}. Choose a reason to reject them.`
      : `Dropped ${data.card.full_name} on ${stage.name}.`;
  },
  onDragCancel({ active }) {
    const data = dragged(active.data);
    if (!data) return undefined;
    return `Cancelled. ${data.card.full_name} stays in ${data.stage.name}.`;
  },
};
