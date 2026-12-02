"use client";

import * as React from "react";
import { updateApplicationStage } from "@/api";
import { toast } from "@/components/ui/toast";
import {
  statusForStage,
  stageMoveError,
  type ApplicationResponse,
  type ApplicationStatus,
  type PipelineStage,
} from "./stage-meta";

export interface StageMove {
  applicationId: string;
  /** The candidate's name, for messages. */
  name: string;
  from: { id: string; name: string };
  to: PipelineStage;
  /** Rejection reason code (required for a rejected-type stage). */
  reason?: string;
  note?: string;
}

/** What a row shows while (and after) a move, until the server data catches up. */
export interface StageOverride {
  stageId: string;
  stageName: string;
  stageType: string;
  status: ApplicationStatus;
  rejectionReason: string | null;
}

/** A row's stage with any optimistic move applied. */
export function withOverride<T extends { stageId: string }>(
  row: T,
  override: StageOverride | undefined
): T | (T & StageOverride) {
  // Once the server reports the new stage, its data wins again.
  if (!override || override.stageId === row.stageId) return row;
  return { ...row, ...override };
}

/**
 * Moves applications between stages optimistically (F-16): the row shows the new stage at once, the
 * request runs, and a failure puts the row back and says why, in a toast and to screen readers.
 */
export function useStageMove({
  onMoved,
  onFailed,
}: {
  /** After the API confirms the move, e.g. to refetch lists and counts. */
  onMoved?: (move: StageMove, application: ApplicationResponse) => void;
  /** After a failed move has been rolled back, e.g. to undo optimistic counts. */
  onFailed?: (move: StageMove) => void;
} = {}) {
  const [overrides, setOverrides] = React.useState<Record<string, StageOverride>>({});
  const [pending, setPending] = React.useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = React.useState("");

  const move = React.useCallback(
    async (target: StageMove): Promise<boolean> => {
      const { applicationId: id, name, from, to } = target;
      setOverrides((prev) => ({
        ...prev,
        [id]: {
          stageId: to.id,
          stageName: to.name,
          stageType: to.stage_type,
          status: statusForStage(to.stage_type),
          rejectionReason: to.stage_type === "rejected" ? (target.reason ?? null) : null,
        },
      }));
      setPending((prev) => new Set(prev).add(id));

      let failure: string | null = null;
      let application: ApplicationResponse | null = null;
      try {
        const { data, error, response } = await updateApplicationStage(id, {
          stage_id: to.id,
          reason: target.reason ?? null,
          note: target.note?.trim() ? target.note.trim() : null,
        });
        if (data) application = data;
        else failure = stageMoveError(response.status, error, { name, from: from.name });
      } catch {
        failure = stageMoveError(null, null, { name, from: from.name });
      }

      setPending((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });

      if (failure !== null || application === null) {
        // Roll back: the row shows its stage from the server again.
        setOverrides((prev) => {
          const rest = { ...prev };
          delete rest[id];
          return rest;
        });
        const message = failure ?? "The stage could not be changed.";
        toast.error(message, `Couldn't move ${name} to ${to.name}`);
        setAnnouncement(`Couldn't move ${name} to ${to.name}. ${message}`);
        onFailed?.(target);
        return false;
      }

      setAnnouncement(`Moved ${name} to ${to.name}.`);
      onMoved?.(target, application);
      return true;
    },
    [onMoved, onFailed]
  );

  /** Polite live region that reads out each result; render it once on the page. */
  const announcer = (
    <p className="sr-only" role="status" aria-live="polite">
      {announcement}
    </p>
  );

  return { overrides, pending, move, announcer };
}
