import { defineConfig, devices } from "@playwright/test";

/**
 * The accessibility checks that need real data: the fairness charts, the audit log, "How scoring
 * works", data retention and the decision history. They run against a stack you start yourself
 * (API on :8000 with the demo data, `npm run dev` on :3000 with NEXT_PUBLIC_MOCK_API=false), so
 * they are not part of CI. See docs/accessibility.md.
 *
 *   npm run test:a11y:live
 *   A11Y_LIVE_URL=http://localhost:3000 A11Y_LIVE_PASSWORD=... npm run test:a11y:live
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "accessibility-live.spec.ts",
  fullyParallel: false,
  reporter: "list",
  timeout: 90_000,
  use: {
    baseURL: process.env.A11Y_LIVE_URL ?? "http://localhost:3000",
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
