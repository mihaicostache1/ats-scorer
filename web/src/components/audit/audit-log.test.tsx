import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({
  listAuditEvents: vi.fn(),
  exportAuditEvents: vi.fn(),
  listUsers: vi.fn(),
  listJobs: vi.fn(),
  getJobStages: vi.fn(),
}));
const { push, replace, toast, url, session } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  url: { search: "" },
  session: { role: "admin" as "admin" | "recruiter" | "viewer" },
}));

vi.mock("@/api", () => api);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/audit",
  useSearchParams: () => new URLSearchParams(url.search),
}));
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/providers/session-provider", async () => {
  const { can } = await import("@/lib/permissions");
  return { useSession: () => ({ can: (action: never) => can(session.role, action) }) };
});

import { AuditAccess } from "./audit-access";
import { AuditLog } from "./audit-log";

const ACTOR = "00000000-0000-4000-8000-00000000000a";
const JOB = "11111111-1111-4111-8111-111111111111";
const ok = <T,>(data: T) => ({ data, response: { status: 200 } });
const paged = (items: unknown[]) => ok({ items, pagination: { has_next: false } });

const events = [
  {
    id: "e1",
    org_id: "o",
    user_id: ACTOR,
    action: "move_application_stage",
    target_entity: "application",
    target_id: "22222222-2222-4222-8222-222222222222",
    details: { job_id: JOB, from_stage_id: "s1", to_stage_id: "s2", has_reason: false },
    ip_address: "10.0.0.1",
    user_agent: "Firefox",
    created_at: "2026-12-01T14:45:03Z",
  },
  {
    id: "e2",
    org_id: "o",
    user_id: null,
    action: "login",
    target_entity: "user",
    target_id: null,
    details: {},
    ip_address: null,
    user_agent: null,
    created_at: "2026-12-01T10:00:00Z",
  },
];
const log = (items: unknown[] = events, total = items.length, page = 1, size = 50) =>
  ok({ items, total, page, size });
const MOVE = "Moved an application on “Backend Engineer” from Applied to Shortlisted";

const createObjectURL = vi.fn(() => "blob:audit");
const revokeObjectURL = vi.fn();
let clicked: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  url.search = "";
  session.role = "admin";
  clicked = [];
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    clicked.push(this.download);
  });
  api.listAuditEvents.mockResolvedValue(log());
  api.listUsers.mockResolvedValue(
    paged([{ id: ACTOR, full_name: "Demo Admin", email: "admin@demo.com" }])
  );
  api.listJobs.mockImplementation(async (q: { status?: string }) =>
    paged(q.status ? [] : [{ id: JOB, title: "Backend Engineer" }])
  );
  api.getJobStages.mockResolvedValue(
    ok([
      { id: "s1", name: "Applied" },
      { id: "s2", name: "Shortlisted" },
    ])
  );
});
afterEach(() => vi.restoreAllMocks());

const page = () =>
  render(
    <AuditAccess>
      <AuditLog />
    </AuditAccess>
  );

describe("Audit log access (F-22)", () => {
  it.each(["recruiter", "viewer"] as const)("is closed to a %s and fetches nothing", (role) => {
    session.role = role;
    page();
    expect(screen.getByText("You don't have access to the audit log")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("explains a 403 from the server", async () => {
    api.listAuditEvents.mockResolvedValue({ error: { detail: "x" }, response: { status: 403 } });
    page();
    expect(await screen.findByText("The server only shows it to admins.")).toBeInTheDocument();
  });
});

describe("Audit log table (F-22)", () => {
  it("shows readable events with actor and UTC time, listing users only once", async () => {
    page();
    const table = await screen.findByRole("table", { name: "Audit events, newest first" });
    expect(await within(table).findByText(MOVE)).toBeInTheDocument();
    expect(within(table).getByText("Signed in")).toBeInTheDocument();
    expect(table).toHaveTextContent("Demo Admin");
    expect(table).toHaveTextContent("System");
    expect(table).toHaveTextContent("1 Dec 2026, 14:45:03 UTC");
    expect(api.listAuditEvents).toHaveBeenCalledWith({ page: 1, size: 50 });
    expect(api.listUsers).toHaveBeenCalledTimes(1); // listing users is itself audited
    expect(api.getJobStages).toHaveBeenCalledTimes(1);
  });

  it("sends the URL's filters and paging to the API and shows them", async () => {
    url.search = `actor=${ACTOR}&action=login&entity=user&from=2026-11-01&to=2026-11-30&page=2&size=25`;
    api.listAuditEvents.mockResolvedValue(log(events, 60, 2, 25));
    page();
    await waitFor(() =>
      expect(api.listAuditEvents).toHaveBeenCalledWith({
        actor_id: ACTOR,
        action: "login",
        entity: "user",
        from_date: "2026-11-01",
        to_date: "2026-11-30",
        page: 2,
        size: 25,
      })
    );
    const search = within(screen.getByRole("search"));
    await waitFor(() => expect(search.getByLabelText("Actor")).toHaveValue(ACTOR));
    expect(search.getByLabelText("Action")).toHaveValue("login");
    expect(search.getByLabelText("Entity")).toHaveValue("user");
    expect(search.getByLabelText("From")).toHaveValue("2026-11-01");
    expect(await screen.findByLabelText("Rows per page")).toHaveValue("25");
  });

  it("changing a filter updates the URL and goes back to page one", async () => {
    url.search = "page=3&size=25";
    api.listAuditEvents.mockResolvedValue(log(events, 100, 3, 25));
    const user = userEvent.setup();
    page();
    await user.selectOptions(await screen.findByLabelText("Action"), "download_cv");
    expect(push).toHaveBeenLastCalledWith("/audit?action=download_cv&size=25", { scroll: false });
    await user.click(await screen.findByRole("button", { name: /next/i }));
    expect(push).toHaveBeenLastCalledWith("/audit?page=4&size=25", { scroll: false });
    await user.selectOptions(screen.getByLabelText("Rows per page"), "100");
    expect(push).toHaveBeenLastCalledWith("/audit?size=100", { scroll: false });
  });

  it("applies a typed date after a pause", async () => {
    const user = userEvent.setup();
    page();
    await user.type(await screen.findByLabelText("From"), "2026-11-05");
    await waitFor(() =>
      expect(push).toHaveBeenLastCalledWith("/audit?from=2026-11-05", { scroll: false })
    );
  });

  it("explains a reversed date range without asking the API", async () => {
    url.search = "from=2026-12-02&to=2026-12-01";
    page();
    expect(await screen.findByRole("alert")).toHaveTextContent("“From” is after “To”");
    expect(api.listAuditEvents).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  });

  it("has loading, empty, filtered-empty and retryable error states", async () => {
    api.listAuditEvents.mockReturnValue(new Promise(() => {}));
    const first = page();
    expect(first.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    first.unmount();

    api.listAuditEvents.mockResolvedValue(log([]));
    const second = page();
    expect(await screen.findByText("No audit events yet")).toBeInTheDocument();
    second.unmount();

    url.search = "action=login";
    const third = page();
    expect(await screen.findByText("No events match these filters")).toBeInTheDocument();
    third.unmount();

    api.listAuditEvents
      .mockResolvedValueOnce({ error: { detail: "x" }, response: { status: 500 } })
      .mockResolvedValue(log());
    page();
    await userEvent.click(await screen.findByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByText("Signed in")).toBeInTheDocument();
  });

  it("opens the detail drawer from the keyboard and returns focus on Escape", async () => {
    const user = userEvent.setup();
    page();
    const trigger = await screen.findByRole("button", {
      name: `Details: ${MOVE}, 1 Dec 2026, 14:45:03 UTC`,
    });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    trigger.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Audit event" });
    expect(dialog).toHaveAccessibleDescription(MOVE);
    expect(dialog).toHaveClass("surface-overlay");
    // Opens at the top, not scrolled down to the raw record.
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "Audit event" })).toHaveFocus()
    );
    expect(dialog).toHaveTextContent("admin@demo.com");
    expect(dialog).toHaveTextContent("10.0.0.1");
    expect(within(dialog).getByLabelText("Raw details as JSON")).toHaveTextContent("has_reason");
    expect(within(dialog).getByRole("link", { name: "Open job" })).toHaveAttribute(
      "href",
      `/jobs/${JOB}`
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe("CSV export (F-22)", () => {
  it("exports with the filters but not the paging, saves the file and reloads", async () => {
    url.search = "action=login&page=2&size=25";
    api.listAuditEvents.mockResolvedValue(log(events, 30, 2, 25));
    api.exportAuditEvents.mockResolvedValue(ok(new Blob(["id\n1"], { type: "text/csv" })));
    const user = userEvent.setup();
    page();
    await screen.findByText("Signed in");
    const calls = api.listAuditEvents.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(api.exportAuditEvents).toHaveBeenCalledWith({ action: "login" });
    expect(clicked[0]).toMatch(/^audit-events-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:audit");
    await waitFor(() => expect(api.listAuditEvents.mock.calls.length).toBeGreaterThan(calls));
  });

  it("reports a failed export and saves nothing", async () => {
    api.exportAuditEvents.mockResolvedValue({ error: { detail: "x" }, response: { status: 500 } });
    const user = userEvent.setup();
    page();
    await screen.findByText("Signed in");
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.any(String), "Couldn't export the log")
    );
    expect(clicked).toHaveLength(0);
  });

  it("is off when nothing matches", async () => {
    api.listAuditEvents.mockResolvedValue(log([]));
    page();
    await screen.findByText("No audit events yet");
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  });
});
