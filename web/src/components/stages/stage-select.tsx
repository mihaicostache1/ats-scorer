"use client";

import * as React from "react";
import { Loader2, Lock } from "lucide-react";

import { Can } from "@/components/auth/can";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { RejectionDialog, type RejectionInput } from "./rejection-dialog";
import { canMove, type ApplicationStatus, type PipelineStage } from "./stage-meta";

/** Read-only stage, for viewers and for final stages. */
export function StageBadge({
  stageName,
  locked = false,
  reasonLabel,
  className,
}: {
  stageName: string;
  locked?: boolean;
  reasonLabel?: string | null;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("whitespace-nowrap", className)}
      title={reasonLabel ? `Reason: ${reasonLabel}` : undefined}
    >
      {locked && <Lock className="size-3" aria-hidden="true" />}
      <span className="sr-only">Stage: </span>
      {stageName}
      {locked && <span className="sr-only">, a final stage that can&apos;t be changed</span>}
      {reasonLabel && <span className="sr-only">. Reason: {reasonLabel}</span>}
    </Badge>
  );
}

/**
 * F-16: an application's stage, changeable in place by admins and recruiters. Viewers see a badge.
 * Hired and Rejected are final (B-20), so they show locked. Choosing Rejected asks for a reason
 * first; any other stage moves at once (optimistically, through `onMove`).
 */
export function StageSelect({
  candidateName,
  jobTitle,
  stageId,
  stageName,
  stageType,
  status,
  stages,
  pending = false,
  reasonLabel,
  onMove,
  label,
  className,
}: {
  /** The select's accessible name; defaults to "Stage for {candidate}". */
  label?: string;
  candidateName: string;
  jobTitle?: string | null;
  stageId: string;
  stageName: string;
  stageType: string | null;
  status: ApplicationStatus | null;
  /** The job's stages in pipeline order; empty while they load. */
  stages: readonly PipelineStage[];
  pending?: boolean;
  /** The rejection reason's label, shown on a rejected stage. */
  reasonLabel?: string | null;
  onMove: (to: PipelineStage, input?: RejectionInput) => void;
  className?: string;
}) {
  const [rejecting, setRejecting] = React.useState<PipelineStage | null>(null);
  const badge = <StageBadge stageName={stageName} reasonLabel={reasonLabel} />;

  if (!canMove(stageType, status)) {
    return <StageBadge stageName={stageName} locked reasonLabel={reasonLabel} />;
  }

  return (
    <Can action="application:move" fallback={badge}>
      <div className={cn("flex min-w-[9.5rem] items-center gap-2", className)}>
        <Select
          aria-label={label ?? `Stage for ${candidateName}`}
          value={stageId}
          disabled={pending || stages.length === 0}
          aria-busy={pending || undefined}
          onChange={(event) => {
            const target = stages.find((stage) => stage.id === event.target.value);
            if (!target || target.id === stageId) return;
            if (target.stage_type === "rejected") setRejecting(target);
            else onMove(target);
          }}
          className="h-8 text-[13px]"
        >
          {/* Keeps the current stage selectable while the job's stages load. */}
          {stages.length === 0 && <option value={stageId}>{stageName}</option>}
          {stages.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.name}
            </option>
          ))}
        </Select>
        {pending && (
          <Loader2 className="text-muted-foreground size-3.5 shrink-0 animate-spin" aria-hidden />
        )}
      </div>
      <RejectionDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
        candidateName={candidateName}
        jobTitle={jobTitle}
        onConfirm={(input) => {
          if (rejecting) onMove(rejecting, input);
        }}
      />
    </Can>
  );
}
