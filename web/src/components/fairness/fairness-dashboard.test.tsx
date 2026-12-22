import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { listFairnessReports, push, url, session } = vi.hoisted(() => ({
  listFairnessReports: vi.fn(),
  push: vi.fn(),
  url: { search: "" },
  session: { role: "admin" as "admin" | "recruiter" | "viewer" },
}));

vi.mock("@/api", () => ({ listFairnessReports }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/fairness",
  useSearchParams: () => new URLSearchParams(url.search),
}));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});

import { FairnessAccess } from "./fairness-access";
import { FairnessDashboard } from "./fairness-dashboard";
import { atThreshold, envelope, MAIN, NO_EMBEDDINGS, SAMPLE } from "./fairness-fixtures.test-utils";
import {
  attributeLabel,
  differences,
  groupLabel,
  parseReport,
  standing,
  straddles,
} from "./fairness-report";

const REPORTS = [envelope("main", MAIN), envelope("lex", NO_EMBEDDINGS), envelope("small", SAMPLE)];
const list = (items = REPORTS) => ({
  data: { items, pagination: { page: 1, total_items: items.length } },
  response: { status: 200 },
});

beforeAll(async () => {
  // The charts load on demand (F-30). Fetch the drawing code up front, so the first test to draw a
  // chart doesn't spend its 5 seconds on the cold import (a full run imports it while 70 other
  // files do, hence the long allowance below).
  await import("./comparison-chart-canvas");
  // jsdom has no layout, so Recharts needs a stand-in to measure with.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
}, 60_000);
beforeEach(() => {
  vi.clearAllMocks();
  url.search = "";
  session.role = "admin";
  listFairnessReports.mockResolvedValue(list());
});

const page = () =>
  render(
    <FairnessAccess>
      <FairnessDashboard />
    </FairnessAccess>
  );
const ready = () => screen.findByRole("region", { name: "Report details" });
const panel = (name: string | RegExp) => screen.getByRole("region", { name });
const rowOf = (container: HTMLElement, table: string, group: string) =>
  within(within(container).getByRole("table", { name: table }))
    .getByRole("rowheader", { name: new RegExp(`^${group}`) })
    .closest("tr")!;

describe("fairness report model (F-23)", () => {
  it.each([MAIN, NO_EMBEDDINGS, SAMPLE])("reads every report the check writes", (raw) => {
    expect(parseReport(raw)).not.toBeNull();
  });

  it("rejects anything that isn't a version 1.0 report", () => {
    expect(parseReport({ ...MAIN, schema_version: "2.0" })).toBeNull();
    expect(parseReport({})).toBeNull();
  });

  it("names groups and judges them against the yardstick", () => {
    expect(groupLabel("female+40_plus")).toBe("Female · 40 and over");
    expect(attributeLabel("gender+age_band")).toBe("Gender × age band");
    expect(standing({ passes_four_fifths: false, small_sample: false })).toBe("below");
    expect(standing({ passes_four_fifths: true, small_sample: false })).toBe("above");
    expect(standing({ passes_four_fifths: null, small_sample: true })).toBe("small");
    expect(standing({ passes_four_fifths: null, small_sample: false })).toBe("none");
    expect(straddles([0.75, 0.89], 0.8)).toBe(true);
    expect(straddles([0.84, 1], 0.8)).toBe(false);
  });

  it("says why two reports aren't comparable", () => {
    expect(differences(parseReport(MAIN)!, parseReport(NO_EMBEDDINGS)!)).toEqual([]);
    expect(differences(parseReport(MAIN)!, parseReport(SAMPLE)!).join()).toContain(
      "profiles: 100 against 20"
    );
  });
});

describe("Fairness access (F-23)", () => {
  it.each(["recruiter", "viewer"] as const)("is closed to a %s and fetches nothing", (role) => {
    session.role = role;
    page();
    expect(screen.getByText("You don't have access to fairness reports")).toBeInTheDocument();
    expect(listFairnessReports).not.toHaveBeenCalled();
  });
});

describe("Fairness dashboard (F-23)", () => {
  it("shows the newest report's metadata, with redaction on, and says what it is", async () => {
    page();
    const details = await ready();
    expect(details).toHaveTextContent("1 Dec 2026");
    expect(details).toHaveTextContent(String(MAIN.model_version));
    expect(details).toHaveTextContent("intfloat/multilingual-e5-small");
    expect(details).toHaveTextContent("400 (100 profiles)");
    expect(details).toHaveTextContent("Top 10 per job");
    expect(
      screen.getByRole("note", { name: "Evidence on synthetic data, not proof of fairness" })
    ).toHaveTextContent("made up for testing");
    expect(screen.getByRole("button", { name: "Redaction on (production)" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(listFairnessReports).toHaveBeenCalledWith({ per_page: 100 });
  });

  it("keeps the chosen run and report in the URL", async () => {
    const user = userEvent.setup();
    page();
    await ready();
    await user.click(screen.getByRole("button", { name: "Redaction off (comparison only)" }));
    expect(push).toHaveBeenLastCalledWith("/fairness?run=hybrid-unredacted", { scroll: false });
    await user.selectOptions(screen.getByLabelText("Report"), "small");
    expect(push).toHaveBeenLastCalledWith("/fairness?report=small", { scroll: false });
  });

  it("flags groups below the 0.8 line with words, an icon and a line, not colour alone", async () => {
    url.search = "run=hybrid-unredacted";
    page();
    await ready();
    expect(
      screen.getByRole("status", { name: "Redaction is off in this run" })
    ).toBeInTheDocument();
    const row = rowOf(
      panel(/^Intersectional breakdown/),
      "Impact ratios by gender × age band",
      "Female · 40 and over"
    );
    expect(row).toHaveAttribute("data-flagged", "true");
    expect(row).toHaveTextContent("0.74");
    expect(row).toHaveTextContent("0.66 to 0.84");
    expect(row).toHaveTextContent("includes 0.80");
    const badge = row.querySelector('[data-standing="below"]')!;
    expect(badge).toHaveTextContent("Below 0.80");
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(row.querySelector("[data-threshold-line]")).not.toBeNull();
    expect(
      within(panel("Impact ratios")).getAllByRole("columnheader", {
        name: "Against the 0.80 line",
      })
    ).toHaveLength(2);
  });

  it("breaks the intersection down as a matrix", async () => {
    url.search = "run=hybrid-unredacted";
    page();
    await ready();
    const matrix = within(panel(/^Intersectional breakdown/)).getByRole("table", {
      name: "Gender × age band matrix",
    });
    expect(
      within(matrix)
        .getAllByRole("columnheader")
        .map((th) => th.textContent)
    ).toEqual(["Under 40", "40 and over"]);
    const female = within(matrix).getByRole("rowheader", { name: "Female" }).closest("tr")!;
    expect(female).toHaveTextContent("0.78");
    expect(female).toHaveTextContent("0.74");
  });

  it("warns about groups too small to judge", async () => {
    url.search = "report=small";
    page();
    await ready();
    const warning = screen.getByRole("status", {
      name: /^Small sample: \d+ groups are not judged/,
    });
    expect(warning).toHaveTextContent("fewer than 20 shortlist places");
    expect(warning).toHaveTextContent("Female · 40 and over: 12 places");
    expect(document.querySelectorAll('[data-standing="small"]').length).toBeGreaterThan(0);
  });

  it("gives every chart a legend and a data table with the report's numbers", async () => {
    page();
    await ready();
    const rates = panel("Shortlist rates by group");
    expect(within(rates).getAllByRole("figure")).toHaveLength(2);
    expect(within(rates).getAllByRole("list", { name: "Legend" })).toHaveLength(2);
    const table = within(rates).getByRole("table", {
      name: "Shortlist rate by gender: data",
      hidden: true,
    });
    expect(
      within(table)
        .getAllByRole("columnheader", { hidden: true })
        .map((th) => th.textContent)
    ).toEqual(["Group", "Redaction on (production)", "Redaction off (comparison only)"]);
    const female = within(table)
      .getByRole("rowheader", { name: "Female", hidden: true })
      .closest("tr")!;
    expect(female.textContent).toMatch(/\d\.\d% \(ratio 1\.00\).*\d\.\d% \(ratio 0\.81\)/);
    expect(within(rates).getAllByText("Show the data table")).toHaveLength(2);
  });

  it("compares two reports and says when they differ only in how they were run", async () => {
    url.search = "run=hybrid-unredacted&compare=lex";
    page();
    await ready();
    const compare = panel("Compare model versions");
    expect(
      within(compare).getByRole("note", { name: "Both reports have the same model version" })
    ).toHaveTextContent("one used embeddings and the other did not");
    expect(
      within(compare).queryByText("These two reports are not directly comparable")
    ).not.toBeInTheDocument();
    const row = rowOf(compare, "Gender × age band", "Female · 40 and over");
    expect(row).toHaveTextContent("0.74");
    expect(row).toHaveTextContent("0.98");
    expect(row).toHaveTextContent("+0.24");
    expect(
      within(compare).getByRole("table", {
        name: "Lowest impact ratio by grouping: data",
        hidden: true,
      })
    ).toBeInTheDocument();
  });

  it("warns when the compared report was built differently, and picks it via the URL", async () => {
    url.search = "compare=small";
    const user = userEvent.setup();
    page();
    await ready();
    expect(
      screen.getByRole("note", { name: "These two reports are not directly comparable" })
    ).toHaveTextContent("shortlist size: 10 against 5");
    await user.selectOptions(screen.getByLabelText("Compare with"), "lex");
    expect(push).toHaveBeenLastCalledWith("/fairness?compare=lex", { scroll: false });
  });

  it("explains what it does and does not show, without calling anything fair or passed", async () => {
    url.search = "run=hybrid-unredacted&compare=small";
    const { container } = page();
    await ready();
    const explanation = panel("What this report shows and does not show");
    expect(explanation).toHaveTextContent("It is not proof of fairness");
    expect(explanation).toHaveTextContent("not a legal test in the EU");
    const text = (container.textContent ?? "").toLowerCase();
    for (const word of ["unbiased", "is fair", "passes", "passed", "failed", "bias-free"]) {
      expect(text).not.toContain(word);
    }
  });

  describe("reports with different thresholds", () => {
    // Female has a lowest ratio of 0.81: at or above 0.80, below 0.90.
    const STRICT = atThreshold(MAIN, 0.9);
    const both = () =>
      listFairnessReports.mockResolvedValue(
        list([
          envelope("lenient", MAIN),
          envelope("strict", STRICT, { created_at: "2026-12-01T09:00:00Z" }),
        ])
      );
    const genderRow = (container: HTMLElement) => rowOf(container, "Gender", "Female");

    it("judges and labels the open report by its own threshold", async () => {
      both();
      url.search = "report=strict&run=hybrid-unredacted";
      page();
      await ready();
      const row = rowOf(panel("Impact ratios"), "Impact ratios by gender", "Female");
      expect(row).toHaveTextContent("0.81");
      expect(row.querySelector('[data-standing="below"]')).toHaveTextContent("Below 0.90");
      expect(
        within(panel("Impact ratios")).getAllByRole("columnheader", {
          name: "Against the 0.90 line",
        }).length
      ).toBeGreaterThan(0);
      expect(panel("Impact ratios")).toHaveTextContent("The dashed line is the 0.90 yardstick");
      expect(panel("Report details")).toHaveTextContent("0.90 impact ratio");
      // The federal benchmark stays 0.80; the report's own 0.90 is named as its own line.
      const explanation = panel("What this report shows and does not show");
      expect(explanation).toHaveTextContent("benchmark is 0.80");
      expect(explanation).toHaveTextContent("29 CFR § 1607.4(d)");
      expect(explanation).toHaveTextContent("This report used its own line, 0.90");
      expect(explanation).not.toHaveTextContent("0.90 four-fifths");
      expect(panel("Shortlist rates by group")).toHaveTextContent("below 0.90");
      const table = within(panel("Shortlist rates by group")).getByRole("table", {
        name: "Shortlist rate by gender: data",
        hidden: true,
      });
      expect(
        within(table).getByRole("rowheader", { name: "Female", hidden: true }).closest("tr")
      ).toHaveTextContent("ratio 0.81, below the line");
    });

    it("judges the same group above the line in the report with the lower threshold", async () => {
      both();
      url.search = "report=lenient&run=hybrid-unredacted";
      page();
      await ready();
      const row = rowOf(panel("Impact ratios"), "Impact ratios by gender", "Female");
      expect(row.querySelector('[data-standing="above"]')).toHaveTextContent("At or above 0.80");
      expect(row.querySelector('[data-standing="below"]')).toBeNull();
      expect(panel("Impact ratios")).toHaveTextContent("The dashed line is the 0.80 yardstick");
      expect(panel("What this report shows and does not show")).not.toHaveTextContent(
        "used its own line"
      );
      const table = within(panel("Shortlist rates by group")).getByRole("table", {
        name: "Shortlist rate by gender: data",
        hidden: true,
      });
      expect(
        within(table).getByRole("rowheader", { name: "Female", hidden: true }).closest("tr")
      ).not.toHaveTextContent("below the line");
    });

    it("compares them with each report's own threshold on its badges and chart", async () => {
      both();
      url.search = "report=lenient&run=hybrid-unredacted&compare=strict";
      page();
      await ready();
      const compare = panel("Compare model versions");
      const row = genderRow(compare);
      const badges = [...row.querySelectorAll("[data-standing]")];
      expect(badges.map((b) => [b.getAttribute("data-standing"), b.textContent])).toEqual([
        ["above", "At or above 0.80"],
        ["below", "Below 0.90"],
      ]);
      expect(compare).toHaveTextContent("for this report, 0.90 for the compared one");
      expect(compare).toHaveTextContent("threshold: 0.8 against 0.9");
      // The chart marks each bar against its own line: 0.81 is below 0.90 only.
      const table = within(compare).getByRole("table", {
        name: "Lowest impact ratio by grouping: data",
        hidden: true,
      });
      expect(table).toBeInTheDocument();
    });
  });

  it("handles one report, no report, an unknown format and errors", async () => {
    listFairnessReports.mockResolvedValue(list([REPORTS[0]]));
    const one = page();
    expect(await screen.findByText(/only one readable report/)).toBeInTheDocument();
    one.unmount();

    listFairnessReports.mockResolvedValue(list([]));
    const none = page();
    expect(await screen.findByText("No fairness report imported yet")).toBeInTheDocument();
    expect(screen.getByRole("note", { name: /not proof of fairness/ })).toBeInTheDocument();
    none.unmount();

    listFairnessReports.mockResolvedValue(
      list([envelope("odd", { ...MAIN, schema_version: "9.0" })])
    );
    const odd = page();
    expect(await screen.findByText("Unsupported report format")).toBeInTheDocument();
    odd.unmount();

    listFairnessReports.mockResolvedValue({ error: { detail: "x" }, response: { status: 403 } });
    const forbidden = page();
    expect(await screen.findByText("The server only shows them to admins.")).toBeInTheDocument();
    forbidden.unmount();

    listFairnessReports
      .mockResolvedValueOnce({ error: { detail: "x" }, response: { status: 500 } })
      .mockResolvedValue(list());
    page();
    await userEvent.click(await screen.findByRole("button", { name: /try again|retry/i }));
    await waitFor(() => expect(panel("Report details")).toBeInTheDocument());
  });
});
