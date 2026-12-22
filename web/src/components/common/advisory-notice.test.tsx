import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { ADVISORY_LINE, DEMO_LINE } from "@/lib/disclaimer-copy";

/** F-32: the disclaimer under the forms and in the footer of the signed-in app. */

const flags = vi.hoisted(() => ({ NEXT_PUBLIC_MOCK_API: true, NEXT_PUBLIC_DEMO_DATA: false }));
vi.mock("@/lib/public-env", () => ({ publicEnv: flags }));

import { AdvisoryNotice } from "./advisory-notice";
import { AppFooter } from "@/components/layout/app-footer";

afterEach(() => {
  flags.NEXT_PUBLIC_MOCK_API = true;
  flags.NEXT_PUBLIC_DEMO_DATA = false;
});

describe("AdvisoryNotice", () => {
  it("says it is advisory decision support and that people decide", () => {
    render(<AdvisoryNotice />);
    expect(screen.getByText("Advisory decision support")).toBeInTheDocument();
    expect(screen.getByText(/does not make hiring decisions/)).toBeInTheDocument();
    expect(screen.getByText(/no score rejects, hides or contacts anyone/)).toBeInTheDocument();
  });

  it("adds that the data is synthetic on a demo", () => {
    render(<AdvisoryNotice />);
    expect(screen.getByText(/Every candidate, CV and score is synthetic/)).toBeInTheDocument();
  });

  it("leaves the synthetic-data line out on a real workspace", () => {
    flags.NEXT_PUBLIC_MOCK_API = false;
    render(<AdvisoryNotice />);
    expect(screen.getByText("Advisory decision support")).toBeInTheDocument();
    expect(screen.queryByText(/synthetic/)).not.toBeInTheDocument();
  });

  it("is plain text, not a landmark or an alert", () => {
    render(<AdvisoryNotice />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});

describe("AppFooter", () => {
  it("is the page's footer and states what a score is", () => {
    render(<AppFooter />);
    const footer = screen.getByRole("contentinfo");
    expect(footer).toHaveTextContent(ADVISORY_LINE);
    expect(footer).toHaveTextContent(DEMO_LINE);
  });

  it("drops the demo line on a real workspace", () => {
    flags.NEXT_PUBLIC_MOCK_API = false;
    render(<AppFooter />);
    expect(screen.getByRole("contentinfo")).toHaveTextContent(ADVISORY_LINE);
    expect(screen.getByRole("contentinfo")).not.toHaveTextContent(DEMO_LINE);
  });
});
