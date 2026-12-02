import { describe, expect, it } from "vitest";
import { BAND_LABELS, formatListScore } from "./bands";

describe("bands (L-18)", () => {
  it("uses the exact L-18 band labels", () => {
    expect(BAND_LABELS).toEqual({
      strong: "Strong match",
      moderate: "Moderate match",
      weak: "Weak match",
    });
  });

  it("rounds down so a score never shows the next band's threshold", () => {
    expect(formatListScore(69.99)).toBe("69");
    expect(formatListScore(70)).toBe("70");
    expect(formatListScore(49.5)).toBe("49");
  });

  it("clamps to 0-100 and never adds a percent sign", () => {
    expect(formatListScore(-3)).toBe("0");
    expect(formatListScore(104)).toBe("100");
    expect(formatListScore(88.5)).not.toContain("%");
  });
});
