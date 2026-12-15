import { expect, test, type Page } from "@playwright/test";

// The two admin-facing pages added after the first demo: both must load from the MSW mocks.
const PASSWORD = "DevOnly123!";

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an admin sees how scoring works, with the model switcher, in the default demo", async ({
  page,
}) => {
  await signIn(page, "admin@demo.com", "/how-scoring-works");
  await expect(page.getByRole("heading", { name: "How scoring works", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The model in use" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What a score is made of" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Switch the active model" })).toBeVisible();
  await expect(page.getByLabel("Scoring model")).toBeVisible();
});

test("a recruiter reads how scoring works but gets no model switcher", async ({ page }) => {
  await signIn(page, "recruiter@demo.com", "/how-scoring-works");
  await expect(page.getByRole("heading", { name: "What a score is made of" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Switch the active model" })).toHaveCount(0);
});

test("an admin sees the fairness reports in the default demo", async ({ page }) => {
  await signIn(page, "admin@demo.com", "/fairness");
  await expect(page.getByRole("heading", { name: "Fairness", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Report details" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Compare model versions" })).toBeVisible();
  await expect(page.getByLabel("Report", { exact: true })).toBeVisible();
});
