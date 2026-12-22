import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * F-27: the accessibility regression suite (WCAG 2.2 AA). It runs against the production build with
 * the MSW mocks, like the other e2e tests, so it needs no API. What the mocks don't cover (the
 * audit data and the F-25 and F-26 pages) is scanned against the real API by
 * `accessibility-live.spec.ts`. Findings, fixes and the manual checks that can't be automated are in
 * docs/accessibility.md.
 *
 * `bypassCSP` is for the scans only: they inject a stylesheet that makes glass surfaces opaque.
 */
test.use({ bypassCSP: true });

const ADMIN = { email: "admin@demo.com", password: "DevOnly123!" };
const RECRUITER = { email: "recruiter@demo.com", password: "DevOnly123!" };

const JOB = "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
const ALEX = "f47ac10b-58cc-4372-a567-0e02b2c3d479";
const CV = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const APPLICATIONS = "b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5c,b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5d";

const PUBLIC_PAGES = ["/", "/login", "/register", "/session-expired"];
const WORKSPACE_PAGES = [
  "/overview",
  "/jobs",
  "/jobs/new",
  `/jobs/${JOB}`,
  `/jobs/${JOB}/edit`,
  `/jobs/${JOB}/candidates`,
  `/jobs/${JOB}/shortlist`,
  `/jobs/${JOB}/pipeline`,
  `/jobs/${JOB}/compare?ids=${APPLICATIONS}`,
  "/candidates",
  `/candidates/${ALEX}`,
  `/candidates/${ALEX}/cvs/${CV}/review`,
  "/users",
  "/how-scoring-works",
  "/fairness",
  "/dev/components",
];

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Glass surfaces become the opaque colours they fall back to, so contrast can be measured. */
const OPAQUE_GLASS = `
  .surface, .surface-overlay, .glass-bar { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
  .surface { background-color: var(--card) !important; }
  .surface-overlay, .glass-bar { background-color: var(--popover) !important; }
  .glass-bar-ink { background-color: #0a1022 !important; }
  body { background-image: none !important; }`;

async function signIn(page: Page, account = ADMIN) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/overview$/);
}

/** Waits for a page to settle: network quiet, and entrance animations over. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
}

/** A readable list of what axe found, so a failure says which element and why. */
async function violations(page: Page, rules?: string[]): Promise<string[]> {
  const builder = new AxeBuilder({ page });
  const result = await (rules ? builder.withRules(rules) : builder.withTags(WCAG_TAGS)).analyze();
  return result.violations.flatMap((v) =>
    v.nodes.map(
      (n) =>
        `${v.id} (${v.impact}): ${n.target.join(" ")}: ${n.failureSummary?.split("\n")[1]?.trim()}`
    )
  );
}

/** Every rule at once, then colour contrast again with glass made opaque (see OPAQUE_GLASS). */
async function expectNoViolations(page: Page, label: string) {
  const found = await violations(page);
  expect.soft(found, `${label}: axe`).toEqual([]);
  await page.addStyleTag({ content: OPAQUE_GLASS });
  expect.soft(await violations(page, ["color-contrast"]), `${label}: contrast, opaque`).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme, no motion`, () => {
    test.use({ colorScheme: scheme, reducedMotion: "reduce" });

    test("public pages have no axe violations", async ({ page }) => {
      for (const path of PUBLIC_PAGES) {
        await test.step(path, async () => {
          await page.goto(path);
          await settle(page);
          await expectNoViolations(page, path);
        });
      }
    });

    test("workspace pages have no axe violations", async ({ page }) => {
      test.setTimeout(180_000);
      await signIn(page);
      for (const path of WORKSPACE_PAGES) {
        await test.step(path, async () => {
          await page.goto(path);
          await settle(page);
          await expectNoViolations(page, path);
        });
      }
    });
  });
}

test.describe("dialogs, drawers and panels", () => {
  test.use({ reducedMotion: "reduce" });

  test("the open score explanation, rejection dialog and invite dialog pass axe", async ({
    page,
  }) => {
    await signIn(page);

    await page.goto(`/jobs/${JOB}/candidates`);
    await settle(page);
    await page
      .getByRole("button", { name: /^Why this score: / })
      .first()
      .click();
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await settle(page);
    await expectNoViolations(page, "score explanation");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    await page
      .getByRole("combobox", { name: "Stage for Alex Mercer" })
      .selectOption({ label: "Rejected" });
    await expect(page.getByRole("dialog", { name: /reject/i })).toBeVisible();
    // The reasons load a moment after it opens; scan the finished dialog.
    await expect(page.getByRole("radio").first()).toBeVisible();
    await settle(page);
    await expectNoViolations(page, "rejection dialog");
    await page.keyboard.press("Escape");

    await page.goto("/users");
    await settle(page);
    await page
      .getByRole("button", { name: /invite/i })
      .first()
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoViolations(page, "invite dialog");
  });
});

test.describe("keyboard and focus", () => {
  test("the skip link is the first stop, and takes focus to the main content", async ({ page }) => {
    await signIn(page);
    await page.goto("/jobs");
    await settle(page);

    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();

    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("app-main");
  });

  test("a dialog traps Tab, closes with Escape and hands focus back to what opened it", async ({
    page,
  }) => {
    await signIn(page, RECRUITER);
    await page.goto(`/jobs/${JOB}/candidates`);
    await settle(page);

    const stage = page.getByRole("combobox", { name: "Stage for Alex Mercer" });
    await stage.focus();
    await stage.selectOption({ label: "Rejected" });
    const dialog = page.getByRole("dialog", { name: /reject/i });
    await expect(dialog).toBeVisible();

    // Focus moves in at once, and never leaves, going forwards or backwards.
    await expect.poll(() => insideDialog(page)).toBe(true);
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(i % 5 === 4 ? "Shift+Tab" : "Tab");
      await frames(page);
      expect(await insideDialog(page), `Tab stop ${i + 1} is inside the dialog`).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(stage).toBeFocused();
  });

  test("the score panel opens from its button and returns focus there on Escape", async ({
    page,
  }) => {
    await signIn(page, RECRUITER);
    await page.goto(`/jobs/${JOB}/candidates`);
    await settle(page);

    const trigger = page.getByRole("button", { name: /^Why this score: / }).first();
    await trigger.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect.poll(() => insideDialog(page)).toBe(true);

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("every Tab stop on the main pages shows a focus indicator that isn't hidden", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signIn(page, RECRUITER);
    for (const path of ["/jobs", `/jobs/${JOB}/candidates`, "/candidates", `/candidates/${ALEX}`]) {
      await page.goto(path);
      await settle(page);
      const header = await page.locator("header").first().boundingBox();
      const seen = new Set<string>();
      for (let i = 0; i < 45; i++) {
        await page.keyboard.press("Tab");
        const stop = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
          const shadow = style.boxShadow !== "none" && style.boxShadow !== "";
          // A control may draw its focus on a parent (a labelled switch row) or via its border.
          const parent = el.closest("[class*='focus-within']");
          return {
            name: `${el.tagName.toLowerCase()} ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}`,
            indicated: outline || shadow || Boolean(parent),
            top: rect.top,
            bottom: rect.bottom,
            visible: rect.width > 0 && rect.height > 0,
            viewport: window.innerHeight,
            // Only content that scrolls can end up under the header; the skip link and the
            // sidebar are fixed in place.
            sticky: el.closest("main") === null,
          };
        });
        if (!stop || seen.has(stop.name)) continue;
        seen.add(stop.name);
        expect.soft(stop.indicated, `${path}: "${stop.name}" shows focus`).toBe(true);
        if (!stop.sticky && header) {
          // WCAG 2.4.11: not hidden behind the sticky header.
          expect
            .soft(stop.top, `${path}: "${stop.name}" is below the sticky header`)
            .toBeGreaterThanOrEqual(header.y + header.height - 1);
        }
      }
    }
  });

  test("CV upload: the file chooser is reachable by Tab, shows focus, and a bad file is announced", async ({
    page,
  }) => {
    await signIn(page, RECRUITER);
    await page.goto(`/candidates/${ALEX}`);
    await settle(page);

    const chooser = page.getByLabel("Choose PDF");
    for (
      let i = 0;
      i < 60 && !(await chooser.evaluate((el) => el === document.activeElement));
      i++
    ) {
      await page.keyboard.press("Tab");
    }
    await expect(chooser).toBeFocused();
    const ring = await chooser.evaluate((el) => getComputedStyle(el.closest("label")!).boxShadow);
    expect(ring, "the label draws the focus ring").not.toBe("none");

    // The zone is a labelled group whose hint is attached to it.
    const zone = page.getByRole("group", { name: "Upload a CV" });
    await expect(zone).toHaveAttribute("aria-describedby", /.+/);

    await chooser.setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not a pdf"),
    });
    await expect(page.getByRole("alert").filter({ hasText: /pdf/i })).toBeVisible();
  });

  test.describe("forced colours (Windows High Contrast)", () => {
    test.use({ forcedColors: "active" });

    test("focus is an outline, because the box-shadow ring is not drawn in this mode", async ({
      page,
    }) => {
      await signIn(page, RECRUITER);
      await page.goto("/jobs");
      await settle(page);
      for (const name of ["New job", "Search jobs by title or department"]) {
        const target =
          name === "New job" ? page.getByRole("link", { name }) : page.getByLabel(name);
        await target.focus();
        const outline = await target.evaluate((el) => {
          const s = getComputedStyle(el);
          return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
        });
        expect(outline.style, `${name} outline style`).toBe("solid");
        expect(outline.width, `${name} outline width`).toBeGreaterThanOrEqual(2);
      }
    });
  });
});

/**
 * Lets the focus manager finish. Base UI moves focus from its edge guards on the next animation
 * frame, which a person never outruns but a script does.
 */
const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  );

async function insideDialog(page: Page) {
  return page.evaluate(() => Boolean(document.activeElement?.closest("[role='dialog']")));
}

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  /** Loops that are feedback rather than decoration, and so are allowed to keep going. */
  const FEEDBACK = ".animate-spin, .animate-indeterminate";

  test("nothing on the main pages animates or transitions, apart from loading feedback", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signIn(page);
    for (const path of [...PUBLIC_PAGES.slice(0, 1), ...WORKSPACE_PAGES.slice(0, 11)]) {
      await page.goto(path);
      await settle(page);
      const offenders = await page.evaluate((feedback) => {
        const seconds = (value: string) =>
          Math.max(
            0,
            ...value.split(",").map((part) => parseFloat(part) * (part.includes("ms") ? 0.001 : 1))
          );
        const found: string[] = [];
        for (const el of Array.from(document.querySelectorAll("*"))) {
          for (const pseudo of [null, "::before", "::after"]) {
            const style = getComputedStyle(el, pseudo);
            const animates = style.animationName !== "none" && !el.matches(feedback);
            const longest = Math.max(
              seconds(style.animationDuration),
              seconds(style.transitionDuration)
            );
            const delayed = Math.max(seconds(style.animationDelay), seconds(style.transitionDelay));
            const loops = style.animationIterationCount === "infinite" && !el.matches(feedback);
            if (
              (animates || style.transitionProperty !== "all") &&
              (longest > 0.001 || delayed > 0.001 || loops)
            ) {
              found.push(
                `${el.tagName.toLowerCase()}${pseudo ?? ""}.${String(el.className).slice(0, 60)}`
              );
            }
          }
        }
        return found.slice(0, 8);
      }, FEEDBACK);
      expect.soft(offenders, `${path}: moving things under reduced motion`).toEqual([]);
    }
  });

  test("smooth scrolling is off", async ({ page }) => {
    await page.goto("/");
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)
    ).toBe("auto");
  });
});

test.describe("reflow at 320 CSS pixels (WCAG 1.4.10, 400% zoom)", () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });

  test("no page needs two-way scrolling", async ({ page }) => {
    test.setTimeout(180_000);
    const wide = async (path: string) => {
      await page.goto(path);
      await settle(page);
      const { scroll, inner } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect.soft(scroll, `${path} scrolls sideways`).toBeLessThanOrEqual(inner + 1);
    };
    for (const path of PUBLIC_PAGES) await wide(path);
    await signIn(page);
    // The CV review is a two-pane tool; it is checked separately in the manual walkthrough.
    for (const path of WORKSPACE_PAGES.filter(
      (p) => !p.includes("/review") && !p.startsWith("/dev")
    )) {
      await wide(path);
    }
  });
});

test.describe("sign-in and forms", () => {
  test("the sign-in form works with a password manager and paste (WCAG 3.3.8)", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", /username|email/);
    await expect(page.getByLabel("Password")).toHaveAttribute("autocomplete", "current-password");
    // Nothing blocks pasting into the password field.
    const blocked = await page.getByLabel("Password").evaluate((el) => {
      const event = new Event("paste", { cancelable: true, bubbles: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(blocked).toBe(false);
  });

  test("a field's error is announced, linked to the field, and focus goes to the first one", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto("/jobs/new");
    await settle(page);
    await page
      .getByRole("button", { name: /create job|save/i })
      .first()
      .click();

    const invalid = page.locator("[aria-invalid='true']").first();
    await expect(invalid).toBeVisible();
    await expect(invalid).toBeFocused();
    const described = await invalid.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    for (const id of described!.split(" ")) {
      await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
    }
  });
});
