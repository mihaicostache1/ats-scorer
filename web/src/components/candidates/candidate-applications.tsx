"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import {
  getApplicationScore,
  getJob,
  getJobStages,
  listApplications,
  listRejectionReasons,
} from "@/api";
import type { components } from "@/api/generated/schema";
import { Can } from "@/components/auth/can";
import type { RejectionInput } from "@/components/stages/rejection-dialog";
import { sortStages, type PipelineStage } from "@/components/stages/stage-meta";
import { StageSelect } from "@/components/stages/stage-select";
import { useStageMove, withOverride } from "@/components/stages/use-stage-move";
import { ScoreBand } from "@/components/scoring/band-badge";
import {
  hasScoreDetail,
  scoreStatusLabel,
  ScoreValue,
  type ScoreResponse,
} from "@/components/scoring/score-breakdown";
import { ScoreExplanationPanel } from "@/components/scoring/score-explanation-panel";
import { HumanReviewBadge } from "@/components/decision-history/human-review-badge";
import { HumanReviewToggle } from "@/components/decision-history/human-review-toggle";
import { ScoringInfoLink } from "@/components/scoring-info/scoring-info-link";
import { Badge, StatusDot, type BadgeProps } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { staggerStyle } from "@/lib/motion";
import { ProfileSection, SectionBody, SectionEmpty } from "./profile-section";
import { unwrap, useResource } from "./use-resource";

type ApplicationStatus = components["schemas"]["ApplicationResponse"]["status"];

const STATUS_BADGE: Record<ApplicationStatus, { label: string; variant: BadgeProps["variant"] }> = {
  active: { label: "Active", variant: "secondary" },
  hired: { label: "Hired", variant: "success" },
  rejected: { label: "Rejected", variant: "destructive" },
  withdrawn: { label: "Withdrawn", variant: "outline" },
};

/** Rejection reason code → label, for "Reason: …" (B-20 stores the code). */
async function loadReasonLabels(): Promise<Map<string, string>> {
  const reasons = unwrap(await listRejectionReasons());
  return new Map(reasons.map((reason) => [reason.code, reason.label]));
}

/** The most applications shown; the profile does not page them. */
const MAX_APPLICATIONS = 100;

export interface ApplicationRow {
  id: string;
  jobId: string;
  /** `null` when the job could not be loaded. */
  jobTitle: string | null;
  stageId: string;
  /** `null` when the stage could not be resolved. */
  stageName: string | null;
  /** `null` when the stage could not be resolved. */
  stageType: string | null;
  /** The job's stages in pipeline order (empty when they couldn't be loaded). */
  stages: PipelineStage[];
  status: ApplicationStatus;
  rejectionReason: string | null;
  appliedAt: string;
  /**
   * The job-specific score record (B-19): a result with its explanation, or a status such as
   * pending or needs manual review. `null` when it couldn't be loaded.
   */
  score: ScoreResponse | null;
  /** F-25 (B-30): the candidate asked for a person, not the score, to assess them. */
  humanReviewRequested: boolean;
  humanReviewRecordedAt: string | null;
}

/** A missing score is normal (not computed yet), so any failure here just means "no score". */
async function loadScore(applicationId: string): Promise<ScoreResponse | null> {
  try {
    const result = await getApplicationScore(applicationId);
    return result.data ?? null;
  } catch {
    return null;
  }
}

/** Applications carry only ids, so look up each distinct job's title and stage names. */
export async function loadApplicationRows(candidateId: string): Promise<ApplicationRow[]> {
  const { items } = unwrap(
    await listApplications({ candidate_id: candidateId, per_page: MAX_APPLICATIONS })
  );

  const jobIds = [...new Set(items.map((a) => a.job_id))];
  const scores = new Map<string, ScoreResponse | null>();
  const scoreLoads = Promise.all(items.map(async (a) => scores.set(a.id, await loadScore(a.id))));
  const jobs = new Map<string, { title: string | null; stages: PipelineStage[] }>();
  await Promise.all(
    jobIds.map(async (id) => {
      // A job that can't be loaded shouldn't hide the application itself.
      const [job, stages] = await Promise.all([
        getJob(id).then(
          (r) => r.data ?? null,
          () => null
        ),
        getJobStages(id).then(
          (r) => r.data ?? [],
          () => []
        ),
      ]);
      jobs.set(id, { title: job?.title ?? null, stages: sortStages(stages) });
    })
  );

  await scoreLoads;
  return items.map((a) => {
    const job = jobs.get(a.job_id);
    const stage = job?.stages.find((s) => s.id === a.stage_id);
    return {
      id: a.id,
      jobId: a.job_id,
      jobTitle: job?.title ?? null,
      stageId: a.stage_id,
      stageName: stage?.name ?? null,
      stageType: stage?.stage_type ?? null,
      stages: job?.stages ?? [],
      status: a.status,
      rejectionReason: a.rejection_reason,
      appliedAt: a.applied_at,
      score: scores.get(a.id) ?? null,
      humanReviewRequested: a.human_only_assessment,
      humanReviewRecordedAt: a.human_only_recorded_at ?? null,
    };
  });
}

function ApplicationItem({
  row,
  index,
  candidateName,
  pending,
  reasonLabel,
  onExplain,
  onMove,
}: {
  row: ApplicationRow;
  index: number;
  candidateName: string;
  pending: boolean;
  reasonLabel: string | null;
  onExplain: (row: ApplicationRow) => void;
  onMove: (to: PipelineStage, input?: RejectionInput) => void;
}) {
  const status = STATUS_BADGE[row.status];
  // The flag changes on this row without reloading the profile: keep the API's answer.
  const [requested, setRequested] = React.useState(row.humanReviewRequested);
  const [seen, setSeen] = React.useState(row.humanReviewRequested);
  if (row.humanReviewRequested !== seen) {
    setSeen(row.humanReviewRequested);
    setRequested(row.humanReviewRequested);
  }
  return (
    <li style={staggerStyle(index)} className="animate-row-in py-4 first:pt-0 last:pb-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3">
        <div className="min-w-0">
          {row.jobTitle ? (
            <Link
              href={`/jobs/${row.jobId}`}
              className="text-foreground focus-visible:ring-ring rounded-sm text-[14px] font-medium hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
            >
              {row.jobTitle}
            </Link>
          ) : (
            <span className="text-muted-foreground text-[14px] font-medium">Unknown job</span>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {row.stageName ? (
              <StageSelect
                label={`Stage for ${row.jobTitle ?? "this job"}`}
                candidateName={candidateName}
                jobTitle={row.jobTitle}
                stageId={row.stageId}
                stageName={row.stageName}
                stageType={row.stageType}
                status={row.status}
                stages={row.stages}
                pending={pending}
                reasonLabel={reasonLabel}
                onMove={onMove}
                className="min-w-[10rem]"
              />
            ) : (
              <Badge variant="outline">
                <span className="sr-only">Stage: </span>
                Unknown stage
              </Badge>
            )}
            <Badge variant={status.variant}>
              <StatusDot />
              <span className="sr-only">Status: </span>
              {status.label}
            </Badge>
            {requested && (
              <HumanReviewBadge
                detail={
                  row.humanReviewRecordedAt
                    ? `Recorded ${formatDate(row.humanReviewRecordedAt)}`
                    : undefined
                }
              />
            )}
            <span className="text-muted-foreground text-xs">
              Applied {formatDate(row.appliedAt)}
            </span>
          </div>
          <div className="mt-2.5 empty:hidden">
            <HumanReviewToggle
              applicationId={row.id}
              candidateName={candidateName}
              requested={requested}
              onChanged={(application) => setRequested(application.human_only_assessment)}
            />
          </div>
          {row.rejectionReason && (
            <p className="text-muted-foreground mt-1.5 text-xs">
              Reason: {reasonLabel ?? row.rejectionReason}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-muted-foreground text-eyebrow-sm inline-flex items-center gap-1.5">
            Match
            {hasScoreDetail(row.score) && <ScoringInfoLink compact />}
          </span>
          {hasScoreDetail(row.score) ? (
            row.score.band ? (
              <ScoreBand score={row.score.score} band={row.score.band} />
            ) : (
              <ScoreValue value={row.score.score} />
            )
          ) : (
            <span className="text-muted-foreground text-xs">
              {scoreStatusLabel(row.score?.status)}
            </span>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {hasScoreDetail(row.score) && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`Why this score${row.jobTitle ? `: ${row.jobTitle}` : ""}`}
            onClick={() => onExplain(row)}
            className="text-link focus-visible:ring-ring inline-flex items-center gap-1 rounded-sm text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            Why this score
            <ChevronRight aria-hidden="true" className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Decision history${row.jobTitle ? `: ${row.jobTitle}` : ""}`}
          onClick={() => onExplain(row)}
          className="text-link focus-visible:ring-ring inline-flex items-center gap-1 rounded-sm text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
        >
          Decision history
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

export function CandidateApplications({
  candidateId,
  candidateName,
}: {
  candidateId: string;
  candidateName?: string;
}) {
  const load = React.useCallback(() => loadApplicationRows(candidateId), [candidateId]);
  const { state, refetch } = useResource(load);
  // The application whose score explanation (F-15) is open.
  const [explaining, setExplaining] = React.useState<ApplicationRow | null>(null);

  // F-16: stage moves. Confirmed moves are kept from the API's answer, so no reload is needed.
  const [confirmed, setConfirmed] = React.useState<Record<string, Partial<ApplicationRow>>>({});
  const { state: reasons } = useResource(loadReasonLabels);
  const reasonLabel = (code: string | null) =>
    code && reasons.phase === "success" ? (reasons.data.get(code) ?? null) : null;
  const { overrides, pending, move, announcer } = useStageMove({
    onMoved: (moved, application) =>
      setConfirmed((prev) => ({
        ...prev,
        [application.id]: {
          stageId: application.stage_id,
          stageName: moved.to.name,
          stageType: moved.to.stage_type,
          status: application.status,
          rejectionReason: application.rejection_reason,
        },
      })),
  });
  const display = (row: ApplicationRow): ApplicationRow => {
    const current = { ...row, ...confirmed[row.id] };
    return withOverride(current, overrides[row.id]);
  };
  const name = candidateName ?? "this candidate";

  return (
    <ProfileSection
      id="applications"
      title="Applications"
      description="Each job this candidate applied to, their stage, and how they match that job."
    >
      <SectionBody state={state} label="applications" onRetry={refetch}>
        {(rows) =>
          rows.length === 0 ? (
            <SectionEmpty>Not applied to any job yet.</SectionEmpty>
          ) : (
            <ul className="divide-border divide-y">
              {rows.map((original, index) => {
                const row = display(original);
                return (
                  <ApplicationItem
                    key={row.id}
                    row={row}
                    index={index}
                    candidateName={name}
                    pending={pending.has(row.id)}
                    reasonLabel={reasonLabel(row.rejectionReason)}
                    onExplain={setExplaining}
                    onMove={(to, input) =>
                      void move({
                        applicationId: row.id,
                        name,
                        from: { id: row.stageId, name: row.stageName ?? "its stage" },
                        to,
                        reason: input?.reason,
                        note: input?.note,
                      })
                    }
                  />
                );
              })}
            </ul>
          )
        }
      </SectionBody>
      {announcer}
      <ScoreExplanationPanel
        applicationId={explaining?.id ?? null}
        onClose={() => setExplaining(null)}
        candidateName={candidateName}
        jobTitle={explaining?.jobTitle}
        initialScore={explaining?.score}
        actions={
          explaining && (
            <Can action="candidate:read">
              <Link
                href={`/jobs/${explaining.jobId}/candidates`}
                className={buttonVariants({ variant: "outline" })}
              >
                Open ranked list
              </Link>
            </Can>
          )
        }
      />
    </ProfileSection>
  );
}
