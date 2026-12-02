import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockCandidates, mockCvDocuments } from "@/mocks/fixtures/candidates";
import { mockApplications } from "@/mocks/fixtures/applications";
import { mockJobs, mockPipelineStages } from "@/mocks/fixtures/jobs";
import { EXAMPLE_SCORE } from "@/components/scoring/score-fixture.test-utils";

const {
  getCandidate,
  listApplications,
  getJob,
  getJobStages,
  listCandidateCvDocuments,
  getCandidateCvDocument,
  getApplicationScore,
  updateApplicationStage,
  listRejectionReasons,
  download,
  toast,
} = vi.hoisted(() => ({
  getApplicationScore: vi.fn(),
  updateApplicationStage: vi.fn(),
  listRejectionReasons: vi.fn(),
  getCandidate: vi.fn(),
  listApplications: vi.fn(),
  getJob: vi.fn(),
  getJobStages: vi.fn(),
  listCandidateCvDocuments: vi.fn(),
  getCandidateCvDocument: vi.fn(),
  download: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock("@/api", () => ({
  getCandidate,
  listApplications,
  getJob,
  getJobStages,
  listCandidateCvDocuments,
  downloadCandidateCV: download,
  getCandidateCvDocument,
  retryCandidateCvExtraction: vi.fn(),
  getApplicationScore,
  updateApplicationStage,
  listRejectionReasons,
  listSimilarCandidates: vi.fn(async () => ({ data: [], response: { status: 200 } })),
}));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", () => ({ useSession: () => ({ can: () => true }) }));
vi.mock("@/api/upload-cv", () => ({ uploadCandidateCvWithProgress: vi.fn() }));

import { CandidateProfile } from "./candidate-profile";

const alex = mockCandidates[0];
const alexApps = mockApplications.filter((a) => a.candidate_id === alex.id);
const alexCvs = mockCvDocuments.filter((c) => c.candidate_id === alex.id);
const ok = <T,>(data: T) => ({ data, response: { status: 200 } });

beforeEach(() => {
  vi.clearAllMocks();
  getCandidate.mockResolvedValue(ok(alex));
  listApplications.mockResolvedValue(ok({ items: alexApps, pagination: {} }));
  getJob.mockImplementation(async (id: string) => ok(mockJobs.find((j) => j.id === id)));
  getJobStages.mockResolvedValue(ok(mockPipelineStages));
  listCandidateCvDocuments.mockResolvedValue(ok(alexCvs));
  getApplicationScore.mockResolvedValue({
    error: { detail: "Not found" },
    response: { status: 404 },
  });
  listRejectionReasons.mockResolvedValue(
    ok([
      { code: "relevant_experience", label: "Insufficient relevant experience" },
      { code: "other", label: "Other" },
    ])
  );
});

describe("Stage controls on the profile (F-16)", () => {
  const app = () => alexApps[0];
  const jobTitle = () => mockJobs.find((j) => j.id === app().job_id)!.title;
  const stageNamed = (name: string) => mockPipelineStages.find((s) => s.name === name)!;

  it("moves an application to another stage", async () => {
    updateApplicationStage.mockResolvedValue(
      ok({ ...app(), stage_id: stageNamed("Interview").id, status: "active" })
    );
    const user = userEvent.setup();
    render(<CandidateProfile id={alex.id} />);

    const select = await screen.findByRole("combobox", { name: `Stage for ${jobTitle()}` });
    await user.selectOptions(select, stageNamed("Interview").id);
    expect(select).toHaveValue(stageNamed("Interview").id);
    await waitFor(() =>
      expect(updateApplicationStage).toHaveBeenCalledWith(app().id, {
        stage_id: stageNamed("Interview").id,
        reason: null,
        note: null,
      })
    );
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue(stageNamed("Interview").id);
  });

  it("rejects with a reason, then locks the stage and shows the reason's label", async () => {
    updateApplicationStage.mockResolvedValue(
      ok({
        ...app(),
        stage_id: stageNamed("Rejected").id,
        status: "rejected",
        rejection_reason: "relevant_experience",
      })
    );
    const user = userEvent.setup();
    render(<CandidateProfile id={alex.id} />);

    const select = await screen.findByRole("combobox", { name: `Stage for ${jobTitle()}` });
    await user.selectOptions(select, stageNamed("Rejected").id);
    const dialog = await screen.findByRole("dialog", { name: "Reject Alex Mercer" });
    await user.click(
      await within(dialog).findByRole("radio", { name: "Insufficient relevant experience" })
    );
    await user.click(within(dialog).getByRole("button", { name: "Reject Alex Mercer" }));

    const applications = within(screen.getByRole("region", { name: "Applications" }));
    await waitFor(() =>
      expect(
        applications.queryByRole("combobox", { name: `Stage for ${jobTitle()}` })
      ).not.toBeInTheDocument()
    );
    expect(await applications.findByText("Reason: Insufficient relevant experience")).toBeVisible();
    expect(applications.getAllByText("Rejected").length).toBeGreaterThan(0);
  });
});

describe("CandidateProfile", () => {
  it("shows the matches reported when a CV finishes parsing", async () => {
    const pending = { ...alexCvs[0], status: "queued" };
    const match = mockCandidates[1];
    listCandidateCvDocuments.mockResolvedValue(ok([pending]));
    getCandidateCvDocument.mockResolvedValue(
      ok({
        ...pending,
        status: "parsed",
        possible_duplicates: [
          {
            candidate_id: match.id,
            full_name: match.full_name,
            matched_on: ["email", "name"],
            name_similarity: 91,
          },
        ],
      })
    );
    render(<CandidateProfile id={alex.id} />);
    await screen.findByText("Waiting to be processed…");
    expect(
      screen.queryByRole("region", { name: /^Possible duplicates?$/ })
    ).not.toBeInTheDocument();
    const warning = within(
      await screen.findByRole("region", { name: /^Possible duplicates?$/ }, { timeout: 3000 })
    );
    expect(warning.getByRole("link", { name: match.full_name })).toHaveAttribute(
      "href",
      `/candidates/${match.id}`
    );
    expect(warning.getByText("Same email")).toBeInTheDocument();
  });

  it("shows contact info, applications with stages, CVs with parse status and the parsed summary", async () => {
    render(<CandidateProfile id={alex.id} />);

    expect(
      await screen.findByRole("heading", { name: "Alex Mercer", level: 1 })
    ).toBeInTheDocument();

    const contact = within(screen.getByRole("region", { name: "Contact" }));
    expect(contact.getByRole("link", { name: /alex\.mercer@example\.com/ })).toHaveAttribute(
      "href",
      "mailto:alex.mercer@example.com"
    );
    expect(contact.getByRole("link", { name: /\+1-555-0199/ })).toHaveAttribute(
      "href",
      "tel:+15550199"
    );
    expect(contact.getByText("San Francisco, CA")).toBeInTheDocument();

    const applications = within(await screen.findByRole("region", { name: "Applications" }));
    expect(await applications.findByRole("link", { name: mockJobs[0].title })).toHaveAttribute(
      "href",
      `/jobs/${mockJobs[0].id}`
    );
    expect(applications.getAllByText("Shortlisted").length).toBeGreaterThan(0);

    const cvs = within(screen.getByRole("region", { name: "CVs" }));
    expect(await cvs.findByText("alex-mercer.pdf")).toBeInTheDocument();
    expect(cvs.getAllByText(/Parse status:/).length).toBe(alexCvs.length);

    const parsed = within(screen.getByRole("region", { name: "Parsed summary" }));
    expect(parsed.getAllByText("Backend Software Engineer").length).toBeGreaterThan(0);
    expect(parsed.getByText("FastAPI")).toBeInTheDocument();
    expect(parsed.getByText(/read-only/i)).toBeInTheDocument();
  });

  it("opens the score explanation for an application, using the score it already loaded", async () => {
    const app = alexApps[0];
    getApplicationScore.mockImplementation(async (id: string) =>
      id === app.id
        ? ok({ ...EXAMPLE_SCORE, application_id: app.id })
        : { error: { detail: "Not found" }, response: { status: 404 } }
    );
    const user = userEvent.setup();
    render(<CandidateProfile id={alex.id} />);

    const applications = within(await screen.findByRole("region", { name: "Applications" }));
    const trigger = await applications.findByRole("button", {
      name: `Why this score: ${mockJobs[0].title}`,
    });
    const calls = getApplicationScore.mock.calls.length;
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Score explanation" });
    expect(dialog).toHaveAccessibleDescription(new RegExp(`Alex Mercer · ${mockJobs[0].title}`));
    expect(await within(dialog).findByRole("meter", { name: "Skills" })).toBeInTheDocument();
    expect(within(dialog).getByText("k8s")).toBeInTheDocument();
    expect(getApplicationScore.mock.calls.length).toBe(calls);
    expect(within(dialog).getByRole("link", { name: "Open ranked list" })).toHaveAttribute(
      "href",
      `/jobs/${app.job_id}/candidates`
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("shows a loading state first", () => {
    getCandidate.mockReturnValue(new Promise(() => {}));
    render(<CandidateProfile id={alex.id} />);
    expect(screen.getByRole("status", { name: "Loading candidate" })).toBeInTheDocument();
  });

  it("shows not-found for a 404", async () => {
    getCandidate.mockResolvedValue({
      data: undefined,
      error: { detail: "nope" },
      response: { status: 404 },
    });
    render(<CandidateProfile id="missing" />);
    expect(await screen.findByText("Candidate not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to candidates" })).toBeInTheDocument();
  });

  it("shows an error state with retry for other failures", async () => {
    getCandidate.mockResolvedValueOnce({ data: undefined, error: {}, response: { status: 500 } });
    const user = userEvent.setup();
    render(<CandidateProfile id={alex.id} />);
    expect(await screen.findByText("Couldn't load this candidate")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Alex Mercer", level: 1 })
    ).toBeInTheDocument();
  });

  it("shows friendly empty states for a candidate with no applications, CVs or parsed data", async () => {
    const emilia = mockCandidates[3]; // parsed_data is {}
    getCandidate.mockResolvedValue(ok(emilia));
    listApplications.mockResolvedValue(ok({ items: [], pagination: {} }));
    listCandidateCvDocuments.mockResolvedValue(ok([]));
    render(<CandidateProfile id={emilia.id} />);

    expect(await screen.findByText("Not applied to any job yet.")).toBeInTheDocument();
    expect(await screen.findByText("No CVs uploaded yet.")).toBeInTheDocument();
    expect(screen.getByText(/Not parsed yet/)).toBeInTheDocument();
  });

  it("shows the reason a CV failed", async () => {
    const failed = mockCvDocuments.find((c) => c.status === "failed")!;
    listCandidateCvDocuments.mockResolvedValue(ok([failed]));
    render(<CandidateProfile id={alex.id} />);

    expect(await screen.findByText(failed.error_message!)).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("keeps the rest of the profile when one section fails, and retries just that section", async () => {
    listCandidateCvDocuments.mockResolvedValueOnce({
      data: undefined,
      error: {},
      response: { status: 500 },
    });
    const user = userEvent.setup();
    render(<CandidateProfile id={alex.id} />);

    expect(await screen.findByText("Couldn't load CVs")).toBeInTheDocument();
    // Other sections are unaffected.
    expect(await screen.findByRole("link", { name: mockJobs[0].title })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Alex Mercer", level: 1 })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("alex-mercer.pdf")).toBeInTheDocument();
  });

  it("still lists an application when its job can't be loaded", async () => {
    getJob.mockResolvedValue({ data: undefined, error: {}, response: { status: 404 } });
    getJobStages.mockResolvedValue({ data: undefined, error: {}, response: { status: 404 } });
    render(<CandidateProfile id={alex.id} />);

    expect((await screen.findAllByText("Unknown job")).length).toBe(alexApps.length);
    expect(screen.getAllByText("Unknown stage").length).toBe(alexApps.length);
  });

  describe("CV download", () => {
    it("saves the file fetched with the session, without linking to it", async () => {
      const blob = new Blob(["%PDF-"], { type: "application/pdf" });
      download.mockResolvedValue(ok(blob));
      const createObjectURL = vi.fn(() => "blob:cv");
      const revokeObjectURL = vi.fn();
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      const user = userEvent.setup();
      render(<CandidateProfile id={alex.id} />);
      await user.click(await screen.findByRole("button", { name: "Download alex-mercer.pdf" }));

      await waitFor(() => expect(download).toHaveBeenCalledWith(alex.id, alexCvs[0].id));
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(click).toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:cv");
      click.mockRestore();
    });

    it("reports a failed download as a toast", async () => {
      download.mockResolvedValue({
        data: undefined,
        error: { detail: "File is missing" },
        response: { status: 404 },
      });
      const user = userEvent.setup();
      render(<CandidateProfile id={alex.id} />);
      await user.click(await screen.findByRole("button", { name: "Download alex-mercer.pdf" }));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("File is missing", "Couldn't download CV")
      );
    });
  });
});
