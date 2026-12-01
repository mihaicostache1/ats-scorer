import { mockApplications } from "./fixtures/applications";
import { mockPipelineStages } from "./fixtures/jobs";
import type { components } from "@/api/generated/schema";

type Application = components["schemas"]["ApplicationResponse"];

export const applicationsStore = [...mockApplications];

export function isShortlisted(application: Application) {
  const stage = mockPipelineStages.find((item) => item.id === application.stage_id);
  return (
    (application.status === "active" || application.status === "hired") &&
    stage !== undefined &&
    stage.org_id === application.org_id &&
    (stage.job_id === null || stage.job_id === application.job_id) &&
    ["screening", "interview", "offer", "hired"].includes(stage.stage_type)
  );
}

export function isShortlistedCandidate(id: string) {
  return applicationsStore.some((item) => item.candidate_id === id && isShortlisted(item));
}
