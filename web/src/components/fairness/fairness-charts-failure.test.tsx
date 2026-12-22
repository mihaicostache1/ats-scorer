import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("./comparison-chart-canvas", () => {
  throw new Error("Loading chunk failed");
});

import { ComparisonChart } from "./fairness-charts";

/** F-30: if the drawing code can't be fetched, the page keeps working and says so. */

describe("ComparisonChart when the drawing code can't load", () => {
  it("says so in the chart's own box, keeps the table, and offers a retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ComparisonChart
        title="Shortlist rate by gender"
        summary="Lowest impact ratio: women 0.92."
        data={[]}
        series={[{ key: "a", name: "Redaction on" }]}
        domainMax={30}
        formatTick={(value) => `${value}%`}
        tableHeaders={["Group", "Rate"]}
        tableRows={[{ label: "Women", cells: ["20%"] }]}
      />
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Couldn't load the chart. The table below has the same numbers."
    );
    expect(alert).toHaveClass("h-64");
    expect(screen.getByText("Show the data table")).toBeVisible();

    // Retrying tries again (and, here, fails again) instead of leaving the page stuck.
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
