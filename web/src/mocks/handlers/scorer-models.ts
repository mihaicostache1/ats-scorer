import { http, HttpResponse } from "msw";
import { MOCK_FAIRNESS_REPORTS } from "../fixtures/fairness";
import { MOCK_MODEL_CARD, MOCK_RESCORE_JOBS, MOCK_SCORER_MODELS } from "../fixtures/scorer-models";
import { isResponse, requireAdmin } from "./users";
import { BASE, detailResponse, paginate, wait } from "./utils";

/**
 * Stand-ins for the model registry (B-27, `/scorer-models*`) and the fairness reports (B-25,
 * `/fairness-reports*`), so the "How scoring works" and Fairness pages load in the default demo.
 * They follow the real routes' rules: the evaluation card and the active model are open to every
 * signed-in role, everything else is admin only (403 `{ detail }`).
 */

let activeVersion = MOCK_SCORER_MODELS[0].version;

/** Puts the demo back on the bundled hybrid. For tests. */
export function resetScorerModels() {
  activeVersion = MOCK_SCORER_MODELS[0].version;
}

const withActive = () =>
  MOCK_SCORER_MODELS.map((model) => ({ ...model, active: model.version === activeVersion }));

export const scorerModelHandlers = [
  http.get(`${BASE}/scorer-models/evaluation`, async () => {
    await wait(200);
    return HttpResponse.json(MOCK_MODEL_CARD);
  }),

  http.get(`${BASE}/scorer-models/active`, async () => {
    await wait(150);
    return HttpResponse.json(withActive().find((model) => model.active));
  }),

  http.get(`${BASE}/scorer-models`, async ({ cookies }) => {
    const admin = requireAdmin(cookies);
    if (isResponse(admin)) return admin;
    await wait(200);
    // Active first, as the API returns them.
    return HttpResponse.json(withActive().sort((a, b) => Number(b.active) - Number(a.active)));
  }),

  http.put(`${BASE}/scorer-models/active`, async ({ request, cookies }) => {
    const admin = requireAdmin(cookies);
    if (isResponse(admin)) return admin;
    const body = (await request.json().catch(() => null)) as { version?: unknown } | null;
    if (typeof body?.version !== "string" || body.version.length === 0) {
      return HttpResponse.json(
        { detail: [{ loc: ["body", "version"], msg: "Field required", type: "missing" }] },
        { status: 422 }
      );
    }
    if (!MOCK_SCORER_MODELS.some((model) => model.version === body.version)) {
      return detailResponse(404, "Model version not found");
    }
    await wait(300);
    const changed = body.version !== activeVersion;
    activeVersion = body.version;
    return HttpResponse.json({
      model: withActive().find((model) => model.active),
      jobs_scheduled: changed ? MOCK_RESCORE_JOBS : 0,
    });
  }),
];

export const fairnessReportHandlers = [
  http.get(`${BASE}/fairness-reports/latest`, async ({ cookies }) => {
    const admin = requireAdmin(cookies);
    if (isResponse(admin)) return admin;
    await wait(150);
    return HttpResponse.json(MOCK_FAIRNESS_REPORTS[0]);
  }),

  http.get(`${BASE}/fairness-reports`, async ({ request, cookies }) => {
    const admin = requireAdmin(cookies);
    if (isResponse(admin)) return admin;
    await wait(250);
    return HttpResponse.json(paginate(MOCK_FAIRNESS_REPORTS, new URL(request.url)));
  }),
];
