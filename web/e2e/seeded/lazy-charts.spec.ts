import { expect, test, type Page } from "@playwright/test";
import { PRIYA, signIn } from "./support/personas";

/**
 * F-30: the fairness charts' drawing code (Recharts, about 125 KB gzipped) loads on demand. While
 * it does, the chart's own box shows a labelled skeleton; the title, legend and data table are
 * there at once; the chart arrives without moving anything; and if the code can't be fetched the
 * page says so and keeps working. Real API (the demo organization's fairness report).
 *
 * The chunk is found by a string only Recharts contains and held back in the browser, so the
 * skeleton can be looked at for as long as the test needs.
 */

const RECHARTS_MARKER = "recharts-responsive-container";

/** Delays (or fails) the response of the one script chunk that holds Recharts. */
async function holdRecharts(page: Page, mode: { delayMs: number } | { fail: boolean }) {
  const state = { held: 0 };
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (!body.includes(RECHARTS_MARKER)) return route.fulfill({ response, body });
    state.held++;
    if ("fail" in mode) return route.abort("failed");
    await new Promise((resolve) => setTimeout(resolve, mode.delayMs));
    return route.fulfill({ response, body });
  });
  return state;
}

/** Sums layout shifts that no input caused, from now until read. */
async function watchShifts(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
      }[]) {
        if (!entry.hadRecentInput) w.__cls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  return () => page.evaluate(() => (window as unknown as { __cls: number }).__cls);
}

test.describe("the fairness charts load on demand", () => {
  test.use({ reducedMotion: "reduce" });

  test("a labelled skeleton holds the chart's place, and nothing moves when it is replaced", async ({
    page,
  }) => {
    const held = await holdRecharts(page, { delayMs: 2500 });
    const shifts = await watchShifts(page);
    await signIn(page, PRIYA, "/fairness");

    const slot = page.getByRole("status", { name: /^Loading chart: Shortlist rate by / }).first();
    await test.step("the skeleton is one labelled status, in the chart's final box", async () => {
      await expect(slot).toBeVisible();
      await expect(page.getByRole("status", { name: /^Loading chart: / })).not.toHaveCount(0);
      // One status per chart, not one per bar.
      const status = await slot.evaluate((el) => el.querySelectorAll("[role=status]").length);
      expect(status).toBe(0);
      expect((await slot.boundingBox())!.height).toBeCloseTo(256, 0);
    });

    const before = await slot.evaluate((el) => {
      const figure = el.closest("figure")!;
      return {
        top: figure.getBoundingClientRect().top,
        height: figure.getBoundingClientRect().height,
      };
    });

    await test.step("everything but the drawing is already there", async () => {
      const figure = slot.locator("xpath=ancestor::figure");
      await expect(figure.getByText(/Lowest impact ratio/)).toBeVisible();
      await expect(figure.getByText("Show the data table")).toBeVisible();
    });

    await test.step("under reduced motion the skeleton does not shimmer in a loop", async () => {
      const motion = await slot
        .locator(".skeleton-shimmer")
        .first()
        .evaluate((el) => {
          const style = getComputedStyle(el);
          return { duration: style.animationDuration, count: style.animationIterationCount };
        });
      expect(parseFloat(motion.duration)).toBeLessThan(0.05);
      expect(motion.count).toBe("1");
    });

    await test.step("the chart replaces it, the box keeps its size and nothing shifts", async () => {
      await expect(page.locator(".recharts-responsive-container").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole("status", { name: /^Loading chart: / })).toHaveCount(0);
      const figure = page.locator("figure").filter({ hasText: "Shortlist rate by" }).first();
      const after = await figure.evaluate((el) => ({
        top: el.getBoundingClientRect().top,
        height: el.getBoundingClientRect().height,
      }));
      expect(after.height).toBeCloseTo(before.height, 0);
      expect(after.top).toBeCloseTo(before.top, 0);
      expect(await shifts()).toBeLessThan(0.02);
    });

    expect(held.held).toBeGreaterThan(0);
  });

  test("the data table can be opened with the keyboard while the chart is still loading", async ({
    page,
  }) => {
    await holdRecharts(page, { delayMs: 4000 });
    await signIn(page, PRIYA, "/fairness");
    await expect(page.getByRole("status", { name: /^Loading chart: / }).first()).toBeVisible();

    const summary = page.getByText("Show the data table").first();
    await summary.focus();
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    const table = page.getByRole("table", { name: /: data$/ }).first();
    await expect(table).toBeVisible();
    // Still loading: the table is the way in until the drawing arrives.
    await expect(page.getByRole("status", { name: /^Loading chart: / }).first()).toBeVisible();
  });

  test("if the drawing code can't be fetched, the page says so and keeps its table", async ({
    page,
  }) => {
    await holdRecharts(page, { fail: true });
    await signIn(page, PRIYA, "/fairness");

    const alert = page.getByRole("alert").filter({ hasText: "Couldn't load the chart" }).first();
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(alert).toContainText("The table below has the same numbers.");
    await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();

    const summary = page.getByText("Show the data table").first();
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("table", { name: /: data$/ }).first()).toBeVisible();
  });
});

test("Try again loads the chart once the network is back", async ({ page }) => {
  let failing = true;
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (failing && body.includes(RECHARTS_MARKER)) return route.abort("failed");
    return route.fulfill({ response, body });
  });
  await signIn(page, PRIYA, "/fairness");
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't load the chart" }).first()
  ).toBeVisible({ timeout: 15_000 });

  failing = false;
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.locator(".recharts-responsive-container").first()).toBeVisible({
    timeout: 15_000,
  });
});

test.describe("with motion allowed", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the skeleton shimmers, and the chart still arrives without a shift", async ({ page }) => {
    await holdRecharts(page, { delayMs: 2000 });
    const shifts = await watchShifts(page);
    await signIn(page, PRIYA, "/fairness");

    const bar = page
      .getByRole("status", { name: /^Loading chart: / })
      .locator(".skeleton-shimmer")
      .first();
    await expect(bar).toBeVisible();
    const motion = await bar.evaluate((el) => getComputedStyle(el).animationIterationCount);
    expect(motion).toBe("infinite");

    await expect(page.locator(".recharts-responsive-container").first()).toBeVisible({
      timeout: 15_000,
    });
    expect(await shifts()).toBeLessThan(0.02);
  });
});
