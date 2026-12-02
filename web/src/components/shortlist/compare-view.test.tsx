import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  compareJobApplications: vi.fn(),
  getJob: vi.fn(),
  getJobShortlist: vi.fn(),
  getCandidate: vi.fn(),
  getApplication: vi.fn(),
  getApplicationScore: vi.fn(),
}));
const url = vi.hoisted(() => ({ search: "" }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(url.search) }));
vi.mock("@/api", () => api);

import { CompareView } from "./compare-view";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

const component = (name: string, score: number | null, weight = 0.5) => ({
  name,
  score,
  weight: score === null ? 0 : weight,
  contribution: score === null ? 0 : score * weight,
});
const item = (application_id: string, over: Record<string, unknown> = {}) => ({
  application_id,
  status: "scored",
  score: 69.99,
  band: "moderate",
  model_version: "hybrid-1.2.0",
  computed_at: "2026-12-01T10:00:00Z",
  skills: ["Docker", "Python"],
  experience_years: 5,
  components: [component("skill_overlap", 70), component("embedding_similarity", null)],
  // Not part of B-24. If a response ever carried them, they must not appear.
  full_name: "Alex Mercer",
  email: "alex@example.com",
  cv_phrase: "Python at SecretCorp",
  ...over,
});
const response = (items: unknown[]) => ({
  data: { items, advisory_note: "This score is advisory." },
  response: { status: 200 },
});

beforeEach(() => {
  vi.clearAllMocks();
  url.search = `ids=${B},${A},${C}`;
  api.getJob.mockResolvedValue({
    data: {
      id: "job-1",
      title: "Backend Engineer",
      required_skills: ["python"],
      preferred_skills: ["Redis"],
    },
    response: { status: 200 },
  });
  api.compareJobApplications.mockResolvedValue(
    response([
      item(B),
      item(A, { skills: ["Python", "Redis"], experience_years: null }),
      item(C, {
        status: "needs_manual_review",
        score: null,
        band: null,
        model_version: null,
        skills: [],
        components: [],
      }),
    ])
  );
});

const panel = (name: string) => screen.getByRole("table", { name });
const row = (table: HTMLElement, label: RegExp) =>
  within(table).getByRole("rowheader", { name: label }).closest("tr")!;

describe("CompareView (F-19)", () => {
  it("asks for the applications in the order picked and labels columns anonymously", async () => {
    render(<CompareView jobId="job-1" />);
    await screen.findByRole("table", { name: "Overview" });
    expect(api.compareJobApplications).toHaveBeenCalledWith("job-1", [B, A, C]);
    expect(
      within(panel("Overview"))
        .getAllByRole("columnheader")
        .map((th) => th.textContent)
    ).toEqual(["Candidate A", "Candidate B", "Candidate C"]);
  });

  it("keeps every panel and row aligned on the same candidate columns", async () => {
    render(<CompareView jobId="job-1" />);
    await screen.findByRole("table", { name: "Overview" });
    const tables = screen.getAllByRole("table");
    expect(tables).toHaveLength(4);
    for (const table of tables) {
      expect(table).toHaveClass("table-fixed", "w-full");
      expect(table.querySelectorAll("col")).toHaveLength(4);
      for (const tr of table.querySelectorAll("tbody tr")) {
        expect(tr.querySelectorAll("th, td")).toHaveLength(4);
      }
    }
    for (const table of tables) {
      expect(table.closest("section")).toHaveClass("surface");
    }
  });

  it("compares score, breakdown, experience and skills row by row", async () => {
    render(<CompareView jobId="job-1" />);
    await screen.findByRole("table", { name: "Overview" });

    const score = row(panel("Overview"), /^Score$/);
    expect(score).toHaveTextContent("69/100Moderate match");
    expect(score).toHaveTextContent("Needs manual review");

    const skills = row(panel("Score breakdown"), /^Skills$/);
    expect(within(skills).getAllByRole("meter")).toHaveLength(2);
    expect(within(skills).getAllByRole("meter")[0]).toHaveAttribute(
      "aria-valuetext",
      "70 out of 100, weight 50 percent, adds 35.0 points"
    );
    expect(row(panel("Score breakdown"), /Similarity of meaning/)).toHaveTextContent(
      "Not computed"
    );

    expect(row(panel("Experience"), /Total years/)).toHaveTextContent("5 years");
    expect(row(panel("Experience"), /Total years/)).toHaveTextContent("Not stated");

    const names = within(panel("Skills"))
      .getAllByRole("rowheader")
      .map((th) => th.textContent);
    expect(names).toEqual(["PythonRequired", "RedisNice-to-have", "Docker"]);
    const docker = within(row(panel("Skills"), /Docker/)).getAllByRole("cell");
    expect(docker.map((td) => td.textContent)).toEqual(["Listed", "Not listed", "Not listed"]);
  });

  it("never shows identities or raw CV text, and fetches nothing that has them", async () => {
    const { container } = render(<CompareView jobId="job-1" />);
    await screen.findByRole("table", { name: "Overview" });
    expect(container.innerHTML).not.toMatch(/Alex|Mercer|alex@example\.com|SecretCorp/);
    for (const fn of [
      api.getJobShortlist,
      api.getCandidate,
      api.getApplication,
      api.getApplicationScore,
    ]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    "",
    `ids=${A}`,
    `ids=${A},${A}`,
    "ids=x,y",
    `ids=${A},${B},${C},00000000-0000-4000-8000-00000000000d`,
  ])("asks for two or three distinct applications: %s", (search) => {
    url.search = search;
    render(<CompareView jobId="job-1" />);
    expect(screen.getByText("Choose two or three candidates to compare")).toBeInTheDocument();
    expect(api.compareJobApplications).not.toHaveBeenCalled();
  });

  it("explains when an application has left the shortlist", async () => {
    api.compareJobApplications.mockResolvedValue({
      error: { detail: "x" },
      response: { status: 404 },
    });
    render(<CompareView jobId="job-1" />);
    expect(
      await screen.findByText("One of these applications is no longer on the shortlist")
    ).toBeInTheDocument();
  });
});
