import { expect, type Page } from "@playwright/test";

/**
 * The three personas of the L-32 demo organization, Larkfield Software (docs/demo-script.md).
 * `scripts/e2e-stack.sh up` creates them; the password is the stack's DEMO_PASSWORD.
 */
const PASSWORD = process.env.E2E_PASSWORD ?? "DevOnly123!";

export const MAYA = { email: "maya@larkfield.example", password: PASSWORD, role: "recruiter" };
export const DANIEL = { email: "daniel@larkfield.example", password: PASSWORD, role: "viewer" };
export const PRIYA = { email: "priya@larkfield.example", password: PASSWORD, role: "admin" };

export type Persona = typeof MAYA;

/** Signs in through the login form, the way a person does, and waits for the overview. */
export async function signIn(page: Page, persona: Persona, next = "/overview") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(persona.email);
  await page.getByLabel("Password").fill(persona.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${next.replace(/[?]/g, "\\?")}$`));
}

/**
 * A name no other run has used, so a test never depends on what an earlier run (or another test)
 * left behind. The suffix is short enough to read in a failure message.
 */
export function unique(prefix: string): string {
  return `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}
