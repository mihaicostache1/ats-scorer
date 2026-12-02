import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockCandidates } from "@/mocks/fixtures/candidates";

const { push, createCandidate, listCandidates, getCandidate, listSimilarCandidates, session } =
  vi.hoisted(() => ({
    push: vi.fn(),
    createCandidate: vi.fn(),
    listCandidates: vi.fn(),
    getCandidate: vi.fn(),
    listSimilarCandidates: vi.fn(),
    session: { role: "recruiter" as "recruiter" | "viewer" },
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/candidates",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/api", () => ({ createCandidate, listCandidates, getCandidate, listSimilarCandidates }));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});

import { CandidatesList } from "./candidates-list";
import { PossibleDuplicates, type PossibleDuplicate } from "./possible-duplicates";
import { SimilarCandidates } from "./similar-candidates";

const existing = {
  ...mockCandidates[0],
  id: "existing",
  full_name: "Alex Mercer",
  email: "alex@example.com",
  phone: "+1 555 0199",
};
const fresh = {
  ...existing,
  id: "fresh",
  full_name: "Alexander Mercer",
  phone: "+1-555-0199",
  location: "Cluj",
};
const match: PossibleDuplicate = {
  candidate_id: "existing",
  full_name: "Alex Mercer",
  matched_on: ["email", "name"],
  name_similarity: 91.7,
};
const ok = <T,>(data: T, status = 200) => ({ data, response: { status } });
const list = (items: unknown[]) =>
  ok({ items, pagination: { page: 1, total_items: items.length, total_pages: 1 } });
const forbidden = /merge|combine|delete|replace|overwrite/i;

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "recruiter";
  listCandidates.mockResolvedValue(list([]));
  getCandidate.mockImplementation(async (id: string) => ok(id === "fresh" ? fresh : existing));
});

describe("PossibleDuplicates (F-21)", () => {
  it("says why each record matched and links to it, offering nothing that changes data", () => {
    render(<PossibleDuplicates matches={[match]} candidateId="fresh" />);
    const banner = screen.getByRole("region", { name: "Possible duplicate" });
    expect(banner).toHaveClass("surface");
    expect(banner).toHaveTextContent("Nothing is merged automatically.");
    expect(within(banner).getByRole("link", { name: "Alex Mercer" })).toHaveAttribute(
      "href",
      "/candidates/existing"
    );
    expect(within(banner).getByText("Same email")).toBeInTheDocument();
    expect(within(banner).getByText("Similar name · 91/100")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: forbidden })).toBeNull();
  });

  it("compares the two records side by side, read-only", async () => {
    const user = userEvent.setup();
    render(<PossibleDuplicates matches={[match]} candidateId="fresh" />);
    await user.click(screen.getByRole("button", { name: "Compare with Alex Mercer" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare records" });
    const table = await within(dialog).findByRole("table");
    const row = (name: RegExp) => within(table).getByRole("rowheader", { name }).closest("tr")!;
    expect(row(/^Email/)).toHaveTextContent("Same");
    expect(row(/^Phone/)).toHaveTextContent("Same"); // formatting differs, the number doesn't
    expect(row(/^Name/)).toHaveTextContent("Different");
    expect(row(/^Name/)).toHaveTextContent("Alexander Mercer");
    expect(within(dialog).getByRole("link", { name: "Open existing candidate" })).toHaveAttribute(
      "href",
      "/candidates/existing"
    );
    expect(within(dialog).queryByRole("button", { name: forbidden })).toBeNull();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });

  it("renders nothing without matches", () => {
    const { container } = render(<PossibleDuplicates matches={[]} candidateId="fresh" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Adding a candidate (F-21)", () => {
  async function open() {
    const user = userEvent.setup();
    render(<CandidatesList />);
    await user.click((await screen.findAllByRole("button", { name: "Add candidate" }))[0]);
    const dialog = await screen.findByRole("dialog", { name: "Add a candidate" });
    return { user, dialog };
  }
  const submit = (dialog: HTMLElement) =>
    within(dialog).getByRole("button", { name: "Add candidate" });

  it("is not offered to viewers", async () => {
    session.role = "viewer";
    render(<CandidatesList />);
    await screen.findByText("No candidates yet");
    expect(screen.queryByRole("button", { name: "Add candidate" })).toBeNull();
  });

  it("requires a name and a valid email", async () => {
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Email"), "nope");
    await user.click(submit(dialog));
    expect(await within(dialog).findByText("Enter their name")).toBeInTheDocument();
    expect(within(dialog).getByText("Enter a valid email address")).toBeInTheDocument();
    expect(createCandidate).not.toHaveBeenCalled();
  });

  it("hints at an exact match before saving, without blocking, then shows the API's matches", async () => {
    listCandidates.mockImplementation(async (q: { search?: string }) =>
      q.search
        ? list([existing, { ...existing, id: "other", email: "x@y.com", full_name: "Al" }])
        : list([])
    );
    createCandidate.mockResolvedValue(ok({ ...fresh, possible_duplicates: [match] }, 201));
    const { user, dialog } = await open();

    await user.type(within(dialog).getByLabelText("Full name"), "Alexander Mercer");
    await user.type(within(dialog).getByLabelText("Email"), "Alex@Example.com");
    expect(
      await within(dialog).findByText("Possibly already in your list", {}, { timeout: 3000 })
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Same email")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: /^Al \(/ })).toBeNull();
    expect(createCandidate).not.toHaveBeenCalled();
    expect(submit(dialog)).toBeEnabled();

    await user.type(within(dialog).getByLabelText("Consent given on (optional)"), "2026-11-01");
    await user.click(submit(dialog));
    await waitFor(() =>
      expect(createCandidate).toHaveBeenCalledWith({
        full_name: "Alexander Mercer",
        email: "Alex@Example.com",
        phone: null,
        location: null,
        consent_given_at: "2026-11-01T00:00:00Z",
      })
    );
    const done = await screen.findByRole("dialog", { name: "Candidate added" });
    expect(within(done).getByRole("region", { name: "Possible duplicate" })).toBeInTheDocument();
    expect(
      within(done).getByRole("button", { name: "Compare with Alex Mercer" })
    ).toBeInTheDocument();
    expect(within(done).queryByRole("button", { name: forbidden })).toBeNull();
    await user.click(within(done).getByRole("button", { name: "Open new candidate" }));
    expect(push).toHaveBeenCalledWith("/candidates/fresh");
  });

  it("says so when nothing looks like a duplicate", async () => {
    createCandidate.mockResolvedValue(ok({ ...fresh, possible_duplicates: [] }, 201));
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Full name"), "New Person");
    await user.type(within(dialog).getByLabelText("Email"), "new@example.com");
    await user.click(submit(dialog));
    const done = await screen.findByRole("dialog", { name: "Candidate added" });
    expect(done).toHaveTextContent("No possible duplicates were found.");
  });

  it("keeps the form and explains a server error", async () => {
    createCandidate.mockResolvedValue({ error: { detail: "Nope" }, response: { status: 500 } });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Full name"), "New Person");
    await user.type(within(dialog).getByLabelText("Email"), "new@example.com");
    await user.click(submit(dialog));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The server ran into a problem."
    );
    expect(within(dialog).getByLabelText("Full name")).toHaveValue("New Person");
  });
});

describe("SimilarCandidates (F-21)", () => {
  const results = [
    {
      candidate_id: "s1",
      full_name: "Jordan Lee",
      similarity: 0.8734,
      shared_skills: ["Python", "Docker"],
    },
    { candidate_id: "s2", full_name: "Casey Reed", similarity: 0.41, shared_skills: [] },
  ];

  it("lists matches with shared skills and a plain similarity number", async () => {
    listSimilarCandidates.mockResolvedValue(ok(results));
    render(<SimilarCandidates candidateId="fresh" />);
    const panel = await screen.findByRole("region", { name: "Similar candidates" });
    expect(await within(panel).findByRole("link", { name: "Jordan Lee" })).toHaveAttribute(
      "href",
      "/candidates/s1"
    );
    const skills = within(panel).getByRole("list", { name: "Skills shared with Jordan Lee" });
    expect(
      within(skills)
        .getAllByRole("listitem")
        .map((li) => li.textContent)
    ).toEqual(["Python", "Docker"]);
    expect(panel).toHaveTextContent("Similarity 0.87");
    expect(panel).toHaveTextContent("No shared recognised skills.");
    expect(panel).not.toHaveTextContent("%");
    expect(panel).toHaveClass("surface");
    expect(listSimilarCandidates).toHaveBeenCalledWith("fresh", 5);
  });

  it("explains an empty result and can be refreshed", async () => {
    listSimilarCandidates.mockResolvedValueOnce(ok([])).mockResolvedValue(ok(results));
    render(<SimilarCandidates candidateId="fresh" />);
    expect(await screen.findByText(/No similar candidates to show yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("link", { name: "Jordan Lee" })).toBeInTheDocument();
  });

  it("retries after an error", async () => {
    listSimilarCandidates
      .mockResolvedValueOnce({ error: { detail: "x" }, response: { status: 500 } })
      .mockResolvedValue(ok(results));
    render(<SimilarCandidates candidateId="fresh" />);
    await userEvent.click(await screen.findByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByRole("link", { name: "Jordan Lee" })).toBeInTheDocument();
  });

  it("is not shown to viewers, and nothing is fetched", () => {
    session.role = "viewer";
    const { container } = render(<SimilarCandidates candidateId="fresh" />);
    expect(container).toBeEmptyDOMElement();
    expect(listSimilarCandidates).not.toHaveBeenCalled();
  });
});
