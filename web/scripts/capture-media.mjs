/**
 * F-32: captures the README's screenshots and walkthrough GIF from the L-32 demo organization.
 *
 *   # 1. A fresh demo back end (the dev stack, or the throwaway one: scripts/e2e-stack.sh up)
 *   # 2. The web app built against it, with the demo flag on, and served:
 *   NEXT_PUBLIC_MOCK_API=false NEXT_PUBLIC_DEMO_DATA=true \
 *     NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1 npm run build
 *   npm run start -- -p 3100        # the API must accept this origin (docker-compose.e2e.yml does)
 *   # 3. From web/:
 *   npm run capture:media           # writes ../docs/media/screenshots/*.png and walkthrough.gif
 *
 * Options (environment): WEB_URL (default http://localhost:3100), OUT_DIR (default ../docs/media),
 * ONLY=screenshots or ONLY=gif. The GIF needs ffmpeg on the PATH.
 *
 * Everything on screen is synthetic (the Larkfield Software demo). The pipeline board (F-31) is
 * included when the build has it: its screenshot is taken, and the GIF ends by moving one candidate
 * to Shortlisted by mouse and then puts them back, so the demo data ends as it started (the audit
 * log keeps the two moves). Without the board, the GIF is read-only. Screenshots come first, so
 * they never show that move.
 *
 * What was captured, and at what size, is listed in docs/media/README.md.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.WEB_URL ?? "http://localhost:3100";
const OUT = resolve(process.env.OUT_DIR ?? join(HERE, "..", "..", "docs", "media"));
const SHOTS = join(OUT, "screenshots");
const ONLY = process.env.ONLY ?? "all";
const PASSWORD = process.env.DEMO_PASSWORD ?? "DevOnly123!";
const VIEWPORT = { width: 1440, height: 900 };
const JOB = "Senior Backend Engineer";

mkdirSync(SHOTS, { recursive: true });
// Full Chromium, not the headless shell: only it renders the PDF beside the parsed CV.
const browser = await chromium.launch({ channel: "chromium" }).catch(() => {
  console.log("  (full Chromium is missing: the CV review will show an empty PDF pane)");
  return chromium.launch();
});

/** Writes a PNG, recompressed without loss when `sharp` is there (it comes with Next.js). */
async function save(page, name, options = {}) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(2500); // fonts, data and glass layers settle
  const buffer = await page.screenshot(options);
  let out = buffer;
  try {
    const sharp = (await import("sharp")).default;
    out = await sharp(buffer).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  } catch {
    // No sharp: keep the plain PNG.
  }
  writeFileSync(join(SHOTS, `${name}.png`), out);
  console.log(`  ${name}.png  ${(out.length / 1024).toFixed(0)} KB`);
}

async function signIn(page, email) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/overview/, { timeout: 30_000 });
}

async function newPage(email, contextOptions = {}) {
  // Reduced motion: no entrance animation can be caught half-way in a screenshot.
  const context = await browser.newContext({
    viewport: VIEWPORT,
    reducedMotion: "reduce",
    ...contextOptions,
  });
  const page = await context.newPage();
  if (email) await signIn(page, email);
  return { context, page };
}

async function openJob(page, title = JOB) {
  await page.goto(`${BASE}/jobs`);
  await page.getByRole("link", { name: title }).first().click();
  await page.getByRole("heading", { name: title, level: 1 }).waitFor();
  return page.url();
}

/** Whether this build has the pipeline board (F-31). */
async function hasBoard(page, job) {
  await page.goto(`${job}/pipeline`);
  return page
    .getByRole("button", { name: /^Drag / })
    .first()
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
}

async function screenshots() {
  console.log("Screenshots");
  // Signed out
  {
    const { context, page } = await newPage(null);
    await page.goto(`${BASE}/login`);
    await save(page, "01-sign-in");
    await context.close();
  }
  // Maya, the recruiter
  const maya = await newPage("maya@larkfield.example");
  {
    const { page } = maya;
    await save(page, "02-overview");
    const job = await openJob(page);
    await page.goto(`${job}/candidates`);
    await page.getByRole("heading", { name: "Ranked candidates" }).waitFor();
    await save(page, "03-ranked-candidates");
    await page
      .getByRole("button", { name: /Why this score/ })
      .first()
      .click();
    await page.getByRole("dialog", { name: /Score explanation/ }).waitFor();
    await save(page, "04-score-explanation");
    await page.keyboard.press("Escape");

    // A candidate around fifth place, and the CV review with the PDF beside the parsed fields.
    await page.locator('a[href^="/candidates/"]').nth(4).click();
    await page.waitForURL(/\/candidates\/[^/]+$/);
    await page
      .getByRole("link", { name: /^Review .+\.pdf$/ })
      .first()
      .click()
      .catch(() => console.log("  (no Review link on this profile)"));
    await page.getByRole("heading", { name: /Review parsed CV/ }).waitFor({ timeout: 15_000 });
    await save(page, "05-cv-review");

    if (await hasBoard(page, job)) await save(page, "06-pipeline-board");
    else console.log("  06-pipeline-board.png skipped: this build has no pipeline board");
  }
  await maya.context.close();

  // Daniel, the hiring manager: two candidates side by side.
  const daniel = await newPage("daniel@larkfield.example");
  {
    const { page } = daniel;
    const job = await openJob(page);
    await page.goto(`${job}/shortlist`);
    await page.getByRole("heading", { name: "Shortlist", level: 1 }).waitFor();
    const boxes = page.getByRole("checkbox");
    await boxes.nth(0).click({ force: true }); // the box animates, so it is never "stable"
    await boxes.nth(1).click({ force: true });
    // With two chosen, "Compare" becomes a link to the comparison.
    await page.getByRole("link", { name: "Compare", exact: true }).click();
    await page.waitForURL(/\/compare/);
    await page.getByText("Score breakdown").first().waitFor();
    await save(page, "07-compare");
  }
  await daniel.context.close();

  // Priya, the admin
  const priya = await newPage("priya@larkfield.example");
  {
    const { page } = priya;
    await page.goto(`${BASE}/audit`);
    await page.getByRole("heading", { name: /Audit log/ }).waitFor();
    // Maya's decisions, not the sign-ins of the people taking this screenshot.
    await page.getByRole("combobox").nth(1).selectOption({ label: "Stage changed" });
    await page
      .getByText(/Moved an application/)
      .first()
      .waitFor();
    await save(page, "08-audit-log");
    await page.goto(`${BASE}/fairness`);
    await page.getByRole("heading", { name: "Fairness", level: 1 }).waitFor();
    await save(page, "09-fairness");
  }
  await priya.context.close();
}

/** Maya's path, recorded: sign in, the ranked list, one explanation, a drag on the board. */
async function gif() {
  console.log("Walkthrough GIF");
  // Whether the build has the board is asked before recording, so a "not found" page never shows.
  const probe = await newPage("maya@larkfield.example");
  const board = await hasBoard(probe.page, await openJob(probe.page));
  await probe.context.close();
  const tmp = join(OUT, ".video");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const recording = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: tmp, size: VIEWPORT },
  });
  const page = await recording.newPage();
  const pause = (ms) => page.waitForTimeout(ms);
  let moved = "";

  await page.goto(`${BASE}/login`);
  await pause(1200);
  await page.getByLabel("Email").pressSequentially("maya@larkfield.example", { delay: 35 });
  await page.getByLabel("Password").pressSequentially(PASSWORD, { delay: 25 });
  await pause(400);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/overview/);
  await pause(1600);
  await page.getByRole("link", { name: "Jobs" }).first().click();
  await page.getByRole("link", { name: JOB }).first().click();
  await page.getByRole("heading", { name: JOB, level: 1 }).waitFor();
  await pause(1200);
  const job = page.url();
  await page.getByRole("link", { name: "Ranked candidates" }).click();
  await page.getByRole("heading", { name: "Ranked candidates" }).waitFor();
  await pause(1500);
  await page.mouse.wheel(0, 700);
  await pause(1500);
  await page
    .getByRole("button", { name: /Why this score/ })
    .first()
    .click();
  await page.getByRole("dialog", { name: /Score explanation/ }).waitFor();
  await pause(1800);
  await page.getByRole("dialog").locator("*").first().hover();
  await page.mouse.wheel(0, 500);
  await pause(1800);
  await page.keyboard.press("Escape");
  await pause(600);

  if (!board) {
    // Read-only ending: the top candidate's parsed CV beside the PDF.
    await page.goto(`${job}/candidates`);
    await page.locator('a[href^="/candidates/"]').first().click();
    await page.waitForURL(/\/candidates\/[^/]+$/);
    await pause(1500);
    await page
      .getByRole("link", { name: /^Review .+\.pdf$/ })
      .first()
      .click();
    await page.getByRole("heading", { name: /Review parsed CV/ }).waitFor();
    await pause(3500);
    return finishGif(recording, page, "");
  }
  await pause(1600);
  const handle = page.getByRole("button", { name: /^Drag / }).first();
  moved = ((await handle.getAttribute("aria-label")) ?? "").replace(/^Drag /, "");
  const from = await handle.boundingBox();
  const to = await page.getByRole("heading", { name: "Shortlisted" }).boundingBox();
  if (!from || !to) throw new Error("The board is not laid out as expected.");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 6 });
  await page.mouse.move(to.x + 120, to.y + 140, { steps: 30 });
  await pause(700);
  await page.mouse.up();
  await pause(2400);

  await finishGif(recording, page, moved, job);
}

/** Closes the recording, converts it, and puts a moved candidate back (when there is one). */
async function finishGif(recording, page, moved, job) {
  const video = page.video();
  await recording.close();
  const source = await video.path();
  const tmp = join(OUT, ".video");

  const gifPath = join(OUT, "walkthrough.gif");
  const filter =
    "fps=8,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=72:stats_mode=diff[p];" +
    "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle";
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", source, "-vf", filter, gifPath], {
    stdio: "inherit",
  });
  rmSync(tmp, { recursive: true, force: true });
  console.log(`  walkthrough.gif  ${(statSync(gifPath).size / 1024 / 1024).toFixed(1)} MB`);

  if (!moved) return;
  // Put the candidate back where they were, so the demo is as it was.
  const { context, page: back } = await newPage("maya@larkfield.example");
  await back.goto(`${job}/pipeline`);
  await back.getByRole("button", { name: `Move ${moved} to another stage` }).click();
  await back.getByRole("menuitem", { name: "Applied" }).click();
  await back
    .getByText(new RegExp(`Moved ${moved}`))
    .first()
    .waitFor({ timeout: 15_000 });
  await context.close();
  console.log(`  ${moved} is back in Applied`);
}

try {
  if (ONLY === "all" || ONLY === "screenshots") await screenshots();
  if (ONLY === "all" || ONLY === "gif") await gif();
} finally {
  await browser.close();
}
console.log("Files in", OUT, readdirSync(SHOTS).length, "screenshots");
