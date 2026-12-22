import { expect, test, type Page } from "@playwright/test";

/**
 * F-29: the hiring-manager flow on a phone: the shortlist, the score explanation and the compare
 * view. For each width from a small phone to a large one: nothing sticks out sideways, every
 * control is at least 44px in both directions (WCAG 2.5.5, "comfortable"; 2.5.8 asks 24px), and
 * no text is below 12px. Measured in the browser, so it follows whatever the CSS really does.
 */

const VIEWER = { email: "viewer@demo.com", password: "DevOnly123!" };
const JOB = "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
const APPLICATIONS = "b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5c,b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5d";
const MIN_TARGET = 44;
const MIN_TEXT = 12;

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(VIEWER.email);
  await page.getByLabel("Password").fill(VIEWER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
}

/** Everything that breaks the phone rules on the page as it is now, as readable lines. */
async function problems(page: Page): Promise<string[]> {
  await page.waitForLoadState("networkidle");
  return page.evaluate(
    ({ minTarget, minText }) => {
      const found: string[] = [];
      const viewport = window.innerWidth;
      const visible = (el: Element) => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        return (
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          box.width > 0 &&
          box.height > 0
        );
      };
      const describe = (el: Element) =>
        `<${el.tagName.toLowerCase()}> "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
      const inScroller = (el: Element) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const overflow = getComputedStyle(p).overflowX;
          if ((overflow === "auto" || overflow === "scroll") && p.scrollWidth > p.clientWidth) {
            return true;
          }
        }
        return false;
      };

      if (document.documentElement.scrollWidth > viewport + 1) {
        found.push(`the page scrolls sideways (${document.documentElement.scrollWidth}px)`);
      }
      for (const el of document.querySelectorAll("body *")) {
        if (!visible(el) || inScroller(el)) continue;
        const box = el.getBoundingClientRect();
        if (box.right > viewport + 1 || box.left < -1) {
          found.push(
            `sticks out sideways: ${describe(el)} (${Math.round(box.left)}→${Math.round(box.right)})`
          );
        }
      }

      const controls =
        "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem]";
      for (const el of document.querySelectorAll(controls)) {
        if (!visible(el) || el.closest("[aria-hidden=true]") || el.classList.contains("sr-only")) {
          continue;
        }
        // A checkbox is operated through its label, which is the target.
        const target = el.closest("label") ?? el;
        const box = target.getBoundingClientRect();
        if (box.width < minTarget - 0.5 || box.height < minTarget - 0.5) {
          found.push(`target ${Math.round(box.width)}×${Math.round(box.height)}: ${describe(el)}`);
        }
      }

      const small = new Set<string>();
      for (const el of document.querySelectorAll("body *")) {
        if (!visible(el) || el.children.length > 0) continue;
        const text = (el.textContent ?? "").trim();
        if (text && parseFloat(getComputedStyle(el).fontSize) < minText) {
          small.add(`text ${getComputedStyle(el).fontSize}: "${text.slice(0, 40)}"`);
        }
      }
      return [...found, ...small];
    },
    { minTarget: MIN_TARGET, minText: MIN_TEXT }
  );
}

for (const width of [320, 360, 390]) {
  test.describe(`a ${width}px phone`, () => {
    test.use({ viewport: { width, height: 760 }, reducedMotion: "reduce" });

    test("the shortlist", async ({ page }) => {
      await signIn(page);
      await page.goto(`/jobs/${JOB}/shortlist`);
      await expect(page.getByRole("heading", { name: "Shortlist", level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Why this score/ }).first()).toBeVisible();
      expect(await problems(page)).toEqual([]);
    });

    test("the score explanation panel", async ({ page }) => {
      await signIn(page);
      await page.goto(`/jobs/${JOB}/shortlist`);
      await page
        .getByRole("button", { name: /^Why this score/ })
        .first()
        .click();
      await expect(page.getByRole("dialog", { name: "Score explanation" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Close score explanation" })).toBeVisible();
      expect(await problems(page)).toEqual([]);
    });

    test("the compare view", async ({ page }) => {
      await signIn(page);
      await page.goto(`/jobs/${JOB}/compare?ids=${APPLICATIONS}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText("hybrid-1.2.0").first()).toBeVisible();
      expect(await problems(page)).toEqual([]);
    });
  });
}
