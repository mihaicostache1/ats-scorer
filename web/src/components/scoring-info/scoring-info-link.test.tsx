import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ScoringInfoLink } from "./scoring-info-link";

describe("ScoringInfoLink", () => {
  it("links to the page with visible text", () => {
    render(<ScoringInfoLink />);
    expect(screen.getByRole("link", { name: "How scoring works" })).toHaveAttribute(
      "href",
      "/how-scoring-works"
    );
  });

  it("keeps an accessible name when only the icon is shown", () => {
    render(<ScoringInfoLink compact />);
    const link = screen.getByRole("link", {
      name: "How scoring works: factors, limits and human review",
    });
    expect(link).toHaveAttribute("href", "/how-scoring-works");
    expect(link).not.toHaveTextContent("How scoring works");
  });
});
