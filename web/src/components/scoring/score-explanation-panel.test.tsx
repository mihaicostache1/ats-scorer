import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { getApplicationScore } = vi.hoisted(() => ({ getApplicationScore: vi.fn() }));
vi.mock("@/api", () => ({ getApplicationScore }));

import { ScoreExplanationPanel } from "./score-explanation-panel";
import { EXAMPLE_SCORE } from "./score-fixture.test-utils";

beforeEach(() => vi.clearAllMocks());

function renderPanel(props: Partial<React.ComponentProps<typeof ScoreExplanationPanel>> = {}) {
  const onClose = vi.fn();
  render(
    <ScoreExplanationPanel
      applicationId="app-1"
      onClose={onClose}
      candidateName="Alex Mercer"
      jobTitle="Senior Backend Engineer"
      {...props}
    />
  );
  return { onClose };
}

describe("ScoreExplanationPanel (F-15)", () => {
  it("opens as a labelled dialog and loads the score", async () => {
    getApplicationScore.mockResolvedValue({ data: EXAMPLE_SCORE, response: { status: 200 } });
    renderPanel();

    const dialog = await screen.findByRole("dialog", { name: "Score explanation" });
    expect(dialog).toHaveAccessibleDescription(/Alex Mercer · Senior Backend Engineer/);
    expect(await screen.findByRole("meter", { name: "Skills" })).toBeInTheDocument();
    expect(getApplicationScore).toHaveBeenCalledWith("app-1");
  });

  it("uses a score the page already has instead of fetching", async () => {
    renderPanel({ initialScore: EXAMPLE_SCORE });
    expect(await screen.findByRole("meter", { name: "Skills" })).toBeInTheDocument();
    expect(getApplicationScore).not.toHaveBeenCalled();
  });

  it("shows a loading state, then an error with retry", async () => {
    getApplicationScore.mockResolvedValueOnce({
      error: { detail: "Boom" },
      response: { status: 500 },
    });
    getApplicationScore.mockResolvedValueOnce({ data: EXAMPLE_SCORE, response: { status: 200 } });
    renderPanel();

    expect(screen.getByRole("status", { name: "Loading score explanation" })).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load the score explanation")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByRole("meter", { name: "Skills" })).toBeInTheDocument();
  });

  it("explains a 404 and a CV that needs manual review", async () => {
    getApplicationScore.mockResolvedValue({ error: { detail: "x" }, response: { status: 404 } });
    const { onClose } = renderPanel();
    expect(await screen.findByText("This application was not found")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says why there is no score for a CV that needs manual review", async () => {
    renderPanel({
      initialScore: {
        ...EXAMPLE_SCORE,
        status: "needs_manual_review",
        score: null,
        band: null,
        explanation: null,
      },
    });
    expect(await screen.findByText("Needs manual review")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("closes on Escape and with the close button", async () => {
    const { onClose } = renderPanel({ initialScore: EXAMPLE_SCORE });
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "Close score explanation" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it("is closed when no application is selected", () => {
    renderPanel({ applicationId: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
