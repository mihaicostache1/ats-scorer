import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const { session } = vi.hoisted(() => ({
  session: { user: { role: "recruiter" } as { role: string } | null },
}));
vi.mock("@/providers/session-provider", () => ({ useSession: () => session }));

import { AccessDenied } from "./access-denied";
import { NotFoundState } from "./not-found-state";
import { RouteError } from "./route-error";

/** F-29: the full-screen states share one frame; each says what happened and where to go next. */

beforeEach(() => {
  session.user = { role: "recruiter" };
});

describe("AccessDenied", () => {
  it("as a page: one h1, the 403 code, a way back and the role the person has", () => {
    render(
      <AccessDenied
        title="You don't have access to the audit log"
        description="Only admins can read it."
        backHref="/overview"
        backLabel="Back to overview"
      />
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "You don't have access to the audit log" })
    ).toBeVisible();
    expect(screen.getByText(/403/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to overview" })).toHaveAttribute(
      "href",
      "/overview"
    );
    expect(screen.getByText(/signed in as a recruiter/)).toBeVisible();
  });

  it("says 'an' before a vowel, and leaves the hint out for a role it doesn't know", () => {
    session.user = { role: "admin" };
    const { rerender } = render(<AccessDenied title="No" description="No." />);
    expect(screen.getByText(/signed in as an admin/)).toBeVisible();

    session.user = { role: "someone-new" };
    rerender(<AccessDenied title="No" description="No." />);
    expect(screen.queryByText(/signed in as/)).not.toBeInTheDocument();
  });

  it("inside a page: a section state that doesn't take over the h1", () => {
    render(<AccessDenied within="section" title="You can't see this list" description="No." />);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByText("You can't see this list")).toBeVisible();
  });
});

describe("NotFoundState", () => {
  it("as a page: 404, one h1, and a note that nothing was changed", () => {
    render(
      <NotFoundState
        title="Job not found"
        backHref="/jobs"
        backLabel="Back to jobs"
        description="It may have been removed."
      />
    );
    expect(screen.getByRole("heading", { level: 1, name: "Job not found" })).toBeVisible();
    expect(screen.getByText(/404/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to jobs" })).toHaveAttribute("href", "/jobs");
    expect(screen.getByText(/Nothing was changed/)).toBeVisible();
  });
});

describe("RouteError", () => {
  it("announces at once, retries on request and keeps the technical text folded", () => {
    const retry = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<RouteError error={new Error("boom: x is undefined")} retry={retry} />);

    expect(screen.getByRole("alert")).toHaveTextContent(/Something went wrong on this page/);
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show technical details" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByText(/boom: x is undefined/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Hide technical details" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Go to overview" })).toHaveAttribute(
      "href",
      "/overview"
    );
  });
});
