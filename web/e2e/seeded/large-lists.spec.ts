import { expect, test, type Page } from "@playwright/test";
import { PRIYA, signIn } from "./support/personas";

/**
 * F-30: the lists with 10,000 candidates in the database. Checks what the browser asks for and
 * how much it draws, not how fast a machine is: every list is paged on the server and a page is
 * one request; typing in a search box is one request, not one per key; no screen asks for more
 * than 100 rows or walks the whole list; the DOM stays small; and nothing blocks the main thread
 * for long. Real API.
 *
 * It needs the large fixture, so it skips itself without it:
 *
 *   scripts/e2e-stack.sh up
 *   scripts/e2e-stack.sh load                     # 10,000 candidates, one job, 10,000 audit events
 *   npx playwright test -c playwright.seeded.config.ts large-lists
 *
 * The fixture changes counts the other seeded specs read (candidates, the audit log), so load it
 * on a stack you use for this spec, or run this spec alone. docs/frontend-performance.md has the
 * measurements.
 */

const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000/api/v1";
const JOB_TITLE = "Load test: Software Engineer";
/** The most rows any one page of any list may draw. The largest page size in the app is 100. */
const MAX_ROWS = 100;
/** A task this long on the main thread is felt as a stall. Generous: CI machines are slow. */
const LONG_TASK_MS = 500;

let jobId = "";

test.beforeAll(async ({ playwright }) => {
  // The trailing slash makes the relative paths below resolve under /api/v1. The API checks that
  // writes come from the web app's origin.
  const api = await playwright.request.newContext({
    baseURL: `${API_URL}/`,
    extraHTTPHeaders: { Origin: "http://localhost:3100" },
  });
  const login = await api.post("auth/login", {
    data: { email: PRIYA.email, password: PRIYA.password },
  });
  expect(login.ok()).toBeTruthy();
  const jobs = await (await api.get("jobs?per_page=100")).json();
  const job = jobs.items.find((j: { title: string }) => j.title === JOB_TITLE);
  test.skip(!job, "The 10,000-candidate fixture isn't loaded: run `scripts/e2e-stack.sh load`.");
  jobId = job.id;
  await api.dispose();
});

/** Records the API calls a page makes from now on, and the longest main-thread task. */
async function watch(page: Page) {
  const calls: { path: string; params: URLSearchParams }[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!request.url().startsWith(API_URL)) return;
    calls.push({
      path: url.pathname.replace(new URL(API_URL).pathname, ""),
      params: url.searchParams,
    });
  });
  await page.addInitScript(() => {
    (window as unknown as { __long: number[] }).__long = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        (window as unknown as { __long: number[] }).__long.push(entry.duration);
      }
    }).observe({ entryTypes: ["longtask"] });
  });
  return {
    calls,
    to: (pattern: RegExp) => calls.filter((c) => pattern.test(c.path)),
    clear: () => calls.splice(0),
    longest: async () =>
      page.evaluate(() =>
        Math.max(0, ...((window as unknown as { __long?: number[] }).__long ?? []))
      ),
  };
}

/** No request on this screen asks for more rows than a page holds. */
function expectBoundedPages(calls: { path: string; params: URLSearchParams }[]) {
  for (const call of calls) {
    const perPage = Number(call.params.get("per_page") ?? call.params.get("size") ?? 0);
    expect(perPage, `${call.path} asked for ${perPage} rows`).toBeLessThanOrEqual(MAX_ROWS);
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
}

test.describe("with 10,000 candidates", () => {
  test("the candidates list is paged on the server and typing is one request", async ({ page }) => {
    await signIn(page, PRIYA, "/overview");
    const seen = await watch(page);

    await page.goto("/candidates");
    await expect(page.getByText(/Showing 1 – \d+ of 10,\d{3} candidates/)).toBeVisible();
    await settle(page);
    expect(seen.to(/^\/candidates$/)).toHaveLength(1);
    expect(await page.locator("tbody tr").count()).toBeLessThanOrEqual(MAX_ROWS);

    // The next page is one more request, for exactly the next page.
    seen.clear();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Showing 11 – 20 of 10,\d{3} candidates/)).toBeVisible();
    await settle(page);
    const paging = seen.to(/^\/candidates$/);
    expect(paging).toHaveLength(1);
    expect(paging[0].params.get("page")).toBe("2");

    // A deep page is as cheap as the first: one request, a bounded number of rows.
    seen.clear();
    await page.goto("/candidates?page=900");
    await expect(page.getByText(/Showing 8,991 – 9,000 of 10,\d{3} candidates/)).toBeVisible();
    await settle(page);
    expect(seen.to(/^\/candidates$/)).toHaveLength(1);

    // Typing a search is one request after the pause, not one for each key.
    seen.clear();
    const search = page.getByRole("searchbox", { name: "Search candidates by name or email" });
    await search.click();
    await search.pressSequentially("load.example", { delay: 40 });
    // The address changes when the pause ends, which is when the one request goes out.
    await expect(page).toHaveURL(/q=load\.example/);
    await settle(page);
    const searched = seen.to(/^\/candidates$/);
    expect(searched).toHaveLength(1);
    expect(searched[0].params.get("search")).toBe("load.example");

    expectBoundedPages(seen.calls);
    expect(await seen.longest()).toBeLessThan(LONG_TASK_MS);
  });

  test("the ranked list asks for one page of each group per change, and filters on the server", async ({
    page,
  }) => {
    await signIn(page, PRIYA, "/overview");
    const seen = await watch(page);

    await page.goto(`/jobs/${jobId}/candidates`);
    await expect(page.getByText(/Showing 1 – 20 of 10,\d{3}/).first()).toBeVisible({
      timeout: 30_000,
    });
    await settle(page);
    const first = seen.to(/ranked-candidates$/);
    expect(first).toHaveLength(1);
    expect(first[0].params.get("per_page")).toBe("20");
    expect(await page.locator("tbody tr").count()).toBeLessThanOrEqual(MAX_ROWS);

    // The stage tabs' counts are one-row requests, never a list.
    for (const call of seen.to(/^\/applications$/)) {
      expect(call.params.get("per_page")).toBe("1");
    }

    // Paging is one request, for the page asked for.
    seen.clear();
    await page.getByRole("button", { name: "Next page" }).first().click();
    await expect(page.getByText(/Showing 21 – 40 of 10,\d{3}/).first()).toBeVisible({
      timeout: 30_000,
    });
    await settle(page);
    const next = seen.to(/ranked-candidates$/);
    expect(next).toHaveLength(1);
    expect(next[0].params.get("ranked_page")).toBe("2");

    // A filter in the address is applied by the API, in one request.
    seen.clear();
    await page.goto(`/jobs/${jobId}/candidates?min_score=1&sort=oldest`);
    await expect(page.getByRole("search", { name: "Filter and sort candidates" })).toBeVisible();
    await settle(page);
    const filtered = seen.to(/ranked-candidates$/);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].params.get("min_score")).toBe("1");
    expect(filtered[0].params.get("sort_by")).toBe("applied_at");

    expectBoundedPages(seen.calls);
    expect(await seen.longest()).toBeLessThan(LONG_TASK_MS);
  });

  test("the audit log pages 50 events at a time without reloading what it already has", async ({
    page,
  }) => {
    await signIn(page, PRIYA, "/overview");
    const seen = await watch(page);

    await page.goto("/audit");
    await expect(page.getByText(/Showing 1 – 50 of /)).toBeVisible();
    await settle(page);
    expect(seen.to(/^\/audit\/events$/)).toHaveLength(1);
    expect(await page.locator("tbody tr").count()).toBeLessThanOrEqual(MAX_ROWS);

    // Paging asks for the next page of events and nothing else of the lookups.
    seen.clear();
    await page.getByRole("button", { name: "Next page" }).first().click();
    await expect(page.getByText(/Showing 51 – 100 of /)).toBeVisible();
    await settle(page);
    expect(seen.to(/^\/audit\/events$/)).toHaveLength(1);
    expect(seen.to(/^\/(users|jobs)$/)).toHaveLength(0);

    expectBoundedPages(seen.calls);
    expect(await seen.longest()).toBeLessThan(LONG_TASK_MS);
  });

  test("opening the job editor doesn't load the job's candidate list until a change needs it", async ({
    page,
  }) => {
    await signIn(page, PRIYA, "/overview");
    const seen = await watch(page);

    await page.goto(`/jobs/${jobId}/edit`);
    await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
    await settle(page);
    await page.getByRole("textbox", { name: "Department" }).fill("Platform");
    await settle(page);
    expect(seen.to(/ranked-candidates$/)).toHaveLength(0);

    // A change that rescores asks for a count, from a few pages at most.
    await page.getByRole("textbox", { name: "Title" }).fill(`${JOB_TITLE} (edited)`);
    await expect(page.getByText(/Saving will rescore/)).toBeVisible({ timeout: 30_000 });
    await settle(page);
    expect(seen.to(/ranked-candidates$/).length).toBeLessThanOrEqual(3);
    expectBoundedPages(seen.calls);
  });

  test("a page keeps a small DOM however long the list is", async ({ page }) => {
    await signIn(page, PRIYA, "/overview");
    for (const path of ["/candidates", "/audit", `/jobs/${jobId}/candidates`]) {
      await page.goto(path);
      await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 });
      await settle(page);
      const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
      expect(nodes, `${path} has ${nodes} elements`).toBeLessThan(4000);
    }
  });
});
