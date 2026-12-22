"use client";

import * as React from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type ClientRect,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { Briefcase, Info } from "lucide-react";

import { getJobStages } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { NotFoundState } from "@/components/common/not-found-state";
import { useJob } from "@/components/jobs/use-job";
import { PageHeader } from "@/components/layout/page-header";
import { RejectionDialog } from "@/components/stages/rejection-dialog";
import { canMove, sortStages, type PipelineStage } from "@/components/stages/stage-meta";
import { useStageMove } from "@/components/stages/use-stage-move";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { useSession } from "@/providers/session-provider";
import {
  SCREEN_READER_INSTRUCTIONS,
  createBoardAnnouncements,
  type CardDragData,
  type ColumnDropData,
} from "./announcements";
import { BoardColumn, COLUMN_MIN_HEIGHT } from "./board-column";
import { arrange, effectiveStageId, type BoardCard, type Proposal } from "./board-model";
import { BoardCardItem, CardOverlay } from "./candidate-card";
import { useBoardData, visibleStages } from "./use-board-data";

/**
 * Arrow keys move a carried card to the next column, not 25 pixels. The sensor hands the result to
 * the same collision detection a pointer uses, so the card lands in the column it is over.
 */
const columnCoordinates: KeyboardCoordinateGetter = (
  event,
  { context: { active, droppableRects, droppableContainers, collisionRect } }
) => {
  if (event.code !== "ArrowRight" && event.code !== "ArrowLeft") return undefined;
  event.preventDefault();
  if (!active || !collisionRect) return undefined;

  const columns = droppableContainers
    .getEnabled()
    .map((container) => ({ id: container.id, rect: droppableRects.get(container.id) }))
    .filter((column): column is { id: UniqueIdentifier; rect: ClientRect } => !!column.rect)
    .sort((a, b) => a.rect.left - b.rect.left);
  if (columns.length === 0) return undefined;

  const middle = collisionRect.left + collisionRect.width / 2;
  const inside = columns.findIndex(
    (column) => middle >= column.rect.left && middle <= column.rect.right
  );
  const current =
    inside !== -1
      ? inside
      : columns.reduce(
          (best, column, index) =>
            Math.abs(middle - (column.rect.left + column.rect.width / 2)) <
            Math.abs(middle - (columns[best].rect.left + columns[best].rect.width / 2))
              ? index
              : best,
          0
        );
  const next = columns[current + (event.code === "ArrowRight" ? 1 : -1)];
  if (!next) return undefined;

  const top = Math.min(
    Math.max(collisionRect.top, next.rect.top),
    Math.max(next.rect.top, next.rect.bottom - collisionRect.height)
  );
  return { x: next.rect.left + (next.rect.width - collisionRect.width) / 2, y: top };
};

/** What the pointer is over, if anything; otherwise the column the card covers most. */
const collisions: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  return within.length > 0 ? within : rectIntersection(args);
};

/**
 * Puts focus back on a card after it has changed columns (it is a new element there, so the browser
 * drops focus), once any dialog has finished closing: its focus trap would take it back.
 */
function focusCardWhenReady(applicationId: string) {
  let frames = 0;
  const attempt = () => {
    const card = document.querySelector<HTMLElement>(
      `[data-card-id="${CSS.escape(applicationId)}"]`
    );
    const control = card?.querySelector<HTMLElement>("[data-card-focus]") ?? card;
    if (control && !document.querySelector('[role="dialog"]')) {
      control.focus();
      return;
    }
    if (frames++ < 90) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}

export function PipelineBoardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading pipeline">
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-9 w-48 max-w-full" />
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className={`w-68 shrink-0 rounded-xl ${COLUMN_MIN_HEIGHT}`} />
        ))}
      </div>
    </div>
  );
}

/**
 * F-31: a job's pipeline as a board, one column per stage. Moving a card uses the same hook, API
 * and rules as the stage select (F-16, B-20): the card moves at once, a failure puts it back and
 * says why, Rejected asks for a reason first, and Hired and Rejected are final. Admins and
 * recruiters can drag a card by its handle or use its Move menu; viewers see a read-only board of
 * the shortlist stages (US-13).
 */
export function PipelineBoard({ jobId }: { jobId: string }) {
  const { can } = useSession();
  const mayMove = can("application:move");
  // The full applicant list belongs to admins and recruiters; a viewer gets the shortlist (US-13).
  const mode = can("candidate:read") ? "full" : "shortlist";
  const reducedMotion = useReducedMotion();

  const { state: jobState } = useJob(jobId);
  const jobTitle = jobState.phase === "success" ? jobState.job.title : undefined;

  const loadStages = React.useCallback(
    async () => sortStages(unwrap(await getJobStages(jobId))),
    [jobId]
  );
  const { state: stagesState, refetch: refetchStages } = useResource(loadStages);
  const allStages = React.useMemo(
    () => (stagesState.phase === "success" ? stagesState.data : []),
    [stagesState]
  );
  const stages = React.useMemo(() => visibleStages(allStages, mode), [allStages, mode]);
  const stageById = React.useMemo(
    () => new Map(allStages.map((stage) => [stage.id, stage])),
    [allStages]
  );

  const data = useBoardData({ jobId, stages, mode });
  const { refetch } = data;
  const { overrides, pending, move, announcer } = useStageMove({
    onMoved: (done) => refetch([done.from.id, done.to.id]),
  });

  // A rejection waits here, shown in Rejected, until a reason is given or it is cancelled.
  const [proposal, setProposal] = React.useState<Proposal | null>(null);
  // The dialog keeps its title while it fades out, after `proposal` is already cleared.
  const [dialogName, setDialogName] = React.useState("");
  const effective = React.useCallback(
    (card: BoardCard) => effectiveStageId(card, overrides, proposal),
    [overrides, proposal]
  );

  const loaded: Record<string, BoardCard[]> = {};
  for (const stage of stages) {
    const column = data.columns[stage.id];
    loaded[stage.id] = column?.phase === "ready" ? column.cards : [];
  }
  const { cards, delta } = arrange(stages, loaded, effective);

  // Focus follows a card that changed columns.
  const focusAfter = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (focusAfter.current) {
      focusCardWhenReady(focusAfter.current);
      focusAfter.current = null;
    }
  });

  /** Dragging and the Move menu both end here, so they follow the same rules. */
  const requestMove = React.useCallback(
    (card: BoardCard, to: PipelineStage) => {
      const from = stageById.get(effective(card));
      if (!from || from.id === to.id) return;
      if (!canMove(from.stage_type, null)) {
        toast.info(`${card.full_name} is in ${from.name}, a final stage, so they can't be moved.`);
        return;
      }
      if (pending.has(card.application_id)) return;
      if (to.stage_type === "rejected") {
        setDialogName(card.full_name);
        setProposal({ card, to });
        return;
      }
      focusAfter.current = card.application_id;
      void move({
        applicationId: card.application_id,
        name: card.full_name,
        from: { id: from.id, name: from.name },
        to,
      });
    },
    [stageById, effective, pending, move]
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnCoordinates })
  );
  const announcements = React.useMemo(() => createBoardAnnouncements(), []);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const activeCard = activeId
    ? (Object.values(cards)
        .flat()
        .find((card) => card.application_id === activeId) ?? null)
    : null;

  const onDragStart = ({ active }: DragStartEvent) => setActiveId(String(active.id));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    const dragged = active.data.current as CardDragData | undefined;
    const to = (over?.data.current as ColumnDropData | undefined)?.stage;
    if (dragged && to) requestMove(dragged.card, to);
  };

  const header = (
    <PageHeader
      back={{ href: `/jobs/${jobId}`, label: "Back to job", text: jobTitle ?? "Job" }}
      title="Pipeline"
      meta={jobTitle ? <span className="text-muted-foreground text-[13px]">{jobTitle}</span> : null}
    />
  );

  if (jobState.phase === "error" && jobState.notFound) {
    return (
      <div className="space-y-6">
        {header}
        <NotFoundState
          within="section"
          icon={Briefcase}
          title="Job not found"
          backHref="/jobs"
          backLabel="Back to jobs"
        />
      </div>
    );
  }
  if (stagesState.phase === "loading" || jobState.phase === "loading") {
    return <PipelineBoardSkeleton />;
  }
  if (stagesState.phase === "error") {
    return (
      <div className="space-y-6">
        {header}
        {stagesState.notFound ? (
          <NotFoundState
            within="section"
            icon={Briefcase}
            title="Job not found"
            backHref="/jobs"
            backLabel="Back to jobs"
          />
        ) : (
          <ErrorState
            title="Couldn't load the pipeline"
            description="Something went wrong while fetching this job's stages."
            error={stagesState.error}
            onRetry={refetchStages}
          />
        )}
      </div>
    );
  }
  if (data.failure !== null) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState
          title="Couldn't load the pipeline"
          description="Something went wrong while fetching this job's candidates."
          error={data.failure}
          onRetry={() => data.retry("")}
        />
      </div>
    );
  }
  if (stages.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          icon={Briefcase}
          title="No stages to show"
          description="This job has no pipeline stages you can see."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {mode === "shortlist" ? (
        <p className="text-muted-foreground flex items-start gap-2 text-[13px]">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This board shows shortlisted candidates only, and you can&apos;t change it.
            {data.partial && " It shows the first 500."}
          </span>
        </p>
      ) : (
        <p className="text-muted-foreground flex items-start gap-2 text-[13px]">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Scores are advisory: you decide where each candidate goes.
            {mayMove &&
              " Drag by the handle, or use Move. With a keyboard, press Space on the handle, the left and right arrow keys to choose a stage, then Space to drop."}
          </span>
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisions}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
        accessibility={{
          announcements,
          screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
        }}
      >
        <div
          role="region"
          aria-label="Pipeline board"
          // The scroll padding keeps snapping from eating the page margin; the top padding leaves room
          // for a column's drop ring, which a scroll container would otherwise clip.
          className="-mx-4 -mt-1 flex snap-x scroll-px-4 items-stretch gap-4 overflow-x-auto px-4 pt-1 pb-4 [--card-width:17rem] sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-8 lg:scroll-px-8 lg:px-8"
        >
          {stages.map((stage) => {
            const view = data.columns[stage.id] ?? { phase: "loading" as const };
            const inColumn = cards[stage.id] ?? [];
            return (
              <BoardColumn
                key={stage.id}
                stage={stage}
                view={view}
                count={view.phase === "ready" ? Math.max(0, view.total + delta[stage.id]) : null}
                canDrop={mayMove}
                empty={inColumn.length === 0}
                onRetry={() => data.retry(stage.id)}
                onLoadMore={() => void data.loadMore(stage.id)}
              >
                {inColumn.map((card) => (
                  <BoardCardItem
                    key={card.application_id}
                    card={card}
                    stage={stage}
                    stages={allStages}
                    pending={pending.has(card.application_id)}
                    proposed={proposal?.card.application_id === card.application_id}
                    onMove={requestMove}
                  />
                ))}
              </BoardColumn>
            );
          })}
        </div>
        <DragOverlay
          dropAnimation={
            reducedMotion ? null : { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          }
        >
          {activeCard ? <CardOverlay card={activeCard} reducedMotion={reducedMotion} /> : null}
        </DragOverlay>
      </DndContext>

      {announcer}

      {mayMove && (
        <RejectionDialog
          open={proposal !== null}
          onOpenChange={(open) => {
            if (open || !proposal) return;
            // Cancelled (or about to be confirmed: the move below replaces this in the same render).
            focusAfter.current = proposal.card.application_id;
            setProposal(null);
          }}
          candidateName={dialogName}
          jobTitle={jobTitle}
          onConfirm={(input) => {
            if (!proposal) return;
            // Where the card is now, which an earlier move may have changed since the server's copy.
            const from = stageById.get(effectiveStageId(proposal.card, overrides, null));
            void move({
              applicationId: proposal.card.application_id,
              name: proposal.card.full_name,
              from: { id: from?.id ?? proposal.card.stage_id, name: from?.name ?? "" },
              to: proposal.to,
              reason: input.reason,
              note: input.note,
            });
          }}
        />
      )}
    </div>
  );
}
