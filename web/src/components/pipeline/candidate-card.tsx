"use client";

import * as React from "react";
import Link from "next/link";
import { useDraggable } from "@dnd-kit/core";
import { ChevronDown, GripVertical, Loader2, Lock } from "lucide-react";

import { HumanReviewBadge } from "@/components/decision-history/human-review-badge";
import { ScoreBand } from "@/components/scoring/band-badge";
import { scoreStatusLabel } from "@/components/scoring/score-breakdown";
import { isFinalStage, type PipelineStage } from "@/components/stages/stage-meta";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuHeader,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/session-provider";
import type { CardDragData } from "./announcements";
import type { BoardCard } from "./board-model";

/**
 * What a card shows, with no drag behaviour: the candidate, how they scored (advisory, in words
 * and a number) and when they applied. The board's cards and the drag overlay share it, so the
 * card you carry looks like the one you picked up.
 */
export function CardFace({
  card,
  href,
  leading,
  footer,
  className,
}: {
  card: BoardCard;
  /** The candidate's profile, for roles that may open it. */
  href?: string;
  leading?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-border bg-card/90 rounded-lg border p-3 shadow-sm transition-[opacity,box-shadow,border-color] duration-(--motion-fast)",
        className
      )}
    >
      <div className="flex items-start gap-1.5">
        {leading}
        <div className="min-w-0 flex-1 pt-1">
          <p className="text-foreground truncate text-[13.5px] font-medium">
            {href ? (
              <Link
                href={href}
                className="focus-visible:ring-ring rounded-sm hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {card.full_name}
              </Link>
            ) : (
              card.full_name
            )}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Applied {formatDate(card.applied_at)}
          </p>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {card.score !== null && card.band !== null ? (
          <ScoreBand score={card.score} band={card.band} />
        ) : (
          <span className="text-muted-foreground text-xs">{scoreStatusLabel(card.status)}</span>
        )}
        {card.human_only_assessment && <HumanReviewBadge />}
      </div>
      {footer}
    </div>
  );
}

/** The card that follows the pointer (or the keyboard) while it is carried. */
export function CardOverlay({ card, reducedMotion }: { card: BoardCard; reducedMotion: boolean }) {
  return (
    <div
      className={cn(
        "surface-overlay w-full cursor-grabbing rounded-lg",
        !reducedMotion && "scale-[1.02]"
      )}
    >
      <CardFace
        card={card}
        className="border-electric/40 bg-transparent shadow-none"
        leading={<GripVertical className="text-electric mt-1.5 size-4 shrink-0" aria-hidden />}
      />
    </div>
  );
}

/**
 * One candidate in a column. Admins and recruiters get a drag handle and a "Move" menu (the same
 * move without dragging, and without a pointer). Viewers, and cards in a final stage, get neither.
 */
export function BoardCardItem({
  card,
  stage,
  stages,
  pending,
  proposed,
  onMove,
}: {
  card: BoardCard;
  /** The stage the card is shown in now (a move in flight counts). */
  stage: PipelineStage;
  /** Every stage of the job, in order, for the menu. */
  stages: readonly PipelineStage[];
  pending: boolean;
  /** A rejection that is waiting for its reason. */
  proposed: boolean;
  onMove: (card: BoardCard, to: PipelineStage) => void;
}) {
  const { can } = useSession();
  const mayMove = can("application:move");
  const final = isFinalStage(stage.stage_type);
  const draggable = mayMove && !final;
  const busy = pending || proposed;

  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: card.application_id,
    data: { card, stage } satisfies CardDragData,
    disabled: !draggable || busy,
  });

  const handle = draggable && (
    <button
      type="button"
      ref={setActivatorNodeRef}
      aria-label={`Drag ${card.full_name}`}
      data-card-focus
      {...attributes}
      {...listeners}
      className={cn(
        "text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:ring-ring -ml-1 flex size-8 shrink-0 touch-none items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none max-sm:size-11",
        busy ? "cursor-progress opacity-60" : "cursor-grab active:cursor-grabbing"
      )}
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  );

  const targets = stages.filter((other) => other.id !== stage.id);
  const footer = (
    <>
      {draggable && (
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              aria-label={`Move ${card.full_name} to another stage`}
              data-card-focus={handle ? undefined : true}
              className={cn(
                buttonVariants({ variant: "outline", size: "xs" }),
                "max-sm:h-11 max-sm:px-3.5"
              )}
            >
              Move
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuHeader className="pb-1.5">
                <p className="text-muted-foreground text-xs">Move {card.full_name} to</p>
              </DropdownMenuHeader>
              {targets.map((target) => (
                <DropdownMenuItem key={target.id} onClick={() => onMove(card, target)}>
                  <span>
                    {target.name}
                    {target.stage_type === "rejected" && (
                      <>
                        <span aria-hidden>…</span>
                        <span className="sr-only"> (asks for a reason)</span>
                      </>
                    )}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {pending && (
            <Loader2 className="text-muted-foreground size-3.5 animate-spin" aria-hidden />
          )}
        </div>
      )}
      {mayMove && final && (
        <p className="text-muted-foreground mt-2.5 flex items-center gap-1 text-xs">
          <Lock className="size-3" aria-hidden />
          Final stage
          <span className="sr-only">: this candidate can&apos;t be moved</span>
        </p>
      )}
      {proposed && <p className="text-muted-foreground mt-2.5 text-xs">Waiting for a reason</p>}
    </>
  );

  return (
    <li
      ref={setNodeRef}
      data-card-id={card.application_id}
      aria-busy={pending || undefined}
      // A card in a final stage has no controls; this lets focus follow it there.
      tabIndex={-1}
      className={cn(
        "focus-visible:ring-ring list-none rounded-lg outline-none focus-visible:ring-2",
        isDragging && "opacity-40"
      )}
    >
      <CardFace
        card={card}
        href={can("candidate:read") ? `/candidates/${card.candidate_id}` : undefined}
        leading={handle || undefined}
        footer={footer}
        className={cn(
          draggable && !busy && "hover:border-border-strong",
          proposed && "border-dashed opacity-80"
        )}
      />
    </li>
  );
}
