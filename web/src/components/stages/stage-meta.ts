import type { components } from "@/api/generated/schema";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";

export type PipelineStage = components["schemas"]["PipelineStageResponse"];
export type RejectionReason = components["schemas"]["RejectionReason"];
export type ApplicationResponse = components["schemas"]["ApplicationResponse"];
export type ApplicationStatus = ApplicationResponse["status"];

/** The stages in pipeline order. */
export function sortStages(stages: readonly PipelineStage[]): PipelineStage[] {
  return [...stages].sort((a, b) => a.stage_order - b.stage_order);
}

/**
 * Hired and Rejected are final (B-20): the API answers 409 to any move out of them, and a
 * withdrawn application can't move either. The UI shows these as locked instead of offering a
 * dropdown that can only fail.
 */
export function isFinalStage(stageType: string | null | undefined): boolean {
  return stageType === "hired" || stageType === "rejected";
}

export function canMove(stageType: string | null | undefined, status: ApplicationStatus | null) {
  return !isFinalStage(stageType) && (status === null || status === "active");
}

/** The application status a stage implies, as the API sets it. */
export function statusForStage(stageType: string): ApplicationStatus {
  if (stageType === "hired") return "hired";
  if (stageType === "rejected") return "rejected";
  return "active";
}

/** One clear sentence for a failed move. `status` is null when the API could not be reached. */
export function stageMoveError(
  status: number | null,
  error: unknown,
  { name, from }: { name: string; from: string }
): string {
  if (status === null) return NETWORK_ERROR_MESSAGE;
  switch (status) {
    case 409:
      return `${name} can't be moved from ${from}. Hired and Rejected are final, and withdrawn applications can't change stage.`;
    case 403:
      return "You don't have permission to move candidates between stages.";
    case 404:
      return "This application or stage no longer exists. Refresh the page and try again.";
    default:
      return parseApiFailure(error, status).message;
  }
}
