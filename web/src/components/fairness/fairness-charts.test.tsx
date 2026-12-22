import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";

const gate = vi.hoisted(() => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
});
vi.mock("./comparison-chart-canvas", async () => {
  await gate.promise;
  const { createElement } = await import("react");
  return { default: () => createElement("div", { "data-testid": "canvas" }) };
});

import { ComparisonChart } from "./fairness-charts";

/** F-30: the chart's drawing code loads on demand; everything else is there at once. */

const props = {
  title: "Shortlist rate by gender",
  summary: "Lowest impact ratio: women 0.92.",
  data: [{ label: "Women", a: 20, b: 22, aText: "20%", bText: "22%" }],
  series: [
    { key: "a" as const, name: "Redaction on" },
    { key: "b" as const, name: "Redaction off" },
  ],
  domainMax: 30,
  formatTick: (value: number) => `${value}%`,
  tableHeaders: ["Group", "Redaction on", "Redaction off"],
  tableRows: [{ label: "Women", cells: ["20%", "22%"] }],
};

describe("ComparisonChart (lazy drawing)", () => {
  it("shows its caption, legend and data table, and one labelled loading status, before the drawing arrives", async () => {
    render(<ComparisonChart {...props} />);

    expect(screen.getByText(props.title)).toBeVisible();
    expect(screen.getByText(props.summary)).toBeVisible();
    const legend = screen.getByRole("list", { name: "Legend" });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Show the data table")).toBeVisible();

    // One status for the whole slot, not one per skeleton bar.
    const status = screen.getByRole("status", { name: `Loading chart: ${props.title}` });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status).toHaveClass("h-64");
    expect(screen.queryByTestId("canvas")).not.toBeInTheDocument();

    gate.release();
    expect(await screen.findByTestId("canvas")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("keeps the slot's height once the drawing has loaded", async () => {
    gate.release();
    const { container } = render(<ComparisonChart {...props} />);
    await screen.findByTestId("canvas");
    expect(container.querySelector(".h-64")).not.toBeNull();
  });
});
