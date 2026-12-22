import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { nav, session } = vi.hoisted(() => ({
  nav: { search: "", replace: vi.fn() },
  session: { status: "unauthenticated", sessionEnded: true } as {
    status: string;
    sessionEnded: boolean;
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/providers/session-provider", () => ({ useSession: () => session }));

import { RequireAuth } from "./require-auth";
import { describeReturnPath, SessionExpired, signInAgainHref } from "./session-expired";

beforeEach(() => {
  nav.search = "";
  nav.replace.mockReset();
  session.status = "unauthenticated";
  session.sessionEnded = true;
});

describe("the way back in", () => {
  it("names where the person will land, from the menu's own labels", () => {
    expect(describeReturnPath("/jobs/abc/shortlist?page=2")).toBe("Jobs");
    expect(describeReturnPath("/how-scoring-works#bands")).toBe("How scoring works");
    expect(describeReturnPath("/unknown/place")).toBeNull();
  });

  it("builds a sign-in link that keeps the address and says why", () => {
    expect(signInAgainHref("/jobs?q=eng&page=2")).toBe(
      "/login?next=%2Fjobs%3Fq%3Deng%26page%3D2&reason=expired"
    );
  });
});

describe("SessionExpired", () => {
  it("says the session ended, links back to sign-in at the same place and warns about unsaved work", () => {
    nav.search = "next=%2Fjobs%3Fq%3Deng";
    render(<SessionExpired />);
    expect(screen.getByRole("heading", { level: 1, name: "Your session has ended" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      "/login?next=%2Fjobs%3Fq%3Deng&reason=expired"
    );
    expect(screen.getByText(/you'll go back to Jobs/)).toBeVisible();
    expect(screen.getByText(/hadn't saved wasn't kept/)).toBeVisible();
  });

  it("refuses an address that leaves the app", () => {
    nav.search = "next=https%3A%2F%2Fevil.example%2F";
    render(<SessionExpired />);
    const href = screen.getByRole("link", { name: "Sign in again" }).getAttribute("href");
    expect(href).not.toContain("evil.example");
  });

  it("sends on at once someone who signed in again elsewhere", () => {
    session.status = "authenticated";
    nav.search = "next=%2Fjobs";
    render(<SessionExpired />);
    expect(nav.replace).toHaveBeenCalledWith("/jobs");
  });
});

describe("RequireAuth", () => {
  it("sends a session that ended to the session-expired page, with the whole address", () => {
    window.history.pushState({}, "", "/jobs?q=eng&page=2");
    render(
      <RequireAuth>
        <p>app</p>
      </RequireAuth>
    );
    expect(nav.replace).toHaveBeenCalledWith("/session-expired?next=%2Fjobs%3Fq%3Deng%26page%3D2");
    expect(screen.queryByText("app")).not.toBeInTheDocument();
  });

  it("sends someone who never signed in to the sign-in page", () => {
    session.sessionEnded = false;
    window.history.pushState({}, "", "/audit");
    render(
      <RequireAuth>
        <p>app</p>
      </RequireAuth>
    );
    expect(nav.replace).toHaveBeenCalledWith("/login?next=%2Faudit");
  });

  it("shows one loading status while the session is being checked", () => {
    session.status = "loading";
    render(
      <RequireAuth>
        <p>app</p>
      </RequireAuth>
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Checking your session" })).toBeVisible();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("renders the app once signed in", () => {
    session.status = "authenticated";
    render(
      <RequireAuth>
        <p>app</p>
      </RequireAuth>
    );
    expect(screen.getByText("app")).toBeVisible();
  });
});
