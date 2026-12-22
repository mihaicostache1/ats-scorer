import { expect, test, type Locator, type Page } from "@playwright/test";
import { DANIEL, MAYA, signIn } from "./support/personas";

/**
 * F-31: the pipeline board against the real API (B-20) and the L-32 data, with no mocks. Maya moves
 * candidates of DevOps Engineer, a job nobody has decided on; Daniel reads Senior Backend Engineer,
 * which Maya shortlisted.
 *
 * Every test that moves a candidate to a stage that isn't final moves them back, so a rerun finds
 * the same board. Rejecting is final and can't be undone, so that one test uses up one candidate
 * per run, as the recruiter spec's rejection does.
 */

const JOB = "DevOps Engineer";
const VIEWER_JOB = "Senior Backend Engineer";

const column = (page: Page, stage: string) =>
  page.getByRole("group", { name: new RegExp(`^${stage}`) });
const cards = (page: Page, stage: string) => column(page, stage).getByRole("listitem");
/** dnd-kit's own live region, which reads out a drag as it happens. */
const dragAnnouncer = (page: Page) => page.locator('[id^="DndLiveRegion"]');
const stageRequests = (page: Page) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/applications\/[^/]+\/stage$/.test(request.url())) {
      calls.push(request.url());
    }
  });
  return calls;
};

async function openBoard(page: Page, persona: typeof MAYA, job: string) {
  await signIn(page, persona, "/jobs");
  await page.getByLabel(/Search jobs/).fill(job);
  await page.getByRole("link", { name: job }).first().click();
  await page.getByRole("link", { name: "Pipeline" }).click();
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
  await expect(page.getByRole("status", { name: /^Loading / })).toHaveCount(0);
}

/** The first candidate in a column: the best-scored one nobody has moved. */
async function firstCard(page: Page, stage: string) {
  const card = cards(page, stage).first();
  await expect(card).toBeVisible();
  const name = (await card.getByRole("link").first().innerText()).trim();
  return { card, name };
}

const countOf = async (page: Page, stage: string) =>
  Number(
    (
      await column(page, stage)
        .getByText(/^\d+ candidates?$/)
        .innerText()
    ).replace(/\D+/g, "")
  );

/** Picks a card up by its handle and carries it `steps` columns to the right, on the keyboard. */
async function keyboardCarry(page: Page, handle: Locator, name: string, over: string[]) {
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(dragAnnouncer(page)).toContainText(`Picked up ${name}`);
  for (const stage of over) {
    await page.keyboard.press("ArrowRight");
    await expect(dragAnnouncer(page)).toContainText(`${name} is over ${stage}`);
  }
}

/** Moves a candidate back with the Move menu, which is how the tests undo a non-final move. */
async function moveBack(page: Page, from: string, name: string, to: string) {
  await cards(page, from)
    .filter({ hasText: name })
    .getByRole("button", { name: `Move ${name} to another stage` })
    .click();
  await page.getByRole("menuitem", { name: to, exact: true }).click();
  await expect(cards(page, to).filter({ hasText: name })).toBeVisible();
  await expect(page.getByText(`Moved ${name} to ${to}.`)).toBeVisible();
}

test.describe("a recruiter's board", () => {
  test("shows every stage as a column, with its exact count and a small page of candidates", async ({
    page,
  }) => {
    await openBoard(page, MAYA, JOB);

    await expect(page.getByRole("group")).toHaveCount(6);
    for (const stage of ["Applied", "Shortlisted", "Interview", "Offer", "Hired", "Rejected"]) {
      await expect(column(page, stage)).toBeVisible();
    }
    const applied = await countOf(page, "Applied");
    expect(applied).toBeGreaterThan(0);
    // A column asks for ten of each group, not the whole stage.
    expect(await cards(page, "Applied").count()).toBeLessThanOrEqual(30);
    if (applied > (await cards(page, "Applied").count())) {
      await expect(
        column(page, "Applied").getByRole("button", { name: /Show more/ })
      ).toBeVisible();
    }
  });

  test("moves a candidate with the keyboard alone: handle, Space, arrow, Space", async ({
    page,
  }) => {
    const calls = stageRequests(page);
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");
    const before = {
      applied: await countOf(page, "Applied"),
      next: await countOf(page, "Shortlisted"),
    };
    const handle = card.getByRole("button", { name: `Drag ${name}` });

    await test.step("the handle says how to use it", async () => {
      await expect(handle).toHaveAccessibleDescription(/press Space or Enter/);
    });

    await keyboardCarry(page, handle, name, ["Shortlisted"]);
    await page.keyboard.press("Space");

    await test.step("the card lands in the next column and keeps keyboard focus", async () => {
      await expect(dragAnnouncer(page)).toContainText(`Dropped ${name} on Shortlisted.`);
      await expect(page.getByText(`Moved ${name} to Shortlisted.`)).toBeVisible();
      const landed = cards(page, "Shortlisted").filter({ hasText: name });
      await expect(landed).toBeVisible();
      await expect(landed.getByRole("button", { name: `Drag ${name}` })).toBeFocused();
      expect(await countOf(page, "Applied")).toBe(before.applied - 1);
      expect(await countOf(page, "Shortlisted")).toBe(before.next + 1);
      expect(calls).toHaveLength(1);
    });

    await test.step("it is saved: still there after a reload", async () => {
      await page.reload();
      await expect(page.getByRole("status", { name: /^Loading / })).toHaveCount(0);
      expect(await countOf(page, "Shortlisted")).toBe(before.next + 1);
    });

    await moveBack(page, "Shortlisted", name, "Applied");
  });

  test("Escape puts a carried card back without asking the API anything", async ({ page }) => {
    const calls = stageRequests(page);
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");

    await keyboardCarry(page, card.getByRole("button", { name: `Drag ${name}` }), name, [
      "Shortlisted",
      "Interview",
    ]);
    await page.keyboard.press("Escape");

    await expect(dragAnnouncer(page)).toContainText(`Cancelled. ${name} stays in Applied.`);
    await expect(cards(page, "Applied").filter({ hasText: name })).toBeVisible();
    expect(calls).toHaveLength(0);
  });

  test("moves a candidate by dragging the handle with a mouse", async ({ page }) => {
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");
    const handle = await card.getByRole("button", { name: `Drag ${name}` }).boundingBox();
    const target = await column(page, "Shortlisted").boundingBox();
    expect(handle && target).toBeTruthy();

    await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle!.x + 40, handle!.y + 20, { steps: 4 });
    await page.mouse.move(target!.x + target!.width / 2, target!.y + 140, { steps: 14 });

    await test.step("the column under the pointer is highlighted while it is carried", async () => {
      await expect(column(page, "Shortlisted")).toHaveAttribute("data-over", "true");
      await expect(dragAnnouncer(page)).toContainText(`${name} is over Shortlisted`);
    });

    await page.mouse.up();
    await expect(cards(page, "Shortlisted").filter({ hasText: name })).toBeVisible();
    await expect(page.getByText(`Moved ${name} to Shortlisted.`)).toBeVisible();

    await moveBack(page, "Shortlisted", name, "Applied");
  });

  test("moves a candidate with the Move menu, which needs no dragging at all", async ({ page }) => {
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");

    await card.getByRole("button", { name: `Move ${name} to another stage` }).click();
    await expect(page.getByRole("menuitem")).toHaveText([
      "Shortlisted",
      "Interview",
      "Offer",
      "Hired",
      "Rejected… (asks for a reason)",
    ]);
    await page.getByRole("menuitem", { name: "Interview", exact: true }).click();

    await expect(cards(page, "Interview").filter({ hasText: name })).toBeVisible();
    await expect(page.getByText(`Moved ${name} to Interview.`)).toBeVisible();

    await moveBack(page, "Interview", name, "Applied");
  });

  test("dropping on Rejected asks for a reason: cancelling snaps back, confirming is final", async ({
    page,
  }) => {
    const calls = stageRequests(page);
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");
    const handle = card.getByRole("button", { name: `Drag ${name}` });
    const rejectedBefore = await countOf(page, "Rejected");
    const toRejected = ["Shortlisted", "Interview", "Offer", "Hired", "Rejected"];

    await test.step("carried to Rejected and dropped: the reason is asked for first", async () => {
      await keyboardCarry(page, handle, name, toRejected);
      await page.keyboard.press("Space");
      const dialog = page.getByRole("dialog", { name: `Reject ${name}` });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Rejected is a final stage");
      await expect(page.getByText("Waiting for a reason")).toBeVisible();
      expect(calls).toHaveLength(0);
    });

    await test.step("Escape snaps the card back, and nothing was sent", async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(cards(page, "Applied").filter({ hasText: name })).toBeVisible();
      await expect(page.getByText("Waiting for a reason")).toHaveCount(0);
      // Focus is back on the card, ready to try again.
      await expect(
        cards(page, "Applied")
          .filter({ hasText: name })
          .getByRole("button", { name: `Drag ${name}` })
      ).toBeFocused();
      expect(calls).toHaveLength(0);
      expect(await countOf(page, "Rejected")).toBe(rejectedBefore);
    });

    await test.step("a reason is required, then the rejection is saved and final", async () => {
      await keyboardCarry(
        page,
        cards(page, "Applied")
          .filter({ hasText: name })
          .getByRole("button", { name: `Drag ${name}` }),
        name,
        toRejected
      );
      await page.keyboard.press("Space");
      const dialog = page.getByRole("dialog", { name: `Reject ${name}` });
      await expect(dialog).toBeVisible();

      await dialog.getByRole("button", { name: `Reject ${name}` }).click();
      await expect(dialog.getByRole("alert")).toHaveText(
        "Choose a reason to reject this candidate."
      );
      expect(calls).toHaveLength(0);

      await dialog.getByRole("radio", { name: "Insufficient relevant experience" }).check();
      await dialog.getByLabel(/Note/).fill("Rejected from the pipeline board (F-31 test).");
      await dialog.getByRole("button", { name: `Reject ${name}` }).click();

      const rejected = cards(page, "Rejected").filter({ hasText: name });
      await expect(rejected).toBeVisible();
      await expect(page.getByText(`Moved ${name} to Rejected.`)).toBeVisible();
      await expect(rejected.getByText(/Final stage/)).toBeVisible();
      await expect(rejected.getByRole("button", { name: /^(Drag|Move) / })).toHaveCount(0);
      expect(calls).toHaveLength(1);
      // Focus followed the card to its new column.
      await expect(rejected).toBeFocused();
    });

    await test.step("it is still rejected after a reload, so it came from the server", async () => {
      await page.reload();
      await expect(page.getByRole("status", { name: /^Loading / })).toHaveCount(0);
      expect(await countOf(page, "Rejected")).toBe(rejectedBefore + 1);
    });
  });
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("a move still works, and nothing on the board loops or animates the drop", async ({
    page,
  }) => {
    await openBoard(page, MAYA, JOB);
    const { card, name } = await firstCard(page, "Applied");

    await keyboardCarry(page, card.getByRole("button", { name: `Drag ${name}` }), name, [
      "Shortlisted",
    ]);
    await page.keyboard.press("Space");
    await expect(cards(page, "Shortlisted").filter({ hasText: name })).toBeVisible();
    await expect(page.getByText(`Moved ${name} to Shortlisted.`)).toBeVisible();

    // The page's only loops are spinners and skeletons, and none is on screen once it has settled.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .getAnimations()
              .filter(
                (animation) =>
                  animation.playState === "running" &&
                  animation.effect?.getComputedTiming().iterations === Infinity
              ).length
        )
      )
      .toBe(0);

    await moveBack(page, "Shortlisted", name, "Applied");
  });
});

test.describe("a viewer's board", () => {
  test("is read-only, shows only the shortlist stages and never asks for the full list", async ({
    page,
  }) => {
    const ranked: string[] = [];
    page.on("request", (request) => {
      if (/\/ranked-candidates/.test(request.url())) ranked.push(request.url());
    });
    await openBoard(page, DANIEL, VIEWER_JOB);

    await expect(page.getByRole("group")).toHaveCount(4);
    for (const stage of ["Shortlisted", "Interview", "Offer", "Hired"]) {
      await expect(column(page, stage)).toBeVisible();
    }
    await expect(page.getByRole("group", { name: /^Applied/ })).toHaveCount(0);
    await expect(page.getByRole("group", { name: /^Rejected/ })).toHaveCount(0);
    await expect(page.getByText(/shortlisted candidates only/)).toBeVisible();

    // Maya shortlisted four candidates and moved the first of them to interview (L-32).
    await expect(cards(page, "Shortlisted")).toHaveCount(3);
    await expect(cards(page, "Interview")).toHaveCount(1);

    await expect(page.getByRole("button", { name: /^Drag / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /to another stage/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Move", exact: true })).toHaveCount(0);
    await expect(page.getByText(/Final stage/)).toHaveCount(0);
    expect(ranked).toHaveLength(0);
  });
});
