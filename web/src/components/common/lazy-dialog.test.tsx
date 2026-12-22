import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { lazyDialog } from "./lazy-dialog";

/** F-30: a dialog's code is fetched when it is first opened, and announced while it arrives. */

function setup() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const load = vi.fn(async () => {
    await gate;
    return {
      default: ({ open, title }: { open: boolean; title: string }) =>
        open ? <div role="dialog" aria-label={title} /> : <p>closed</p>,
    };
  });
  const Dialog = lazyDialog(load, "Opening the example form");
  return { Dialog, load, release };
}

describe("lazyDialog", () => {
  it("fetches nothing, and renders nothing, until the dialog is first opened", () => {
    const { Dialog, load } = setup();
    const { container } = render(<Dialog open={false} title="Example" />);
    expect(container).toBeEmptyDOMElement();
    expect(load).not.toHaveBeenCalled();
  });

  it("announces the wait in one polite status, then shows the dialog", async () => {
    const { Dialog, load, release } = setup();
    const { rerender } = render(<Dialog open={false} title="Example" />);

    rerender(<Dialog open title="Example" />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Opening the example form");
    expect(status).toHaveClass("sr-only");
    expect(load).toHaveBeenCalledTimes(1);

    release();
    expect(await screen.findByRole("dialog", { name: "Example" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stays mounted after it closes, so it can play its exit and reopen at once", async () => {
    const { Dialog, load, release } = setup();
    release();
    const { rerender } = render(<Dialog open title="Example" />);
    await screen.findByRole("dialog");

    rerender(<Dialog open={false} title="Example" />);
    expect(screen.getByText("closed")).toBeInTheDocument();
    rerender(<Dialog open title="Example" />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("can be warmed before it is needed", () => {
    const { Dialog, load } = setup();
    Dialog.preload();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
