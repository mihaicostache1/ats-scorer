import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { Inbox } from "lucide-react";
import { Pagination } from "./pagination";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { backLinkName } from "@/components/layout/page-header";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";

/** F-27: small structural fixes from the accessibility audit, kept from slipping back. */

describe("backLinkName", () => {
  it("keeps a name that already contains the visible text (WCAG 2.5.3)", () => {
    expect(backLinkName("Back to jobs", "Back to jobs")).toBe("Back to jobs");
  });

  it("starts the name with the visible text when it doesn't", () => {
    expect(backLinkName("Back to job", "Senior Engineer")).toBe("Back to job: Senior Engineer");
  });
});

describe("Pagination", () => {
  it("shows the word its accessible name uses, and names each list apart", () => {
    render(
      <Pagination
        page={2}
        perPage={10}
        totalItems={25}
        totalPages={3}
        noun="jobs"
        label="Pagination, Strong matches"
        onPageChange={() => {}}
      />
    );
    expect(screen.getByRole("navigation", { name: "Pagination, Strong matches" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Previous page" })).toHaveTextContent("Previous");
  });
});

describe("EmptyState and ErrorState headings", () => {
  it("default to h2, and take a level so a page-replacing state can be the h1", () => {
    const { rerender } = render(
      <EmptyState icon={Inbox} title="Nothing here" description="Try again later." />
    );
    expect(screen.getByRole("heading", { name: "Nothing here", level: 2 })).toBeVisible();

    rerender(
      <EmptyState
        icon={Inbox}
        title="Nothing here"
        description="Try again later."
        headingLevel={1}
      />
    );
    expect(screen.getByRole("heading", { name: "Nothing here", level: 1 })).toBeVisible();

    rerender(<ErrorState title="Broke" headingLevel={1} />);
    expect(screen.getByRole("heading", { name: "Broke", level: 1 })).toBeVisible();
  });
});

function Demo({ withDescription }: { withDescription: boolean }) {
  const form = useForm({ defaultValues: { name: "" } });
  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="name"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Name</FormLabel>
            <FormControl>
              <Input {...field} />
            </FormControl>
            {withDescription && <FormDescription>Your full name.</FormDescription>}
            <FormMessage />
          </FormItem>
        )}
      />
    </Form>
  );
}

describe("FormControl aria-describedby", () => {
  it("points only at the description that is rendered, never at a missing message", () => {
    render(<Demo withDescription />);
    const input = screen.getByLabelText("Name");
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
    expect(ids).toHaveLength(1);
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
    expect(document.getElementById(ids[0])).toHaveTextContent("Your full name.");
  });

  it("has no aria-describedby when there is nothing to describe it", () => {
    render(<Demo withDescription={false} />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-describedby");
  });
});
