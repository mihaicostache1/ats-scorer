import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { isDemoData } from "@/lib/demo-data";
import { DemoDataBanner } from "./demo-data-banner";

/** F-29: the banner shows whenever the data is synthetic, and never on a real workspace. */

describe("isDemoData", () => {
  it("is true for the mock API and for a real API flagged as demo data", () => {
    expect(isDemoData({ NEXT_PUBLIC_MOCK_API: true, NEXT_PUBLIC_DEMO_DATA: false })).toBe(true);
    expect(isDemoData({ NEXT_PUBLIC_MOCK_API: false, NEXT_PUBLIC_DEMO_DATA: true })).toBe(true);
  });

  it("is false for a real API that isn't flagged", () => {
    expect(isDemoData({ NEXT_PUBLIC_MOCK_API: false, NEXT_PUBLIC_DEMO_DATA: false })).toBe(false);
  });
});

describe("DemoDataBanner", () => {
  it("shows as a named landmark, not an alert, in the test environment (mock API)", () => {
    render(<DemoDataBanner />);
    const note = screen.getByRole("complementary", { name: "Demo data" });
    expect(note).toHaveTextContent(/synthetic/);
    expect(note).toHaveTextContent(/No real people/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(note.querySelector("a, button")).toBeNull();
  });
});
