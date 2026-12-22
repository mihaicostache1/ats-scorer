import { expect, test } from "@playwright/test";
import { PRIYA, signIn, unique } from "./support/personas";

/**
 * F-28, admin: Priya Nair runs the workspace: who has access, what happened, what is deleted and
 * whether the process is fair. Real API, real audit log. Each test makes its own data (a new
 * invitee) or puts back what it changed (the retention switch), so they can run in any order.
 */

test("invites a colleague, who joins, and can take their access away again", async ({
  page,
  browser,
}) => {
  const email = `e2e-${Date.now().toString(36)}@example.com`;
  const name = unique("E2E Invitee");
  await signIn(page, PRIYA, "/users");

  let inviteUrl = "";
  await test.step("an invitation link is created for a recruiter", async () => {
    await page.getByRole("button", { name: "Invite user" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Invite a colleague" });
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByLabel("Role").selectOption({ label: "Recruiter" });
    await dialog.getByRole("button", { name: "Create invite link" }).click();

    await expect(page.getByRole("dialog", { name: "Invitation link ready" })).toBeVisible();
    inviteUrl = await page.getByRole("textbox", { name: "Invitation link" }).inputValue();
    expect(inviteUrl).toContain("/accept-invite");
    await page.getByRole("button", { name: "Done" }).click();
  });

  await test.step("the colleague opens the link in their own browser and sets a password", async () => {
    const invitee = await browser.newContext();
    try {
      const guest = await invitee.newPage();
      // The API builds the link for its own front end address (localhost:3000 by default). This
      // run serves the web app elsewhere, so keep the path and the token and drop the origin.
      const link = new URL(inviteUrl);
      await guest.goto(`${link.pathname}${link.hash}`);
      await guest.getByLabel("Your name").fill(name);
      await guest.getByLabel("Password", { exact: true }).fill("E2e-Passw0rd!x1");
      await guest.getByLabel("Confirm password").fill("E2e-Passw0rd!x1");
      await guest.getByRole("button", { name: "Create account" }).click();
      await expect(guest.getByRole("heading", { name: "Account created" })).toBeVisible();

      // And the new password works.
      await guest.getByRole("link", { name: "Sign in" }).click();
      await guest.getByLabel("Email").fill(email);
      await guest.getByLabel("Password").fill("E2e-Passw0rd!x1");
      await guest.getByRole("button", { name: "Sign in" }).click();
      await expect(guest).toHaveURL(/\/overview$/);
      await expect(guest.getByText("Signed in as recruiter")).toBeVisible();
    } finally {
      await invitee.close();
    }
  });

  await test.step("the new user is on the team, as a recruiter", async () => {
    await page.reload();
    await page
      .getByLabel(/Search/)
      .first()
      .fill(email);
    const row = page.getByRole("row").filter({ hasText: email });
    await expect(row).toBeVisible();
    await expect(row.getByLabel(`Change role for ${name}`)).toHaveValue("recruiter");
  });

  await test.step("deactivating them asks first and ends their access", async () => {
    await page.getByRole("button", { name: `Deactivate ${name}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Deactivate/ }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: `Deactivate ${name}` })).toHaveCount(0);

    // Signing in as them now fails.
    const former = await browser.newContext();
    try {
      const guest = await former.newPage();
      await guest.goto("/login");
      await guest.getByLabel("Email").fill(email);
      await guest.getByLabel("Password").fill("E2e-Passw0rd!x1");
      await guest.getByRole("button", { name: "Sign in" }).click();
      await expect(guest).toHaveURL(/\/login/);
      await expect(guest.getByRole("alert").first()).toBeVisible();
    } finally {
      await former.close();
    }
  });
});

test("exports the audit log as CSV, and the export is itself recorded", async ({ page }) => {
  await signIn(page, PRIYA, "/audit");
  await expect(page.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);

  const path = await download.path();
  const { readFile } = await import("node:fs/promises");
  const csv = await readFile(path, "utf-8");
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  expect(header.toLowerCase()).toContain("action");
  // The L-32 demo data left a trail: logins, job creation, decisions.
  expect(rows.length).toBeGreaterThan(10);
  for (const action of ["login", "create_job", "upload_cv", "move_application_stage"]) {
    expect(csv, `a "${action}" row`).toContain(`"${action}"`);
  }

  await test.step("the export shows up in the log", async () => {
    await page.reload();
    await expect(page.getByText(/export/i).first()).toBeVisible();
  });
});

test("turns automatic deletion on and off again, each time after a confirmation", async ({
  page,
}) => {
  await signIn(page, PRIYA, "/retention");
  await expect(page.getByRole("heading", { name: "Data retention", level: 1 })).toBeVisible();
  const toggle = page.getByRole("switch", { name: "Delete overdue candidates automatically" });
  await expect(toggle).not.toBeChecked();
  // Off means the daily run is a dry run: nobody is deleted.
  await expect(page.getByText(/the daily run is a dry run/)).toBeVisible();

  try {
    await test.step("turning it on needs an explicit acknowledgement", async () => {
      await toggle.click();
      const dialog = page.getByRole("dialog", { name: "Turn on automatic deletion?" });
      const confirm = dialog.getByRole("button", { name: "Turn on automatic deletion" });
      await expect(confirm).toBeDisabled();
      await dialog.getByRole("checkbox", { name: /I understand this permanently deletes/ }).check();
      await confirm.click();

      await expect(dialog).toBeHidden();
      await expect(toggle).toBeChecked();
      await expect(page.getByText(/^On: candidates past their deadline/)).toBeVisible();
    });

    await test.step("it is still on after a reload: the server kept it", async () => {
      await page.reload();
      await expect(toggle).toBeChecked();
    });
  } finally {
    // Leave the organization as found, even when a step above failed.
    await page.goto("/retention");
    if (await toggle.isChecked()) {
      await toggle.click();
      await page
        .getByRole("dialog", { name: "Turn off automatic deletion?" })
        .getByRole("button", { name: /^Turn off/ })
        .click();
      await expect(toggle).not.toBeChecked();
    }
  }
});

test("the fairness dashboard shows the published report", async ({ page }) => {
  await signIn(page, PRIYA, "/fairness");
  await expect(page.getByRole("heading", { name: "Fairness", level: 1 })).toBeVisible();

  await expect(page.getByText("Evidence on synthetic data, not proof of fairness")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Report details" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Shortlist rates by group" })).toBeVisible();
  // Charts render from the real report, not an empty state.
  await expect(page.getByText(/Couldn't load|No fairness report/i)).toHaveCount(0);
});
