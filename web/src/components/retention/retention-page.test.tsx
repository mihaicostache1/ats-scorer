import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  getRetentionPolicy: vi.fn(),
  updateRetentionPolicy: vi.fn(),
  getLatestRetentionReport: vi.fn(),
  listCandidatesDueForRetention: vi.fn(),
}));
const { toast, session } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  session: { role: "admin" as "admin" | "recruiter" | "viewer" },
}));
vi.mock("@/api", () => api);
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { RetentionAccess } from "./retention-access";
import { RetentionPage } from "./retention-page";

const ok = <T,>(data: T) => ({ data, response: { status: 200 } });
const fail = (status: number, detail = "Something failed") => ({
  error: { detail },
  response: { status },
});

const policy = (enabled = false) => ({ retention_months: 6, auto_purge_enabled: enabled });
const dueCandidate = (n: number) => ({
  candidate_id: `cand-${n}`,
  full_name: `Candidate ${n}`,
  last_application_closed_at: "2026-05-01T00:00:00Z",
  deletion_due_at: "2026-11-01T00:00:00Z",
});
const duePage = (count: number) =>
  ok({
    items: Array.from({ length: Math.min(count, 10) }, (_, i) => dueCandidate(i + 1)),
    pagination: {
      page: 1,
      per_page: 10,
      total_items: count,
      total_pages: Math.ceil(count / 10),
      has_next: count > 10,
      has_prev: false,
    },
  });
const report = (over: Record<string, unknown> = {}) =>
  ok({
    id: "rep-1",
    run_date: "2026-12-14",
    cutoff_at: "2026-12-14T02:00:00Z",
    dry_run: true,
    items: [
      {
        candidate_id: "11111111-aaaa",
        deletion_due_at: "2026-11-01T00:00:00Z",
        outcome: "due",
        deletion_receipt_id: null,
      },
    ],
    created_at: "2026-12-14T02:00:09Z",
    ...over,
  });

function setup() {
  const user = userEvent.setup();
  render(
    <RetentionAccess>
      <RetentionPage />
    </RetentionAccess>
  );
  return { user };
}

const switchEl = () =>
  screen.findByRole("switch", { name: "Delete overdue candidates automatically" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
  session.role = "admin";
  api.getRetentionPolicy.mockResolvedValue(ok(policy(false)));
  api.listCandidatesDueForRetention.mockResolvedValue(duePage(3));
  api.getLatestRetentionReport.mockResolvedValue(report());
});
afterEach(() => vi.useRealTimers());

describe("Retention access (F-26)", () => {
  it.each(["recruiter", "viewer"] as const)("keeps a %s out, and fetches nothing", async (role) => {
    session.role = role;
    setup();
    expect(
      await screen.findByRole("heading", { name: "You don't have access to data retention" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("Automatic deletion switch", () => {
  it("shows that deletion is off, with the retention period", async () => {
    setup();
    expect(await switchEl()).not.toBeChecked();
    expect(screen.getByText(/Off: the daily run is a dry run/)).toBeInTheDocument();
    expect(screen.getByText(/6 months after the last application closes/)).toBeInTheDocument();
  });

  it("only opens a warning when switched on, and sends nothing", async () => {
    const { user } = setup();
    await user.click(await switchEl());

    const dialog = await screen.findByRole("dialog", { name: "Turn on automatic deletion?" });
    expect(dialog).toHaveTextContent(/permanently erases candidate data/);
    expect(dialog).toHaveTextContent(/cannot be undone/i);
    expect(dialog).toHaveTextContent(/audit log/);
    expect(dialog).toHaveTextContent(/3 candidates are overdue now/);
    expect(api.updateRetentionPolicy).not.toHaveBeenCalled();
    // Still off: only a saved change turns the switch. (The page is inert behind the dialog.)
    expect(screen.getByRole("switch", { hidden: true })).not.toBeChecked();
  });

  it("keeps the confirm button disabled until the warning is acknowledged", async () => {
    const { user } = setup();
    await user.click(await switchEl());
    const confirm = await screen.findByRole("button", { name: "Turn on automatic deletion" });
    expect(confirm).toBeDisabled();

    await user.click(confirm); // a disabled button does nothing
    expect(api.updateRetentionPolicy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: /I understand this permanently/ }));
    expect(confirm).toBeEnabled();
  });

  it("starts on Cancel, and Esc and Cancel leave it off without a request", async () => {
    const { user } = setup();
    await user.click(await switchEl());
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.updateRetentionPolicy).not.toHaveBeenCalled();
    expect(await switchEl()).not.toBeChecked();

    // The acknowledgement does not carry over to the next time.
    await user.click(await switchEl());
    expect(await screen.findByRole("checkbox", { name: /I understand/ })).not.toBeChecked();
  });

  it("turns it on from the confirm button only, then shows the saved state", async () => {
    api.updateRetentionPolicy.mockResolvedValue(ok(policy(true)));
    const { user } = setup();
    await user.click(await switchEl());
    await user.click(await screen.findByRole("checkbox", { name: /I understand/ }));
    await user.click(screen.getByRole("button", { name: "Turn on automatic deletion" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.updateRetentionPolicy).toHaveBeenCalledTimes(1);
    expect(api.updateRetentionPolicy).toHaveBeenCalledWith({ auto_purge_enabled: true });
    expect(toast.success).toHaveBeenCalled();
    expect(await switchEl()).toBeChecked();
    expect(screen.getByText(/On: candidates past their deadline are erased/)).toBeInTheDocument();
    expect(
      screen.getByText(/These candidates will be erased at the next run/, { selector: "p" })
    ).toBeInTheDocument();
  });

  it("stays open and says why when the API refuses", async () => {
    api.updateRetentionPolicy.mockResolvedValue(fail(403, "Admin access required"));
    const { user } = setup();
    await user.click(await switchEl());
    await user.click(await screen.findByRole("checkbox", { name: /I understand/ }));
    await user.click(screen.getByRole("button", { name: "Turn on automatic deletion" }));

    expect(await screen.findByText("Only admins can change data retention")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("switch", { hidden: true })).not.toBeChecked();
  });

  it("says when it could not count the overdue candidates", async () => {
    api.listCandidatesDueForRetention.mockResolvedValue(fail(500));
    const { user } = setup();
    await user.click(await switchEl());
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /number of overdue candidates could not be loaded/
    );
  });

  it("asks before turning it off, too", async () => {
    api.getRetentionPolicy.mockResolvedValue(ok(policy(true)));
    api.updateRetentionPolicy.mockResolvedValue(ok(policy(false)));
    const { user } = setup();
    await user.click(await switchEl());

    const dialog = await screen.findByRole("dialog", { name: "Turn off automatic deletion?" });
    expect(dialog).toHaveTextContent(/dry run/);
    expect(api.updateRetentionPolicy).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Turn off automatic deletion" }));
    await waitFor(() =>
      expect(api.updateRetentionPolicy).toHaveBeenCalledWith({ auto_purge_enabled: false })
    );
    await waitFor(async () => expect(await switchEl()).not.toBeChecked());
  });

  it("shows an error with a retry when the settings can't be loaded", async () => {
    api.getRetentionPolicy.mockResolvedValueOnce(fail(500, "Database unavailable"));
    const { user } = setup();
    expect(await screen.findByText("Couldn't load the retention settings")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();

    await user.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(await switchEl()).toBeInTheDocument();
  });
});

describe("Due at the next run", () => {
  it("lists who is overdue, linked to their profiles, and says it is only a dry run", async () => {
    setup();
    const link = await screen.findByRole("link", { name: "Candidate 1" });
    expect(link).toHaveAttribute("href", "/candidates/cand-1");
    expect(api.listCandidatesDueForRetention).toHaveBeenCalledWith({
      days: 0,
      page: 1,
      per_page: 10,
    });
    expect(
      await screen.findByText(/A dry run: these candidates will be listed in the report/)
    ).toBeInTheDocument();
  });

  it("says nothing is overdue", async () => {
    api.listCandidatesDueForRetention.mockResolvedValue(duePage(0));
    setup();
    expect(await screen.findByText("No candidates are overdue")).toBeInTheDocument();
    expect(screen.getByText("The next run would delete nothing.")).toBeInTheDocument();
  });

  it("shows a loading state first, with no rows and no error", async () => {
    api.listCandidatesDueForRetention.mockReturnValue(new Promise(() => {}));
    setup();
    const table = await screen.findByRole("table", { name: "Candidates overdue for deletion" });
    expect(table.parentElement).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("link", { name: /Candidate \d/ })).toBeNull();
    expect(screen.queryByText("No candidates are overdue")).toBeNull();
  });

  it("explains an error, and retries", async () => {
    api.listCandidatesDueForRetention.mockResolvedValueOnce(fail(500, "Query timed out"));
    const { user } = setup();
    expect(
      await screen.findByText("Couldn't load the candidates who are overdue")
    ).toBeInTheDocument();
    await user.click(
      within(
        screen.getByText("Couldn't load the candidates who are overdue").closest("div")!
          .parentElement!
      ).getByRole("button", { name: /try again|retry/i })
    );
    expect(await screen.findByRole("link", { name: "Candidate 1" })).toBeInTheDocument();
  });

  it("pages through the list", async () => {
    api.listCandidatesDueForRetention.mockResolvedValue(duePage(25));
    const { user } = setup();
    await screen.findByRole("link", { name: "Candidate 1" });
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(api.listCandidatesDueForRetention).toHaveBeenLastCalledWith({
        days: 0,
        page: 2,
        per_page: 10,
      })
    );
  });
});

describe("Last run", () => {
  it("summarizes a dry run in words and numbers", async () => {
    setup();
    expect(await screen.findByText("Dry run")).toBeInTheDocument();
    const stats = screen.getByText("Candidates processed").closest("dl")!;
    expect(within(stats).getByText("Would be erased").parentElement).toHaveTextContent("1");
    expect(screen.getByText(/does not anonymize/)).toBeInTheDocument();
    expect(screen.queryByText(/has not reported/)).toBeNull();
  });

  it("summarizes a live run", async () => {
    api.getLatestRetentionReport.mockResolvedValue(
      report({
        dry_run: false,
        items: [
          {
            candidate_id: "aaaaaaaa-1",
            deletion_due_at: "2026-11-01T00:00:00Z",
            outcome: "deleted",
            deletion_receipt_id: "r1",
          },
          {
            candidate_id: "bbbbbbbb-2",
            deletion_due_at: "2026-11-01T00:00:00Z",
            outcome: "skipped",
            deletion_receipt_id: null,
          },
        ],
      })
    );
    setup();
    expect(await screen.findByText("Live run")).toBeInTheDocument();
    const stats = screen.getByText("Candidates processed").closest("dl")!;
    expect(within(stats).getByText("Erased").parentElement).toHaveTextContent("1");
    expect(within(stats).getByText("Skipped").parentElement).toHaveTextContent("1");
  });

  it("links report entries to profiles, except erased candidates", async () => {
    api.getLatestRetentionReport.mockResolvedValue(
      report({
        dry_run: false,
        items: [
          {
            candidate_id: "aaaaaaaa-1",
            deletion_due_at: "2026-11-01T00:00:00Z",
            outcome: "deleted",
            deletion_receipt_id: "r1",
          },
          {
            candidate_id: "bbbbbbbb-2",
            deletion_due_at: "2026-11-01T00:00:00Z",
            outcome: "skipped",
            deletion_receipt_id: null,
          },
        ],
      })
    );
    setup();
    await screen.findByText("Live run");
    expect(screen.getByRole("link", { name: "bbbbbbbb" })).toHaveAttribute(
      "href",
      "/candidates/bbbbbbbb-2"
    );
    expect(screen.queryByRole("link", { name: "aaaaaaaa" })).toBeNull();
    expect(screen.getByText("aaaaaaaa")).toBeInTheDocument();
  });

  it("warns when the last scheduled run left no report", async () => {
    api.getLatestRetentionReport.mockResolvedValue(report({ run_date: "2026-12-12" }));
    setup();
    expect(
      await screen.findByText("The latest scheduled run has not reported")
    ).toBeInTheDocument();
  });

  it("says no run has happened yet when there is no report", async () => {
    api.getLatestRetentionReport.mockResolvedValue(fail(404, "No retention purge report"));
    setup();
    expect(await screen.findByText("No run has happened yet")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the last run")).toBeNull();
  });

  it("shows other errors, and retries", async () => {
    api.getLatestRetentionReport.mockResolvedValueOnce(fail(500, "Boom"));
    const { user } = setup();
    expect(await screen.findByText("Couldn't load the last run")).toBeInTheDocument();
    await user.click(
      within(
        screen.getByText("Couldn't load the last run").closest("div")!.parentElement!
      ).getByRole("button", { name: /try again|retry/i })
    );
    expect(await screen.findByText("Dry run")).toBeInTheDocument();
  });

  it("does not break the other sections when it fails", async () => {
    api.getLatestRetentionReport.mockResolvedValue(fail(500));
    setup();
    expect(await screen.findByText("Couldn't load the last run")).toBeInTheDocument();
    expect(await switchEl()).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Candidate 1" })).toBeInTheDocument();
  });
});
