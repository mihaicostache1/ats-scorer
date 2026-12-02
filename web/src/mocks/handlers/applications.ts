import { http, HttpResponse, type HttpResponseResolver } from "msw";
import { applicationsStore, isShortlisted } from "../application-store";
import { mockScoreAdvisory, mockScores, mockStageHistory } from "../fixtures/applications";
import { MOCK_ORG_ID, MOCK_USER_ID } from "../fixtures/auth";
import { mockCandidates } from "../fixtures/candidates";
import { mockJobs, mockPipelineStages } from "../fixtures/jobs";
import { sessionAccount } from "./auth";
import { getMockCandidate, latestMockCv } from "./candidates";
import { getMockJob } from "./jobs";
import type { components } from "@/api/generated/schema";
import { BASE, detailResponse, errorResponse, notFound, paginate } from "./utils";

type ApplicationResponse = components["schemas"]["ApplicationResponse"];
type StageHistoryResponse = components["schemas"]["StageHistoryResponse"];
type ScoreResponse = components["schemas"]["ScoreResponse"];
type RankedCandidate = components["schemas"]["RankedCandidate"];
const rejectionReasons: components["schemas"]["RejectionReason"][] = [
  { code: "required_qualifications", label: "Required qualifications not met" },
  { code: "relevant_experience", label: "Insufficient relevant experience" },
  { code: "assessment", label: "Interview or assessment criteria not met" },
  { code: "position_closed", label: "Position closed" },
  { code: "other", label: "Other" },
];
const scoringJobFields = [
  "title",
  "description",
  "required_skills",
  "preferred_skills",
  "min_experience_years",
] as const;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function scoreOutcome(application: ApplicationResponse): ScoreResponse {
  const cv = latestMockCv(application.candidate_id);
  const currentJob = getMockJob(application.job_id);
  const originalJob = mockJobs.find((job) => job.id === application.job_id);
  const candidate = getMockCandidate(application.candidate_id);
  const originalCandidate = mockCandidates.find((entry) => entry.id === application.candidate_id);
  const saved = mockScores[application.id];
  const review = cv?.status === "failed" || cv?.status === "needs_review";
  if (!saved || review) {
    return {
      id: null,
      application_id: application.id,
      status: review ? "needs_manual_review" : "pending",
      score: null,
      band: null,
      model_version: null,
      computed_at: null,
      explanation: null,
    };
  }
  const outdated =
    ["queued", "extracting", "extracted"].includes(cv?.status ?? "") ||
    scoringJobFields.some(
      (field) => JSON.stringify(currentJob?.[field]) !== JSON.stringify(originalJob?.[field])
    ) ||
    candidate?.full_name !== originalCandidate?.full_name ||
    JSON.stringify(candidate?.parsed_data) !== JSON.stringify(originalCandidate?.parsed_data);
  return outdated ? { ...saved, status: "rescoring" } : saved;
}

function scoreSummary(outcome: ScoreResponse) {
  const { application_id, status, score, band, model_version, computed_at } = outcome;
  return { application_id, status, score, band, model_version, computed_at };
}

// Common aliases used by the scorer for the demo jobs.
const skillAliases: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  python3: "python",
  postgres: "postgresql",
  k8s: "kubernetes",
  ml: "machine learning",
  nlp: "natural language processing",
  golang: "go",
  node: "node.js",
  nodejs: "node.js",
  reactjs: "react",
  "react.js": "react",
  aws: "amazon web services",
  gcp: "google cloud platform",
};

function normalizeSkill(name: string) {
  const cleaned = name
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^[-*• ]+|[.,;: ]+$/g, "");
  return skillAliases[cleaned] ?? cleaned;
}

// Keep mock comparison terms in a fixed catalog so edited CV text cannot appear here.
const comparisonSkills = new Map(
  mockJobs
    .flatMap((job) => [...job.required_skills, ...job.preferred_skills])
    .map((skill) => [normalizeSkill(skill), skill])
);

function rankedPage(items: RankedCandidate[], url: URL, pageParam: string) {
  const groupUrl = new URL(url);
  const groupPage = url.searchParams.get(pageParam);
  if (groupPage !== null) groupUrl.searchParams.set("page", groupPage);
  const result = paginate(items, groupUrl);
  if (!items.length) result.pagination.total_pages = 0;
  return result;
}

function validateRankingQuery(query: URLSearchParams): Response | undefined {
  const rules: Record<string, (value: string) => boolean> = {
    ...Object.fromEntries(
      ["page", "ranked_page", "review_page", "unranked_page"].map((name) => [
        name,
        (value: string) =>
          /^\+?\d+(?:\.0+)?$/.test(value) && Number.isFinite(Number(value)) && Number(value) >= 1,
      ])
    ),
    per_page: (value) =>
      /^\+?\d+(?:\.0+)?$/.test(value) && Number(value) >= 1 && Number(value) <= 100,
    min_score: (value) => isNonnegativeNumber(value) && Number(value) <= 100,
    min_experience_years: isNonnegativeNumber,
    required_skill: (value) => value.length >= 1 && value.length <= 255,
    stage_id: (value) => uuidPattern.test(value),
    sort_by: (value) => value === "score" || value === "applied_at",
    sort_order: (value) => value === "asc" || value === "desc",
  };
  const detail = Object.entries(rules).flatMap(([name, valid]) => {
    const value = query.get(name);
    return value === null || valid(value)
      ? []
      : [
          {
            loc: ["query", name],
            msg: "Invalid query parameter",
            type: "value_error",
            input: value,
          },
        ];
  });
  return detail.length ? HttpResponse.json({ detail }, { status: 422 }) : undefined;
}

function isNonnegativeNumber(value: string) {
  return (
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0
  );
}

/** In-memory stores — mutations persist for the browser session. */
const historyStore: Record<string, StageHistoryResponse[]> = structuredClone(mockStageHistory);

const moveApplicationStage: HttpResponseResolver<{ id: string }> = async ({
  params,
  request,
  cookies,
}) => {
  const idx = applicationsStore.findIndex((app) => app.id === params.id);
  if (idx === -1) return notFound("Application", params.id);

  const body = (await request.json()) as components["schemas"]["UpdateStageRequest"];
  const target = mockPipelineStages.find((stage) => stage.id === body.stage_id);
  if (!target) return notFound("Stage", body.stage_id);

  const current = applicationsStore[idx];
  if (current.stage_id === target.id) return HttpResponse.json(current);
  if (current.status !== "active") {
    return detailResponse(409, `Cannot move an application with status '${current.status}'.`);
  }
  const reason = body.reason?.trim() || null;
  const status =
    target.stage_type === "hired" || target.stage_type === "rejected"
      ? target.stage_type
      : "active";
  if (status === "rejected" && !rejectionReasons.some((entry) => entry.code === reason)) {
    return detailResponse(
      422,
      "Moving to Rejected requires a reason from /applications/rejection-reasons."
    );
  }

  const now = new Date().toISOString();
  const score = scoreOutcome(current);
  applicationsStore[idx] = {
    ...current,
    stage_id: target.id,
    status,
    rejection_reason: status === "rejected" ? reason : null,
    updated_at: now,
  };
  (historyStore[current.id] ??= []).push({
    id: crypto.randomUUID(),
    application_id: current.id,
    from_stage_id: current.stage_id,
    to_stage_id: target.id,
    reason,
    note: body.note?.trim() || null,
    overall_score: score.score,
    model_version: score.model_version,
    moved_by: sessionAccount(cookies)?.user.id ?? MOCK_USER_ID,
    moved_at: now,
  });
  return HttpResponse.json(applicationsStore[idx]);
};

const rankApplications =
  (shortlistOnly: boolean): HttpResponseResolver<{ id: string }> =>
  ({ params, request, cookies }) => {
    if (!shortlistOnly && sessionAccount(cookies)?.user.role === "viewer") {
      return detailResponse(403, "Not enough privileges");
    }
    const job = getMockJob(params.id);
    const url = new URL(request.url);
    const invalidQuery = validateRankingQuery(url.searchParams);
    if (invalidQuery) return invalidQuery;
    if (!job) return detailResponse(404, `Job with ID '${params.id}' was not found.`);
    const stage = url.searchParams.get("stage_id");
    const humanOnly = url.searchParams.get("human_only_assessment");
    if (humanOnly !== null && humanOnly !== "true" && humanOnly !== "false") {
      return detailResponse(422, "human_only_assessment must be a boolean");
    }
    const minScore = url.searchParams.get("min_score");
    const minExperience = url.searchParams.get("min_experience_years");
    const requiredSkill = url.searchParams.get("required_skill");
    const sortBy = url.searchParams.get("sort_by") ?? "score";
    const sortOrder = url.searchParams.get("sort_order") ?? "desc";
    const hasFitFilter = [minScore, minExperience, requiredSkill].some((value) => value !== null);
    const groups = {
      ranked: [] as RankedCandidate[],
      needs_manual_review: [] as RankedCandidate[],
      unranked: [] as RankedCandidate[],
    };
    for (const application of applicationsStore) {
      if (application.job_id !== job.id || (stage && application.stage_id !== stage)) continue;
      if (humanOnly !== null && application.human_only_assessment !== (humanOnly === "true")) continue;
      if (shortlistOnly && !isShortlisted(application)) continue;
      const candidate = getMockCandidate(application.candidate_id);
      const pipelineStage = mockPipelineStages.find((entry) => entry.id === application.stage_id);
      if (!candidate || !pipelineStage) continue;
      const outcome = scoreOutcome(application);
      const { explanation } = outcome;
      const summary = scoreSummary(outcome);
      const years = explanation?.experience.candidate_years ?? null;
      if (hasFitFilter && summary.status !== "scored") continue;
      if (minScore !== null && (summary.score === null || summary.score < Number(minScore)))
        continue;
      if (minExperience !== null && (years === null || years < Number(minExperience))) continue;
      if (
        requiredSkill !== null &&
        !explanation?.matched_skills.some(
          (skill) =>
            skill.requirement === "required" &&
            normalizeSkill(skill.skill) === normalizeSkill(requiredSkill)
        )
      )
        continue;
      const group =
        summary.status === "scored"
          ? groups.ranked
          : summary.status === "needs_manual_review"
            ? groups.needs_manual_review
            : groups.unranked;
      group.push({
        ...summary,
        candidate_id: candidate.id,
        full_name: candidate.full_name,
        stage_id: pipelineStage.id,
        stage_name: pipelineStage.name,
        cv_status: latestMockCv(candidate.id)?.status ?? null,
        applied_at: application.applied_at,
        experience_years: years,
        human_only_assessment: application.human_only_assessment,
        human_only_recorded_by: application.human_only_recorded_by,
        human_only_recorded_at: application.human_only_recorded_at,
      });
    }
    const direction = sortOrder === "asc" ? 1 : -1;
    for (const [name, rows] of Object.entries(groups)) {
      rows.sort((a, b) => {
        const scoreOrder =
          sortBy === "score" && name === "ranked"
            ? ((a.score ?? 0) - (b.score ?? 0)) * direction
            : 0;
        const dateOrder =
          a.applied_at.localeCompare(b.applied_at) * (sortBy === "score" ? -1 : direction);
        return scoreOrder || dateOrder || a.application_id.localeCompare(b.application_id);
      });
    }
    const response: components["schemas"]["RankedCandidatesResponse"] = {
      ranked: rankedPage(groups.ranked, url, "ranked_page"),
      needs_manual_review: rankedPage(groups.needs_manual_review, url, "review_page"),
      unranked: rankedPage(groups.unranked, url, "unranked_page"),
      advisory_note: mockScoreAdvisory,
    };
    return HttpResponse.json(response);
  };

export const applicationHandlers = [
  http.get(`${BASE}/jobs/:id/ranked-candidates`, rankApplications(false)),
  http.get(`${BASE}/jobs/:id/shortlist`, rankApplications(true)),
  http.get(`${BASE}/jobs/:id/compare`, ({ params, request, cookies }) => {
    const ids = new URL(request.url).searchParams.getAll("application_ids");
    if (
      ids.length < 2 ||
      ids.length > 3 ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => uuidPattern.test(id))
    ) {
      return detailResponse(422, "Supply two or three distinct application UUIDs.");
    }
    const job = getMockJob(params.id);
    if (!job) return notFound("Job", params.id);
    const viewer = sessionAccount(cookies)?.user.role === "viewer";
    const items: components["schemas"]["ComparedApplication"][] = [];
    for (const id of ids) {
      const application = applicationsStore.find(
        (item) => item.id === id && item.job_id === job.id
      );
      if (!application || (viewer && !isShortlisted(application))) {
        return detailResponse(404, "An application was not found for this job.");
      }
      const candidate = getMockCandidate(application.candidate_id);
      if (!candidate) return detailResponse(404, "An application was not found for this job.");
      const outcome = scoreOutcome(application);
      const { explanation } = outcome;
      const years = candidate.parsed_data.experience_years;
      const skills = Array.isArray(candidate.parsed_data.skills)
        ? candidate.parsed_data.skills
        : [];
      const approved = skills.flatMap((entry: unknown) => {
        const raw = typeof entry === "object" && entry && "raw" in entry ? entry.raw : entry;
        const label =
          typeof raw === "string" ? comparisonSkills.get(normalizeSkill(raw)) : undefined;
        return label ? [label] : [];
      });
      items.push({
        ...scoreSummary(outcome),
        skills: [...new Set(approved)].sort((a, b) => a.localeCompare(b)),
        experience_years:
          typeof years === "number" && Number.isFinite(years) && years >= 0 ? years : null,
        components: (explanation?.components ?? []).map(
          ({ name, score, weight, contribution }) => ({
            name,
            score,
            weight,
            contribution,
          })
        ),
      });
    }
    return HttpResponse.json({ items, advisory_note: mockScoreAdvisory });
  }),

  /**
   * GET /applications
   * Supports ?job_id=, ?candidate_id=, ?stage_id=, ?status= and pagination, newest first.
   */
  http.get(`${BASE}/applications`, ({ request, cookies }) => {
    const url = new URL(request.url);
    const viewer = sessionAccount(cookies)?.user.role === "viewer";
    const filters = ["job_id", "candidate_id", "stage_id", "status"] as const;
    const filtered = applicationsStore
      .filter((item) => !viewer || isShortlisted(item))
      .filter((a) =>
        filters.every((f) => {
          const wanted = url.searchParams.get(f);
          return !wanted || a[f] === wanted;
        })
      )
      .sort((a, b) => b.applied_at.localeCompare(a.applied_at));

    const response: components["schemas"]["PaginatedApplicationsResponse"] = paginate(
      filtered,
      url
    );
    return HttpResponse.json(response);
  }),

  /**
   * POST /applications
   * Links a candidate to a job in the first stage.
   * Returns 409 if the candidate already applied to the job.
   */
  http.post(`${BASE}/applications`, async ({ request }) => {
    const body = (await request.json()) as components["schemas"]["CreateApplicationRequest"];

    if (
      applicationsStore.some(
        (a) => a.job_id === body.job_id && a.candidate_id === body.candidate_id
      )
    ) {
      return errorResponse(
        409,
        "CONFLICT",
        "This candidate already has an application for this job."
      );
    }

    const now = new Date().toISOString();
    const newApp: ApplicationResponse = {
      id: crypto.randomUUID(),
      org_id: MOCK_ORG_ID,
      job_id: body.job_id,
      candidate_id: body.candidate_id,
      stage_id: mockPipelineStages[0].id,
      status: "active",
      rejection_reason: null,
      human_only_assessment: false,
      human_only_recorded_by: null,
      human_only_recorded_at: null,
      applied_at: now,
      updated_at: now,
    };
    applicationsStore.unshift(newApp);
    historyStore[newApp.id] = [
      {
        id: crypto.randomUUID(),
        application_id: newApp.id,
        from_stage_id: null,
        to_stage_id: newApp.stage_id,
        reason: null,
        note: null,
        overall_score: null,
        model_version: null,
        moved_by: MOCK_USER_ID,
        moved_at: now,
      },
    ];

    return HttpResponse.json(newApp, { status: 201 });
  }),

  http.get(`${BASE}/applications/rejection-reasons`, () => HttpResponse.json(rejectionReasons)),

  /**
   * GET /applications/:id
   */
  http.get(`${BASE}/applications/:id`, ({ params }) => {
    const app = applicationsStore.find((a) => a.id === params.id);
    return app ? HttpResponse.json(app) : notFound("Application", params.id);
  }),

  /**
   * GET /applications/:id/history — stage history, oldest first.
   */
  http.get(`${BASE}/applications/:id/history`, ({ params }) => {
    const history = historyStore[params.id as string];
    return history ? HttpResponse.json(history) : notFound("Application", params.id);
  }),

  http.post(`${BASE}/applications/:id/stage`, moveApplicationStage),
  http.patch(`${BASE}/applications/:id/human-only-assessment`, async ({ params, request, cookies }) => {
    const account = sessionAccount(cookies);
    if (!account) return detailResponse(401, "Not authenticated");
    if (account.user.role === "viewer") return detailResponse(403, "Not enough privileges");
    const application = applicationsStore.find((entry) => entry.id === params.id && entry.org_id === account.user.org_id);
    if (!application) return notFound("Application", params.id);
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.human_only_assessment !== "boolean" || Object.keys(body).length !== 1) {
      return detailResponse(422, "Supply only a boolean human_only_assessment");
    }
    if (application.human_only_assessment !== body.human_only_assessment) {
      application.human_only_assessment = body.human_only_assessment;
      application.human_only_recorded_by = account.user.id;
      application.human_only_recorded_at = new Date().toISOString();
      application.updated_at = application.human_only_recorded_at;
    }
    return HttpResponse.json(application);
  }),
  http.patch(`${BASE}/applications/:id/stage`, moveApplicationStage),

  /**
   * GET /applications/:id/score — retrieve the current score outcome.
   */
  http.get(`${BASE}/applications/:id/score`, ({ params }) => {
    const application = applicationsStore.find((entry) => entry.id === params.id);
    if (!application) return notFound("Application", params.id);
    return HttpResponse.json(scoreOutcome(application));
  }),
];
