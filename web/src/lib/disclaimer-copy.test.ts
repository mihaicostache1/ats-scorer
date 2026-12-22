import { describe, expect, it } from "vitest";
import {
  ADVISORY_LINE,
  ADVISORY_STATEMENT,
  ADVISORY_TITLE,
  DEMO_LINE,
  DEMO_STATEMENT,
} from "./disclaimer-copy";

/**
 * F-32: the disclaimer has to say what the product is (advisory decision support, people decide)
 * and must never read as a pass/fail result or a probability. lib/advisory-copy.test.ts bans the
 * wording across the app; this pins what these strings must say.
 */

describe("the disclaimer copy", () => {
  it("says it is advisory decision support", () => {
    expect(ADVISORY_TITLE).toMatch(/advisory decision support/i);
    expect(ADVISORY_LINE).toMatch(/advisory decision support/i);
    expect(ADVISORY_STATEMENT).toMatch(/does not make hiring decisions/i);
  });

  it("says that a person decides and that no score acts on a candidate", () => {
    for (const text of [ADVISORY_STATEMENT, ADVISORY_LINE]) {
      expect(text).toMatch(/\b(person|people)\b.*\bdecides?\b|\bdecides?\b.*\b(person|people)\b/i);
      expect(text).toMatch(/no score rejects, hides or contacts anyone/i);
    }
  });

  it("says the demo data is synthetic and asks for no real CV", () => {
    expect(DEMO_STATEMENT).toMatch(/synthetic/i);
    expect(DEMO_STATEMENT).toMatch(/real person's CV/i);
    expect(DEMO_LINE).toMatch(/synthetic/i);
  });

  it("never reads as a pass/fail outcome or a probability", () => {
    const all = [ADVISORY_TITLE, ADVISORY_STATEMENT, ADVISORY_LINE, DEMO_STATEMENT, DEMO_LINE];
    for (const text of all) {
      expect(text).not.toMatch(
        /\bpass(es|ed|ing)?\b|\bfail(s|ed|ing)?\b|probabilit|likel|chance|%/i
      );
    }
  });
});
