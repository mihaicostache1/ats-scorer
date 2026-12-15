import { describe, expect, it } from "vitest";
import { CARD } from "./model-card.test-utils";
import {
  formatInterval,
  formatMetricValue,
  formatWeight,
  parseModelCard,
  shortHash,
} from "./model-card";

describe("parseModelCard", () => {
  it("accepts a card of the supported version", () => {
    expect(parseModelCard(CARD)).toBe(CARD);
  });

  it.each([
    ["null", null],
    ["a string", "card"],
    ["an array", []],
    ["another card", { ...CARD, card: "dataset_card" }],
    ["a newer schema", { ...CARD, schema_version: "2.0" }],
    ["no limits", { ...CARD, limits: undefined }],
    ["limits that are not text", { ...CARD, limits: [1] }],
    ["no inputs", { ...CARD, inputs: undefined }],
    ["no notice", { ...CARD, notice: undefined }],
  ])("rejects %s", (_name, value) => {
    expect(parseModelCard(value)).toBeNull();
  });
});

describe("formatters", () => {
  it("shows weights as whole percentages", () => {
    expect(formatWeight(0.35)).toBe("35%");
    expect(formatWeight(0.205)).toBe("21%");
  });

  it("rounds metrics to two places and writes an interval, or nothing", () => {
    expect(formatMetricValue(0.868)).toBe("0.87");
    expect(formatInterval([0.75, 0.93])).toBe("0.75 to 0.93");
    expect(formatInterval(null)).toBeNull();
  });

  it("shortens a configuration hash", () => {
    expect(shortHash("c754da5b0000")).toBe("c754da5b");
  });
});
