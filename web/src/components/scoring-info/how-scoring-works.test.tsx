import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const {
  getActiveScorerModel,
  getScorerEvaluation,
  listScorerModels,
  activateScorerModel,
  session,
} = vi.hoisted(() => ({
  getActiveScorerModel: vi.fn(),
  getScorerEvaluation: vi.fn(),
  listScorerModels: vi.fn(),
  activateScorerModel: vi.fn(),
  session: { role: "recruiter" as "admin" | "recruiter" | "viewer" },
}));

vi.mock("@/api", () => ({
  getActiveScorerModel,
  getScorerEvaluation,
  listScorerModels,
  activateScorerModel,
}));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});

import { HowScoringWorks } from "./how-scoring-works";
import { ACTIVE, ACTIVE_VERSION, CARD, OTHER } from "./model-card.test-utils";

const ok = <T,>(data: T) => ({ data, response: { status: 200 } });

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "recruiter";
  getActiveScorerModel.mockResolvedValue(ok(ACTIVE));
  getScorerEvaluation.mockResolvedValue(ok(CARD));
  listScorerModels.mockResolvedValue(ok([ACTIVE, OTHER]));
});

describe("HowScoringWorks", () => {
  it("shows the active model, factors, exclusions, evaluation, limits and review steps", async () => {
    render(<HowScoringWorks />);

    expect(await screen.findByRole("heading", { name: "The model in use" })).toBeInTheDocument();
    expect(screen.getAllByText(ACTIVE_VERSION).length).toBeGreaterThan(0);

    // Factors with their weights.
    expect(screen.getByRole("meter", { name: "Skills match weight" })).toHaveAttribute(
      "aria-valuenow",
      "35"
    );
    expect(screen.getByText("Text similarity")).toBeInTheDocument();

    // What is left out, and what is kept on purpose.
    expect(screen.getByText(/Name, contact details, street address/)).toBeInTheDocument();
    expect(screen.getByText(/School and employer names/)).toBeInTheDocument();

    // Evaluation.
    expect(screen.getByText("Synthetic")).toBeInTheDocument();
    expect(screen.getByText("0.87")).toBeInTheDocument();
    expect(screen.getByText("95%: 0.75 to 0.93")).toBeInTheDocument();

    // Limits and the human-review instructions.
    expect(screen.getByRole("heading", { name: "Known limitations" })).toBeInTheDocument();
    expect(screen.getByText("Evaluated on synthetic CVs and jobs only.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Asking for a human review" })).toBeInTheDocument();
    // Only what recruiters can do today: no on-screen control is promised.
    const steps = screen.getByRole("region", { name: "Asking for a human review" });
    expect(within(steps).getByText(/records a human-only assessment request/)).toHaveTextContent(
      "through the API"
    );
    expect(steps).not.toHaveTextContent("filtered on");

    // The card's notice is shown as written.
    expect(screen.getByText(CARD.notice)).toBeInTheDocument();
  });

  it("does not report the redaction-off failure as a production failure", async () => {
    render(<HowScoringWorks />);
    expect(
      await screen.findByText(
        /With redaction on, as in production, no group in the two groupings checked fell below/
      )
    ).toBeInTheDocument();
  });

  it("limits the fairness claims to the signals the experiment tested", async () => {
    const { container } = render(<HowScoringWorks />);
    await screen.findByRole("heading", { name: "How well it was tested" });
    const scope = container.querySelector("[data-fairness-scope]")!;
    expect(scope).toHaveTextContent("gender and age band");
    expect(scope).toHaveTextContent("names, pronouns, graduation years");
    expect(scope).toHaveTextContent("affinity-group line");
    expect(scope).toHaveTextContent("schools, employers");
    expect(scope).toHaveTextContent("held equal");
    expect(scope).toHaveTextContent("other protected traits");

    // The kept proxies are not all "measured": only the affinity line was varied.
    const kept = screen.getByRole("region", { name: "What is left out" });
    expect(kept).toHaveTextContent("varied only the affinity-group line");
    expect(kept).not.toHaveTextContent("and measured");
    expect(kept).not.toHaveTextContent("never sees");
    expect(kept).toHaveTextContent("some of it can slip through");
  });

  it("says the weights and bands belong to the version in use when they match", async () => {
    const { container } = render(<HowScoringWorks />);
    await screen.findByRole("heading", { name: "What a score is made of" });
    expect(container.querySelector('[data-model-scope="evaluated"]')).toBeNull();
    const factors = screen.getByRole("region", { name: "What a score is made of" });
    expect(factors).toHaveTextContent(`Describes ${ACTIVE_VERSION}, the version in use.`);
  });

  it("labels the weights, bands, inputs and measurements as the evaluated model's when versions differ", async () => {
    getActiveScorerModel.mockResolvedValue(ok({ ...ACTIVE, version: "hybrid-9.9.9" }));
    const { container } = render(<HowScoringWorks />);
    await screen.findByRole("heading", { name: "What a score is made of" });
    const notes = container.querySelectorAll('[data-model-scope="evaluated"]');
    expect(notes).toHaveLength(3);
    for (const name of ["What a score is made of", "What is left out", "How well it was tested"]) {
      const section = screen.getByRole("region", { name });
      const note = section.querySelector('[data-model-scope="evaluated"]')!;
      expect(note).toHaveTextContent("Evaluated model, not the one in use");
      expect(note).toHaveTextContent(ACTIVE_VERSION);
      expect(note).toHaveTextContent("hybrid-9.9.9");
    }
    // The weights and bands are still shown, next to that label.
    const factors = screen.getByRole("region", { name: "What a score is made of" });
    expect(within(factors).getByRole("meter", { name: "Skills match weight" })).toBeInTheDocument();
  });

  it("says when the evaluation was measured on a different version", async () => {
    getActiveScorerModel.mockResolvedValue(ok({ ...ACTIVE, version: "hybrid-9.9.9" }));
    render(<HowScoringWorks />);
    const note = await screen.findByRole("status", {
      name: /The figures below describe a different version/,
    });
    expect(within(note).getByText(ACTIVE_VERSION)).toBeInTheDocument();
  });

  it("keeps the evaluated model's output and embedding out of the active-model panel", async () => {
    // Same version: the active-model panel describes it.
    const same = render(<HowScoringWorks />);
    const inUse = await screen.findByRole("region", { name: "The model in use" });
    expect(inUse).toHaveTextContent("Text similarity uses");
    same.unmount();

    // Different version: the description moves under the evaluated-model label.
    getActiveScorerModel.mockResolvedValue(ok({ ...ACTIVE, version: "tfidf-skills-0.1.0" }));
    render(<HowScoringWorks />);
    const panel = await screen.findByRole("region", { name: "The model in use" });
    expect(panel).not.toHaveTextContent("Text similarity uses");
    expect(panel).not.toHaveTextContent("multilingual-e5-small");
    const factors = screen.getByRole("region", { name: "What a score is made of" });
    expect(factors.querySelector('[data-model-scope="evaluated"]')).not.toBeNull();
    expect(factors).toHaveTextContent("Text similarity uses");
  });

  it("explains when the model card can't be read, without hiding the rest", async () => {
    getScorerEvaluation.mockResolvedValue(ok({ card: "model_card", schema_version: "9.0" }));
    render(<HowScoringWorks />);
    expect(await screen.findByText("The evaluation summary isn't available")).toBeInTheDocument();
  });

  it("keeps the admin model switcher when the evaluation endpoint fails", async () => {
    session.role = "admin";
    getScorerEvaluation.mockResolvedValue({
      error: { detail: "boom" },
      response: { status: 500 },
    });
    render(<HowScoringWorks />);
    expect(await screen.findByText("Couldn't load the evaluation summary")).toBeInTheDocument();
    // The model in use is still shown, and the switcher still works.
    expect(screen.getByRole("heading", { name: "The model in use" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "What a score is made of" })).toBeNull();
    expect(
      await screen.findByRole("heading", { name: "Switch the active model" })
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("Scoring model")).toBeInTheDocument();
  });

  it("keeps the admin model switcher when the active model can't be read either", async () => {
    session.role = "admin";
    getActiveScorerModel.mockResolvedValue({ error: { detail: "x" }, response: { status: 500 } });
    getScorerEvaluation.mockResolvedValue({ error: { detail: "x" }, response: { status: 500 } });
    render(<HowScoringWorks />);
    expect(await screen.findByText("Couldn't load the scoring information")).toBeInTheDocument();
    expect(await screen.findByLabelText("Scoring model")).toBeInTheDocument();
  });

  it("does not offer the switcher to a recruiter when the evaluation fails", async () => {
    getScorerEvaluation.mockResolvedValue({ error: { detail: "x" }, response: { status: 500 } });
    render(<HowScoringWorks />);
    expect(await screen.findByText("Couldn't load the evaluation summary")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Switch the active model" })).toBeNull();
  });

  it("shows an error with a way to retry when the API fails", async () => {
    getActiveScorerModel.mockResolvedValue({
      error: { detail: "boom" },
      response: { status: 500 },
    });
    render(<HowScoringWorks />);
    expect(await screen.findByText("Couldn't load the scoring information")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
  });

  it.each(["recruiter", "viewer"] as const)("hides the model switcher from a %s", async (role) => {
    session.role = role;
    render(<HowScoringWorks />);
    await screen.findByRole("heading", { name: "The model in use" });
    expect(screen.queryByRole("heading", { name: "Switch the active model" })).toBeNull();
    expect(listScorerModels).not.toHaveBeenCalled();
  });

  it("shows the model switcher to an admin", async () => {
    session.role = "admin";
    render(<HowScoringWorks />);
    expect(
      await screen.findByRole("heading", { name: "Switch the active model" })
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("Scoring model")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch model…" })).toBeDisabled();
  });
});
