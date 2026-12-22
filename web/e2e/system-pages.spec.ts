import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * F-29: the pages that replace a whole screen (no access, not found, session ended) and the
 * "Demo data" banner. Runs against the production build with the MSW mocks, like the other e2e
 * tests. The mock API is synthetic data, so the banner is on.
 */

const ADMIN = { email: "admin@demo.com", password: "DevOnly123!" };
const VIEWER = { email: "viewer@demo.com", password: "DevOnly123!" };
const API = "http://localhost:8000/api/v1";
const UNKNOWN_JOB = "00000000-0000-4000-8000-000000000000";

async function signIn(page: Page, account = ADMIN) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
}

async function axeViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
}

/** The session ends behind the app's back, as when a refresh cookie runs out. */
async function endSession(page: Page) {
  const status = await page.evaluate(async (api) => {
    const res = await fetch(`${api}/auth/logout`, { method: "POST", credentials: "include" });
    return res.status;
  }, API);
  expect(status).toBe(200);
}

test.describe("a session that ends while someone works", () => {
  test.use({ reducedMotion: "reduce" });

  test("lands on the session-ended page, then back where they were after signing in", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/jobs?q=engineer");
    await expect(page.getByRole("heading", { name: "Jobs", level: 1 })).toBeVisible();

    await endSession(page);
    // Any call the app makes now fails with 401, and so does the refresh that follows it.
    await page.getByRole("link", { name: "Candidates", exact: true }).first().click();

    await expect(page).toHaveURL(/\/session-expired\?next=/);
    await expect(
      page.getByRole("heading", { name: "Your session has ended", level: 1 })
    ).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    await page.getByRole("link", { name: "Sign in again" }).click();
    await expect(page).toHaveURL(/\/login\?next=.*&reason=expired/);
    await expect(page.getByRole("status").filter({ hasText: "Your session ended" })).toBeVisible();

    await page.getByLabel("Email").fill(ADMIN.email);
    await page.getByLabel("Password").fill(ADMIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/candidates/);
  });

  test("never signed in: goes to the sign-in page, not the session-ended page", async ({
    page,
  }) => {
    await page.goto("/jobs?q=engineer");
    await expect(page).toHaveURL(/\/login\?next=%2Fjobs%3Fq%3Dengineer$/);
    await expect(page.getByRole("status").filter({ hasText: "Your session ended" })).toHaveCount(0);
  });
});

test.describe("no access and not found", () => {
  test.use({ reducedMotion: "reduce" });

  test("a viewer opening the audit log gets the 403 page with a way back", async ({ page }) => {
    await signIn(page, VIEWER);
    await page.goto("/audit");
    await expect(
      page.getByRole("heading", { name: "You don't have access to the audit log", level: 1 })
    ).toBeVisible();
    await expect(page.getByText("403")).toBeVisible();
    await expect(page.getByText(/signed in as a viewer/)).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    await page.getByRole("link", { name: /^Back to/ }).click();
    await expect(page).not.toHaveURL(/\/audit/);
  });

  test("an unknown job gets the 404 page inside the app, with the shell still around it", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto(`/jobs/${UNKNOWN_JOB}`);
    await expect(page.getByRole("heading", { name: "Job not found", level: 1 })).toBeVisible();
    await expect(page.getByText("404")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });

  test("an address that is no page at all gets the brand 404", async ({ page }) => {
    await page.goto("/this/is/not/a/page");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("the Demo data banner", () => {
  test("is a landmark above the header, on the sign-in page and in the app, and takes no focus", async ({
    page,
  }) => {
    await page.goto("/login");
    const banner = page.getByRole("complementary", { name: "Demo data" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("synthetic");

    await signIn(page);
    await expect(banner).toBeVisible();
    // Not in the tab order, and above the header rather than over the page.
    await expect(banner.locator("a, button, [tabindex]")).toHaveCount(0);
    const [bannerBox, headerBox] = await Promise.all([
      banner.boundingBox(),
      page.getByRole("banner").boundingBox(),
    ]);
    expect(bannerBox!.y + bannerBox!.height).toBeLessThanOrEqual(headerBox!.y + 1);
    expect(bannerBox!.height).toBeLessThan(64);
  });

  test("is absent from the public marketing page", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("complementary", { name: "Demo data" })).toHaveCount(0);
  });
});

test.describe("on a 320px phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });

  async function expectFits(page: Page) {
    // A page eases in with a small scale; measure it once it has settled.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("main a[href], main button")]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.height < 44 || box.width < 44);
        })
        .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 30)}`)
    );
    expect(small).toEqual([]);
  }

  test("the 403, 404 and session-ended pages fit with 44px actions", async ({ page }) => {
    await page.goto("/session-expired?next=%2Fjobs");
    await expect(page.getByRole("link", { name: "Sign in again" })).toBeVisible();
    await expectFits(page);

    await signIn(page, VIEWER);
    await page.goto("/audit");
    await expect(page.getByText("403")).toBeVisible();
    await expectFits(page);

    await page.goto(`/jobs/${UNKNOWN_JOB}`);
    await expect(page.getByText("404")).toBeVisible();
    await expectFits(page);
  });
});
