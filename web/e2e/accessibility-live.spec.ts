import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * F-27: the accessibility checks that need real data, run against a live stack with the demo
 * organization (`make seed` or `make demo-data`). Not part of CI; see playwright.live.config.ts.
 */
test.use({ bypassCSP: true, reducedMotion: "reduce" });

const ADMIN = {
  email: process.env.A11Y_LIVE_EMAIL ?? "admin@demo.com",
  password: process.env.A11Y_LIVE_PASSWORD ?? "DevOnly123!",
};
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const OPAQUE_GLASS = `
  .surface, .surface-overlay, .glass-bar { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
  .surface { background-color: var(--card) !important; }
  .surface-overlay, .glass-bar { background-color: var(--popover) !important; }
  body { background-image: none !important; }`;

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
}

const settle = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
};

const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  );

async function found(page: Page, rules?: string[]): Promise<string[]> {
  // The Next.js dev overlay is not part of the product.
  const builder = new AxeBuilder({ page }).exclude("nextjs-portal");
  const result = await (rules ? builder.withRules(rules) : builder.withTags(WCAG_TAGS)).analyze();
  return result.violations.flatMap((v) =>
    v.nodes.map(
      (n) =>
        `${v.id} (${v.impact}): ${n.target.join(" ")}: ${n.failureSummary?.split("\n")[1]?.trim()}`
    )
  );
}

async function expectClean(page: Page, label: string) {
  expect.soft(await found(page), `${label}: axe`).toEqual([]);
  await page.addStyleTag({ content: OPAQUE_GLASS });
  expect.soft(await found(page, ["color-contrast"]), `${label}: contrast, opaque`).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("the pages the mocks don't cover have no axe violations", async ({ page }) => {
      test.setTimeout(240_000);
      await signIn(page);
      for (const path of [
        "/how-scoring-works",
        "/fairness",
        "/audit",
        "/retention",
        "/users",
        "/overview",
      ]) {
        await test.step(path, async () => {
          await page.goto(path);
          await settle(page);
          await expectClean(page, path);
        });
      }

      await test.step("a job's ranked list, with its score panel and decision history", async () => {
        await page.goto("/jobs");
        await settle(page);
        const href = await page
          .locator('a[href^="/jobs/"]')
          .evaluateAll((links) =>
            links
              .map((a) => a.getAttribute("href") ?? "")
              .find((h) => /^\/jobs\/[0-9a-f-]{36}$/.test(h))
          );
        expect(href, "the demo organization has a job").toBeTruthy();
        await page.goto(`${href}/candidates`);
        await settle(page);
        await expectClean(page, "ranked list");
        await page
          .getByRole("button", { name: /^Why this score: / })
          .first()
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await settle(page);
        await expectClean(page, "score panel with decision history");
      });
    });
  });
}

test("the fairness charts have text alternatives, and nothing in them moves", async ({ page }) => {
  await signIn(page);
  await page.goto("/fairness");
  await settle(page);

  const figures = page.locator("figure");
  const count = await figures.count();
  expect(count, "the demo organization has a fairness report with charts").toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const figure = figures.nth(i);
    await expect(figure.locator("figcaption")).not.toBeEmpty();
    // The numbers are available as a real table, behind a control that works from the keyboard.
    const toggle = figure.locator("summary");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(figure.getByRole("table")).toBeVisible();
    await expect(figure.getByRole("table").locator("caption")).toHaveCount(1);
    await page.keyboard.press("Enter");
  }

  // Recharts animates through JavaScript, so the CSS reduced-motion rule can't reach it.
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("the audit log's detail drawer opens from the keyboard and returns focus", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/audit");
  await settle(page);

  const trigger = page.getByRole("button", { name: /^Details: / }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await settle(page);
  await expectClean(page, "audit drawer");

  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    await frames(page);
    expect(
      await page.evaluate(() => Boolean(document.activeElement?.closest("[role='dialog']")))
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("data retention: the warning dialog starts on Cancel, and Escape leaves deletion off", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/retention");
  await settle(page);

  const toggle = page.getByRole("switch", { name: "Delete overdue candidates automatically" });
  const wasOn = await toggle.isChecked();
  await toggle.focus();
  await page.keyboard.press("Space");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await settle(page);
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expectClean(page, "retention dialog");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeFocused();
  expect(await toggle.isChecked(), "Escape changed nothing").toBe(wasOn);
});
