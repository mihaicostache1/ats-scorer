/**
 * Typed operation helpers built on top of `apiClient`.
 *
 * Each helper returns the full `{ data, error, response }` tuple from
 * openapi-fetch so callers can handle errors explicitly.
 *
 * Import from here instead of reaching into `@/api/client` directly.
 */

import { apiClient } from "@/api/client";
import type { components, operations } from "@/api/generated/schema";

// ─── Auth ─────────────────────────────────────────────────────────────────────
// Sessions are httpOnly cookies set by the API; none of these return a token.

export function register(body: components["schemas"]["RegisterRequest"]) {
  return apiClient.POST("/auth/register", { body });
}

export function login(body: components["schemas"]["LoginRequest"]) {
  return apiClient.POST("/auth/login", { body });
}

export function refreshSession() {
  return apiClient.POST("/auth/refresh");
}

export function logout() {
  return apiClient.POST("/auth/logout");
}

export function getCurrentUser() {
  return apiClient.GET("/auth/me");
}

/** Public: redeems a single-use invitation. Creates the account but does not sign anyone in. */
export function acceptInvitation(body: components["schemas"]["AcceptInvitationRequest"]) {
  return apiClient.POST("/auth/accept-invite", { body });
}

// ─── Users (admin only) ───────────────────────────────────────────────────────

export function listUsers(params?: {
  role?: components["schemas"]["UserRole"];
  is_active?: boolean;
  search?: string;
  page?: number;
  per_page?: number;
}) {
  return apiClient.GET("/users", { params: { query: params } });
}

/** Returns a shareable link, shown only once. No email is sent. */
export function inviteUser(body: components["schemas"]["InviteUserRequest"]) {
  return apiClient.POST("/users/invitations", { body });
}

export function changeUserRole(id: string, body: components["schemas"]["UpdateUserRoleRequest"]) {
  return apiClient.PATCH("/users/{id}/role", { params: { path: { id } }, body });
}

export function deactivateUser(id: string) {
  return apiClient.POST("/users/{id}/deactivate", { params: { path: { id } } });
}

// ─── Org ──────────────────────────────────────────────────────────────────────

export function getOrganization() {
  return apiClient.GET("/orgs/current");
}

// ─── Retention (B-23, B-29; admins only) ─────────────────────────────────────

/** The retention period and whether the daily run may delete. Reading it is audit-logged. */
export function getRetentionPolicy() {
  return apiClient.GET("/orgs/current/retention");
}

/** Turns scheduled deletion on or off. Audit-logged when the value changes. */
export function updateRetentionPolicy(body: components["schemas"]["UpdateOrganizationRetention"]) {
  return apiClient.PATCH("/orgs/current/retention", { body });
}

/** The newest scheduled run's report. The API answers 404 before the first run. */
export function getLatestRetentionReport() {
  return apiClient.GET("/orgs/current/retention/purge-reports/latest");
}

/** Candidates whose retention deadline falls within `days` from now; `days: 0` is overdue. */
export function listCandidatesDueForRetention(params?: {
  days?: number;
  page?: number;
  per_page?: number;
}) {
  return apiClient.GET("/candidates/retention/due", { params: { query: params } });
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────

export function listJobs(params?: {
  status?: "draft" | "open" | "paused" | "closed" | "archived";
  search?: string;
  page?: number;
  per_page?: number;
  sort_by?: "created_at" | "updated_at" | "title" | "status";
  sort_order?: "asc" | "desc";
}) {
  return apiClient.GET("/jobs", { params: { query: params } });
}

export function createJob(body: components["schemas"]["CreateJobRequest"]) {
  return apiClient.POST("/jobs", { body });
}

export function getJob(id: string) {
  return apiClient.GET("/jobs/{id}", { params: { path: { id } } });
}

export function updateJob(id: string, body: components["schemas"]["UpdateJobRequest"]) {
  return apiClient.PATCH("/jobs/{id}", { params: { path: { id } }, body });
}

export function updateJobStatus(id: string, body: components["schemas"]["UpdateJobStatusRequest"]) {
  return apiClient.PATCH("/jobs/{id}/status", { params: { path: { id } }, body });
}

export function archiveJob(id: string) {
  return apiClient.POST("/jobs/{id}/archive", { params: { path: { id } } });
}

export function getJobStages(id: string) {
  return apiClient.GET("/jobs/{id}/stages", { params: { path: { id } } });
}

export function getRankedCandidates(
  id: string,
  query?: operations["getRankedCandidates"]["parameters"]["query"]
) {
  return apiClient.GET("/jobs/{id}/ranked-candidates", { params: { path: { id }, query } });
}

export function getJobShortlist(
  id: string,
  query?: operations["getJobShortlist"]["parameters"]["query"]
) {
  return apiClient.GET("/jobs/{id}/shortlist", { params: { path: { id }, query } });
}

export function compareJobApplications(id: string, applicationIds: string[]) {
  return apiClient.GET("/jobs/{id}/compare", {
    params: { path: { id }, query: { application_ids: applicationIds } },
  });
}

// ─── Candidates ───────────────────────────────────────────────────────────────

export function listCandidates(params?: {
  search?: string;
  page?: number;
  per_page?: number;
  sort_by?: "created_at" | "updated_at" | "full_name" | "email";
  sort_order?: "asc" | "desc";
}) {
  return apiClient.GET("/candidates", { params: { query: params } });
}

export function createCandidate(body: components["schemas"]["CreateCandidateRequest"]) {
  return apiClient.POST("/candidates", { body });
}

export function getCandidate(id: string) {
  return apiClient.GET("/candidates/{id}", { params: { path: { id } } });
}

export function listSimilarCandidates(id: string, limit?: number) {
  return apiClient.GET("/candidates/{id}/similar", {
    params: { path: { id }, query: { limit } },
  });
}

export function updateCandidate(id: string, body: components["schemas"]["UpdateCandidateRequest"]) {
  return apiClient.PATCH("/candidates/{id}", { params: { path: { id } }, body });
}

export function updateCandidateParsedProfile(
  id: string,
  body: components["schemas"]["ParsedProfilePatch"]
) {
  return apiClient.PATCH("/candidates/{id}/parsed-profile", {
    params: { path: { id } },
    body,
  });
}

export function hardDeleteCandidate(id: string) {
  return apiClient.DELETE("/candidates/{id}", { params: { path: { id } } });
}

export function getCandidateDeletionStatus(id: string) {
  return apiClient.GET("/candidates/{id}/deletion", { params: { path: { id } } });
}

export function listCandidateCvDocuments(id: string) {
  return apiClient.GET("/candidates/{id}/cv", { params: { path: { id } } });
}

export function uploadCandidateCV(id: string, file: File) {
  return apiClient.POST("/candidates/{id}/cv", {
    params: { path: { id } },
    body: { file: file as unknown as string },
    // openapi-fetch cannot serialise File bodies on its own, so build the multipart form here.
    bodySerializer: () => {
      const form = new FormData();
      form.append("file", file);
      return form;
    },
  });
}

export function getCandidateCvDocument(id: string, cvId: string) {
  return apiClient.GET("/candidates/{id}/cv/{cv_id}", {
    params: { path: { id, cv_id: cvId } },
  });
}

export function retryCandidateCvExtraction(id: string, cvId: string) {
  return apiClient.POST("/candidates/{id}/cv/{cv_id}/retry", {
    params: { path: { id, cv_id: cvId } },
  });
}

export function downloadCandidateCV(id: string, cvId: string) {
  return apiClient.GET("/candidates/{id}/cv/{cv_id}/download", {
    params: { path: { id, cv_id: cvId } },
    parseAs: "blob",
  });
}

// ─── Audit log (B-26, admins only) ────────────────────────────────────────────

export function listAuditEvents(query?: operations["listAuditEvents"]["parameters"]["query"]) {
  return apiClient.GET("/audit/events", { params: { query } });
}

/** Every matching row as CSV. The export is itself recorded in the audit log. */
export function exportAuditEvents(query?: operations["exportAuditEvents"]["parameters"]["query"]) {
  return apiClient.GET("/audit/events/export", { params: { query }, parseAs: "blob" });
}

// ─── Fairness reports (B-25, admins only) ─────────────────────────────────────

export function listFairnessReports(
  query?: operations["listFairnessReports"]["parameters"]["query"]
) {
  return apiClient.GET("/fairness-reports", { params: { query } });
}

export function getLatestFairnessReport() {
  return apiClient.GET("/fairness-reports/latest");
}

// ─── Scorer models (B-27) ─────────────────────────────────────────────────────

/** The organization's active model. Every role may read it. */
export function getActiveScorerModel() {
  return apiClient.GET("/scorer-models/active");
}

/** Registered models and the bundled hybrid, active first. Admins only. */
export function listScorerModels() {
  return apiClient.GET("/scorer-models");
}

/** Makes `version` the active model and schedules rescoring. Admins only. */
export function activateScorerModel(version: string) {
  return apiClient.PUT("/scorer-models/active", { body: { version } });
}

/** The L-27 model card summary (typed in components/scoring-info/model-card.ts). */
export function getScorerEvaluation() {
  return apiClient.GET("/scorer-models/evaluation");
}

// ─── Applications ─────────────────────────────────────────────────────────────

export function listApplications(params?: {
  job_id?: string;
  candidate_id?: string;
  stage_id?: string;
  status?: "active" | "hired" | "rejected" | "withdrawn";
  page?: number;
  per_page?: number;
}) {
  return apiClient.GET("/applications", { params: { query: params } });
}

export function createApplication(body: components["schemas"]["CreateApplicationRequest"]) {
  return apiClient.POST("/applications", { body });
}

export function getApplication(id: string) {
  return apiClient.GET("/applications/{id}", { params: { path: { id } } });
}

export function updateHumanOnlyAssessment(
  id: string,
  body: components["schemas"]["UpdateHumanOnlyAssessmentRequest"]
) {
  return apiClient.PATCH("/applications/{id}/human-only-assessment", {
    params: { path: { id } },
    body,
  });
}

export function getApplicationHistory(id: string) {
  return apiClient.GET("/applications/{id}/history", { params: { path: { id } } });
}

export function listRejectionReasons() {
  return apiClient.GET("/applications/rejection-reasons");
}

export function updateApplicationStage(
  id: string,
  body: components["schemas"]["UpdateStageRequest"]
) {
  return apiClient.POST("/applications/{id}/stage", { params: { path: { id } }, body });
}

export function getApplicationScore(id: string) {
  return apiClient.GET("/applications/{id}/score", { params: { path: { id } } });
}

// ─── Re-export schema types ────────────────────────────────────────────────────

export type { components } from "@/api/generated/schema";
