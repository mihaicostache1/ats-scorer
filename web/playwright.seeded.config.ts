import { defineConfig, devices } from "@playwright/test";

/**
 * F-28: end-to-end tests of the three personas against the real API, with the L-32 demo
 * organization (Larkfield Software). Unlike playwright.config.ts, nothing is mocked.
 *
 * The back end comes first, from the repo root (needs Docker; about 5 minutes the first time):
 *
 *   scripts/e2e-stack.sh up        # Postgres, Redis, API, worker and `make demo-data`
 *   npm run test:e2e:seeded        # builds the web app against it, serves it on :3100, runs the specs
 *   scripts/e2e-stack.sh down      # deletes the stack and its data
 *
 * E2E_API_URL is where the API is (http://localhost:8000/api/v1 by default). The web app has to
 * be served from an origin the API accepts: docker-compose.e2e.yml allows http://localhost:3100.
 * The `web e2e (seeded)` job in .github/workflows/ci.yml does the same steps on every pull request.
 */
const PORT = 3100;
const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000/api/v1";

export default defineConfig({
  testDir: "./e2e/seeded",
  // Specs change data (a job, a CV, a rejection, an invitation), so they run one after another
  // in a fixed order and each one creates what it needs under a unique name (e2e/seeded/support).
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-seeded" }]]
    : "list",
  outputDir: "test-results-seeded",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // A trace of the first retry on CI; kept for every failure when run by hand.
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The production build with the mocks off. NEXT_PUBLIC_* values are inlined at build time, so
  // both variables are set for the build, not only for `next start`.
  webServer: {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    env: { NEXT_PUBLIC_MOCK_API: "false", NEXT_PUBLIC_API_URL: API_URL },
    // Never reuse a server: one left over from the mocked suite on :3100 would pass for this one.
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
