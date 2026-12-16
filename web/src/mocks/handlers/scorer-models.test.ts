// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { parseModelCard } from "@/components/scoring-info/model-card";
import { parseReport } from "@/components/fairness/fairness-report";
import { MOCK_USER_ID } from "../fixtures/auth";
import { MOCK_FAIRNESS_REPORTS } from "../fixtures/fairness";
import { MOCK_SCORER_MODELS } from "../fixtures/scorer-models";
import { fairnessReportHandlers, resetScorerModels, scorerModelHandlers } from "./scorer-models";
import { BASE } from "./utils";

/**
 * The demo's stand-ins for B-27 and B-25, so the "How scoring works" and Fairness pages load in
 * mock mode. Handlers are called directly (CI runs Node 20, where `setupServer` is unavailable).
 */

const ADMIN_ID = "a0000000-0000-4000-a000-000000000001";
const RECRUITER_ID = MOCK_USER_ID;
const VIEWER_ID = "a0000000-0000-4000-a000-000000000003";

async function call(
  method: string,
  path: string,
  options: { as?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.as) headers.set("cookie", `access_token=${options.as}`);
  const request = new Request(`${BASE}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  for (const handler of [...scorerModelHandlers, ...fairnessReportHandlers]) {
    const result = await handler.run({ request: request.clone(), requestId: crypto.randomUUID() });
    if (result?.response) return result.response;
  }
  throw new Error(`No mock handler for ${method} ${path}`);
}

beforeEach(resetScorerModels);

describe("mock scorer models (B-27)", () => {
  it("serves a model card the page can read, for every signed-in role", async () => {
    for (const as of [ADMIN_ID, RECRUITER_ID, VIEWER_ID]) {
      const res = await call("GET", "/scorer-models/evaluation", { as });
      expect(res.status).toBe(200);
      expect(parseModelCard(await res.json())).not.toBeNull();
    }
  });

  it("names the evaluated version as the active one, so the page shows no mismatch", async () => {
    const active = await (await call("GET", "/scorer-models/active", { as: VIEWER_ID })).json();
    const card = parseModelCard(await (await call("GET", "/scorer-models/evaluation")).json())!;
    expect(active).toMatchObject({ version: card.model.model_version, active: true });
    expect(active.config_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lists models for admins only, active first", async () => {
    expect((await call("GET", "/scorer-models", { as: RECRUITER_ID })).status).toBe(403);
    const models = await (await call("GET", "/scorer-models", { as: ADMIN_ID })).json();
    expect(models).toHaveLength(MOCK_SCORER_MODELS.length);
    expect(models[0].active).toBe(true);
  });

  it("switches the active model for an admin and reports the rescoring it scheduled", async () => {
    const other = MOCK_SCORER_MODELS[1].version;
    expect(
      (await call("PUT", "/scorer-models/active", { as: RECRUITER_ID, body: { version: other } }))
        .status
    ).toBe(403);
    const res = await call("PUT", "/scorer-models/active", {
      as: ADMIN_ID,
      body: { version: other },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.model).toMatchObject({ version: other, active: true });
    expect(body.jobs_scheduled).toBeGreaterThan(0);
    const active = await (await call("GET", "/scorer-models/active", { as: ADMIN_ID })).json();
    expect(active.version).toBe(other);
  });

  it("refuses an unknown version and a missing one", async () => {
    const unknown = await call("PUT", "/scorer-models/active", {
      as: ADMIN_ID,
      body: { version: "nope" },
    });
    expect(unknown.status).toBe(404);
    const missing = await call("PUT", "/scorer-models/active", { as: ADMIN_ID, body: {} });
    expect(missing.status).toBe(422);
  });
});

describe("mock fairness reports (B-25)", () => {
  it("serves reports the dashboard can read, newest first, to admins only", async () => {
    expect((await call("GET", "/fairness-reports", { as: RECRUITER_ID })).status).toBe(403);
    expect((await call("GET", "/fairness-reports/latest", { as: VIEWER_ID })).status).toBe(403);
    const list = await (
      await call("GET", "/fairness-reports?per_page=100", { as: ADMIN_ID })
    ).json();
    expect(list.items).toHaveLength(MOCK_FAIRNESS_REPORTS.length);
    const dates = list.items.map((item: { report_date: string }) => item.report_date);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const item of list.items) expect(parseReport(item.report)).not.toBeNull();
    const latest = await (await call("GET", "/fairness-reports/latest", { as: ADMIN_ID })).json();
    expect(latest.id).toBe(list.items[0].id);
  });

  it("keeps every verdict in step with the report's own threshold", () => {
    for (const { report } of MOCK_FAIRNESS_REPORTS) {
      const parsed = parseReport(report)!;
      const line = parsed.settings.four_fifths_threshold;
      for (const row of parsed.groups) {
        expect(row.passes_four_fifths).toBe(row.impact_ratio! >= line);
      }
    }
  });
});
