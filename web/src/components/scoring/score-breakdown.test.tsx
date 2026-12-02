import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

import { BAND_DESCRIPTIONS, BAND_HELP } from "./bands";
import { ScoreBreakdown } from "./score-breakdown";
import { EXAMPLE_SCORE } from "./score-fixture.test-utils";

const explanation = EXAMPLE_SCORE.explanation!;

describe("ScoreBreakdown (F-15)", () => {
  it("gives every computed bar a meter with a text equivalent", () => {
    render(<ScoreBreakdown score={EXAMPLE_SCORE} jobTitle="Senior Backend Engineer" />);

    const meters = screen.getAllByRole("meter");
    expect(meters).toHaveLength(4); // Similarity of meaning was not computed.

    const skills = screen.getByRole("meter", { name: "Skills" });
    expect(skills).toHaveAttribute("aria-valuemin", "0");
    expect(skills).toHaveAttribute("aria-valuemax", "100");
    expect(skills).toHaveAttribute("aria-valuenow", "70");
    expect(skills).toHaveAttribute(
      "aria-valuetext",
      "70 out of 100, weight 46 percent, adds 32.3 points"
    );
    expect(skills).toHaveAccessibleDescription(
      "Has 3 of 4 required skills. Has 1 of 2 nice-to-have skills."
    );
    expect(screen.getByRole("meter", { name: "Shared words" })).toHaveAttribute(
      "aria-valuenow",
      "14"
    );
  });

  it("shows a component that was not computed as text, not as zero", () => {
    render(<ScoreBreakdown score={EXAMPLE_SCORE} />);
    expect(screen.queryByRole("meter", { name: "Similarity of meaning" })).not.toBeInTheDocument();
    expect(screen.getByText("Similarity of meaning").closest("li")).toHaveTextContent(
      /Not computed/
    );
  });

  it("shows the CV's own phrase for each matched skill", () => {
    render(<ScoreBreakdown score={EXAMPLE_SCORE} />);
    const matched = screen.getByRole("region", { name: /Matched skills/ });
    const items = within(matched).getAllByRole("listitem");
    expect(items).toHaveLength(4);

    const kubernetes = items.find((li) => li.textContent?.includes("Kubernetes"))!;
    expect(kubernetes).toHaveTextContent("Required");
    expect(kubernetes).toHaveTextContent("written in the CV as");
    expect(within(kubernetes).getByText("k8s")).toBeInTheDocument();
    expect(items.find((li) => li.textContent?.includes("PostgreSQL"))).toHaveTextContent(
      "Postgres"
    );
    const fastapi = items.find((li) => li.textContent?.includes("FastAPI"))!;
    expect(fastapi).toHaveTextContent("Nice-to-have");
    expect(fastapi).toHaveTextContent("same wording in the CV");
  });

  it("separates missing required from missing nice-to-have skills", () => {
    render(<ScoreBreakdown score={EXAMPLE_SCORE} />);
    const required = screen.getByRole("region", { name: /Missing required/ });
    const preferred = screen.getByRole("region", { name: /Missing nice-to-have/ });
    expect(within(required).getByText("Docker")).toBeInTheDocument();
    expect(within(required).queryByText("Redis")).not.toBeInTheDocument();
    expect(within(preferred).getByText("Redis")).toBeInTheDocument();
  });

  it("shows the band, the total rounded down, the model version and how to read it", () => {
    const { container } = render(
      <ScoreBreakdown score={{ ...EXAMPLE_SCORE, score: 69.99, band: "moderate" }} />
    );
    expect(screen.getByTitle(BAND_DESCRIPTIONS.moderate)).toHaveTextContent("69·Moderate match");
    expect(container).toHaveTextContent("69/100");
    expect(container).not.toHaveTextContent("70/100");
    expect(screen.getByText(explanation.summary)).toBeInTheDocument();
    expect(screen.getByText(/How to read this score/)).toBeInTheDocument();
    expect(screen.getByText(BAND_HELP)).toBeInTheDocument();
    expect(screen.getByText(explanation.advisory_note)).toBeInTheDocument();
    expect(container).toHaveTextContent(`Model ${EXAMPLE_SCORE.model_version}`);
    expect(container).toHaveTextContent("Explanation 1.0");
  });

  it("uses none of the words L-18 rules out in its own text", () => {
    const { container } = render(<ScoreBreakdown score={EXAMPLE_SCORE} />);
    const text = (container.textContent ?? "")
      .replace(explanation.advisory_note, "")
      .replace(BAND_HELP, "")
      .toLowerCase();
    for (const word of ["probability", "likely", "recommended", "qualified", "reject", "chance"]) {
      expect(text).not.toContain(word);
    }
    // A weight is a share; the total is never written as a percentage.
    expect(text).not.toMatch(/73\s*%/);
  });

  it("renders nothing for a record without an explanation", () => {
    const { container } = render(
      <ScoreBreakdown
        score={{ ...EXAMPLE_SCORE, status: "needs_manual_review", score: null, explanation: null }}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
