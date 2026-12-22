import { expect, test, type Page } from "@playwright/test";
import { DANIEL, signIn } from "./support/personas";

/**
 * F-28, viewer: Daniel Novak, the hiring manager, reads shortlists and decides nothing. The
 * screens he can reach must not render a single control that writes (docs/scope.md §4). The API
 * refuses those writes anyway; this checks that the page doesn't offer them.
 */

const JOB = "Senior Backend Engineer";

async function openShortlist(page: Page) {
  await signIn(page, DANIEL, "/jobs");
  await page.getByLabel(/Search jobs/).fill(JOB);
  await page.getByRole("link", { name: JOB }).first().click();
  await page.getByRole("link", { name: "Shortlist" }).click();
  await expect(page.getByRole("heading", { name: "Shortlist", level: 1 })).toBeVisible();
}

test("sees the shortlist Maya made, with the reasons for each score", async ({ page }) => {
  await openShortlist(page);

  // Maya shortlisted four candidates and moved the first of them to interview (L-32).
  const list = page.getByRole("region", { name: /^Ranked/ });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await expect(list.getByText("Stage: Interview")).toHaveCount(1);
  await expect(list.getByText("Stage: Shortlisted")).toHaveCount(3);
  await expect(page.getByRole("note", { name: "About these scores" })).toBeVisible();

  // The explanation is read-only content, and he can open it.
  await list
    .getByRole("button", { name: /^Why this score: / })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the shortlist has no control that changes anything", async ({ page }) => {
  await openShortlist(page);
  await expect(page.getByRole("region", { name: /^Ranked/ }).getByRole("listitem")).toHaveCount(4);

  // No stage dropdowns (a stage is shown, not chosen), switches or text fields.
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  // The only boxes to tick pick candidates to compare side by side, which saves nothing.
  for (const box of await page.getByRole("checkbox").all()) {
    await expect(box).toHaveAccessibleName(/^Compare /);
  }
  // No buttons or links to reject, move, edit, delete, upload or add.
  for (const name of [
    /reject/i,
    /move/i,
    /edit/i,
    /delete/i,
    /remove/i,
    /upload/i,
    /add candidate/i,
    /new job/i,
    /invite/i,
    /archive/i,
    /close job/i,
  ]) {
    await expect(page.getByRole("button", { name }), `button ${name}`).toHaveCount(0);
    await expect(page.getByRole("link", { name }), `link ${name}`).toHaveCount(0);
  }
});

test("the job page offers no edit, close or ranked-list controls", async ({ page }) => {
  await signIn(page, DANIEL, "/jobs");
  await expect(page.getByRole("link", { name: "New job" })).toHaveCount(0);

  await page.getByLabel(/Search jobs/).fill(JOB);
  await page.getByRole("link", { name: JOB }).first().click();
  await expect(page.getByRole("heading", { name: JOB, level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Shortlist" })).toBeVisible();
  for (const name of ["Edit", "Close job", "Archive", "Ranked candidates"]) {
    await expect(page.getByRole("button", { name }), name).toHaveCount(0);
    await expect(page.getByRole("link", { name }), name).toHaveCount(0);
  }
});

test("the navigation and the staff pages are closed to a viewer", async ({ page }) => {
  await signIn(page, DANIEL);
  const nav = page.getByRole("navigation").first();
  for (const name of ["Candidates", "Team", "Audit log", "Fairness", "Data retention"]) {
    await expect(nav.getByRole("link", { name }), name).toHaveCount(0);
  }

  for (const path of ["/users", "/audit", "/fairness", "/retention", "/candidates"]) {
    await page.goto(path);
    await expect(page.getByText(/don't have access/i).first(), path).toBeVisible();
  }
});
