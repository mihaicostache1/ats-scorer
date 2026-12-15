import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast, ToastProvider } from "./toast";

/** The real provider, not a mock: this is about how a toast leaves. */

const EXIT_MS = 200;

beforeEach(() => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <p>the app</p>
    </ToastProvider>
  );
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** A toast is a plain live-region child unless it is an error or a warning, so find it by slot. */
const toasts = () => Array.from(document.querySelectorAll<HTMLElement>('[data-slot="toast"]'));
const toast1 = () => {
  const all = toasts();
  expect(all).toHaveLength(1);
  return all[0];
};

describe("a toast leaving", () => {
  it("slides in, with the enter animation and not the exit one", () => {
    act(() => toast.success("Saved", "Done"));

    const alert = toast1();
    expect(alert).toHaveTextContent("Saved");
    expect(alert).not.toHaveAttribute("data-leaving");
    expect(alert.className).toContain("animate-in");
    expect(alert.className).not.toContain("animate-toast-out");
  });

  it("plays its exit before it is removed, when dismissed", () => {
    act(() => toast.success("Saved", "Done"));

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));

    // Still on screen, now leaving: it can't be clicked, and it plays the exit animation.
    const alert = toast1();
    expect(alert).toHaveAttribute("data-leaving");
    expect(alert.className).toContain("animate-toast-out");
    expect(alert.className).toContain("pointer-events-none");

    advance(EXIT_MS - 1);
    expect(toast1()).toBeInTheDocument();

    advance(2);
    expect(toasts()).toHaveLength(0);
  });

  it("leaves the same way when it times out on its own", () => {
    act(() => toast({ title: "Heads up", description: "Going soon", duration: 1000 }));

    advance(999);
    expect(toast1()).not.toHaveAttribute("data-leaving");

    advance(2);
    expect(toast1()).toHaveAttribute("data-leaving");

    advance(EXIT_MS + 1);
    expect(toasts()).toHaveLength(0);
  });

  it("only takes away the toast that was dismissed", () => {
    act(() => {
      toast({ title: "First", duration: 0 });
      toast({ title: "Second", duration: 0 });
    });
    expect(toasts()).toHaveLength(2);

    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss notification" })[0]);
    advance(EXIT_MS + 1);

    const left = toasts();
    expect(left).toHaveLength(1);
    expect(left[0]).toHaveTextContent("Second");
    expect(left[0]).not.toHaveAttribute("data-leaving");
  });

  it("copes with being dismissed twice (a click just as the timer fires)", () => {
    act(() => toast({ title: "Once", duration: 300 }));

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    advance(300);
    advance(EXIT_MS + 1);

    expect(toasts()).toHaveLength(0);
  });
});

describe("how long a toast stays (WCAG 2.2.1)", () => {
  it("stays 5 seconds, and an error or warning stays 10", () => {
    act(() => {
      toast.success("Saved");
      toast.error("Couldn't save");
    });
    expect(toasts()).toHaveLength(2);

    advance(5_001);
    const left = toasts().filter((t) => !t.hasAttribute("data-leaving"));
    expect(left).toHaveLength(1);
    expect(left[0]).toHaveTextContent("Couldn't save");

    advance(5_000);
    expect(toasts().filter((t) => !t.hasAttribute("data-leaving"))).toHaveLength(0);
  });

  it("waits while the pointer is over it, then goes with the time that was left", () => {
    act(() => toast({ title: "Reading this", duration: 1000 }));
    const el = toast1();

    advance(600);
    fireEvent.mouseEnter(el);
    advance(10_000);
    expect(toast1()).not.toHaveAttribute("data-leaving");

    fireEvent.mouseLeave(el);
    advance(399);
    expect(toast1()).not.toHaveAttribute("data-leaving");
    advance(2);
    expect(toast1()).toHaveAttribute("data-leaving");
  });

  it("waits while focus is inside it, for keyboard users", () => {
    act(() => toast({ title: "Reach the button", duration: 1000 }));
    const button = screen.getByRole("button", { name: "Dismiss notification" });

    fireEvent.focus(button);
    advance(30_000);
    expect(toast1()).not.toHaveAttribute("data-leaving");

    fireEvent.blur(button);
    advance(1_001);
    expect(toast1()).toHaveAttribute("data-leaving");
  });

  it("stays until dismissed when it has no duration", () => {
    act(() => toast({ title: "Pinned", duration: 0 }));
    advance(120_000);
    expect(toast1()).not.toHaveAttribute("data-leaving");
  });
});

describe("how a toast is announced", () => {
  it("interrupts only for an error or a warning, and waits its turn otherwise", () => {
    act(() => {
      toast.success("Saved", "Done");
      toast.info("FYI");
      toast.error("Failed", "Oops");
      toast.warning("Careful");
    });
    const byText = (text: string) => screen.getByText(text).closest('[data-slot="toast"]');
    expect(byText("Saved")).not.toHaveAttribute("role");
    expect(byText("FYI")).not.toHaveAttribute("role");
    expect(byText("Failed")).toHaveAttribute("role", "alert");
    expect(byText("Careful")).toHaveAttribute("role", "alert");
    // The viewport is the one polite live region the others are announced through.
    expect(screen.getByRole("complementary", { name: "Notifications" })).toHaveAttribute(
      "aria-live",
      "polite"
    );
  });
});
