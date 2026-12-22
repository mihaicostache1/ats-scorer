import { expect, test } from "@playwright/test";
import { cvPdf } from "./support/pdf";
import { MAYA, signIn, unique } from "./support/personas";

/**
 * F-28, recruiter: Maya Collins runs the hiring work, against the real API and the L-32 data.
 * Every test makes what it needs under a name of its own, or takes a candidate nobody has decided
 * on yet, so the order of the tests and earlier runs don't matter.
 */

test("creates a job, edits it and closes it", async ({ page }) => {
  const title = unique("E2E Platform Engineer");
  await signIn(page, MAYA, "/jobs");

  await test.step("a job needs a title and a description", async () => {
    await page.getByRole("link", { name: "New job" }).click();
    await page.getByRole("button", { name: "Create job" }).click();
    await expect(page.getByText("Enter a job title")).toBeVisible();
    await expect(page.getByText("Enter a job description")).toBeVisible();
  });

  await test.step("the new job opens as a draft, with its skills", async () => {
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Description").fill("Keep the platform healthy and the deploys boring.");
    const required = page.getByLabel("Required skills");
    await required.fill("Kubernetes");
    await required.press("Enter");
    await page.getByRole("button", { name: "Create job" }).click();

    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    await expect(page.getByText("Draft", { exact: true })).toBeVisible();
    await expect(page.getByText("Kubernetes")).toBeVisible();
  });

  await test.step("an edit is saved", async () => {
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("Title").fill(`${title} II`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: `${title} II`, level: 1 })).toBeVisible();
  });

  await test.step("closing asks first, then the job is closed", async () => {
    await page.getByRole("button", { name: "Close job" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Close job" }).click();
    await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  });

  await test.step("the list still has it, now as closed", async () => {
    await page.goto("/jobs");
    await page.getByLabel(/Search jobs/).fill(`${title} II`);
    await expect(page.getByRole("link", { name: `${title} II` })).toBeVisible();
  });
});

test("uploads a CV, reviews what the parser read and corrects it", async ({ page }) => {
  const name = unique("E2E Candidate");
  const email = `e2e-${Date.now().toString(36)}@example.com`;
  await signIn(page, MAYA, "/candidates");

  await test.step("add the candidate", async () => {
    await page.getByRole("button", { name: "Add candidate" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a candidate" });
    await dialog.getByLabel("Full name").fill(name);
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByRole("button", { name: "Add candidate" }).click();
    await page.getByRole("button", { name: "Open new candidate" }).click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  });

  const file = cvPdf(name, email);
  const cvs = page.getByRole("region", { name: "CVs" });

  await test.step("upload a PDF: the worker extracts and parses it", async () => {
    await page.getByLabel("Choose PDF").setInputFiles(file);
    const row = cvs.getByRole("listitem").filter({ hasText: file.name });
    // Either outcome is a parsed CV a person can review; which one depends on the parser's
    // confidence, not on anything this test controls.
    await expect(row.getByText(/^Parsed/)).toBeVisible({ timeout: 90_000 });
    await row.getByRole("link", { name: /^Review/ }).click();
  });

  await test.step("the review page shows the PDF beside what the parser read", async () => {
    await expect(page.getByRole("heading", { name: "Review parsed CV", level: 1 })).toBeVisible();
    await expect(page.getByTitle(`Original CV: ${file.name}`)).toBeAttached();
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(email);
    await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("+44 20 7946 0958");
    await expect(page.getByLabel("Skill 1 as written")).toHaveValue("Python");
  });

  await test.step("a correction is saved and survives a reload", async () => {
    // The parser can't tell a name line from a heading, so the name field is the one to fix.
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Phone", { exact: true }).fill("+44 20 7946 0001");
    await page.getByRole("button", { name: /^(Save corrections|Confirm as correct)$/ }).click();
    await expect(page.getByText("Corrections saved")).toBeVisible();
    await expect(page.getByText(/Last reviewed/)).toBeVisible();

    await page.reload();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("+44 20 7946 0001");
  });
});

test("reads the ranked list and rejects a candidate with a reason", async ({ page }) => {
  await signIn(page, MAYA, "/jobs");
  // DevOps Engineer is a job Maya has made no decisions on yet (L-32).
  await page.getByLabel(/Search jobs/).fill("DevOps Engineer");
  await page.getByRole("link", { name: "DevOps Engineer" }).first().click();
  await page.getByRole("link", { name: "Ranked candidates" }).click();
  await expect(page.getByRole("heading", { name: "Ranked candidates", level: 1 })).toBeVisible();

  const ranked = page.getByRole("region", { name: /^Ranked/ });
  // The list is sorted by score, highest first, and every row says why. Take the best candidate
  // nobody has decided on: a rerun against the same data finds the earlier rejections above.
  const firstRow = ranked
    .getByRole("row")
    .filter({ has: page.getByRole("combobox") })
    .first();
  await expect(firstRow.getByRole("button", { name: /^Why this score: / })).toBeVisible();
  const candidate = (await firstRow.getByRole("link").first().innerText()).trim();
  const stage = page.getByLabel(`Stage for ${candidate}`);

  await test.step("choosing Rejected asks for a reason first", async () => {
    await stage.selectOption({ label: "Rejected" });
    const dialog = page.getByRole("dialog", { name: `Reject ${candidate}` });
    await expect(dialog).toBeVisible();

    // The reason is required: nothing is sent without one.
    await dialog.getByRole("button", { name: `Reject ${candidate}` }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Choose a reason to reject this candidate.");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("radio").first().check();
    await dialog.getByLabel(/^Note/).fill("Closed by the seeded end-to-end test.");
    await dialog.getByRole("button", { name: `Reject ${candidate}` }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step("the rejection is saved, and it is final", async () => {
    const decided = page.getByRole("row").filter({ hasText: candidate });
    await expect(decided.getByText(/Stage: Rejected/)).toBeVisible();
    await expect(page.getByLabel(`Stage for ${candidate}`)).toHaveCount(0);

    // Still rejected after a reload: it came from the server, not from the page.
    await page.reload();
    await expect(page.getByRole("button", { name: /^Rejected\s*, \d+ candidates?/ })).toBeVisible();
    await page.getByRole("button", { name: /^Rejected\s*, \d+ candidates?/ }).click();
    const rejected = page.getByRole("row").filter({ hasText: candidate });
    await expect(rejected.getByText(/Stage: Rejected/)).toBeVisible();
    await expect(page.getByLabel(`Stage for ${candidate}`)).toHaveCount(0);
  });
});
