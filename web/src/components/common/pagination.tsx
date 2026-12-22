import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PaginationProps {
  page: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
  /** Singular/plural noun for the summary, e.g. "jobs". */
  noun: string;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  /**
   * The landmark's name. The default is fine when a page has one pagination; give each its own
   * (e.g. "Pagination, ranked candidates") when there are several, so they can be told apart.
   */
  label?: string;
  className?: string;
}

/** "Showing 1 – 10 of 24 jobs" with Previous/Next, as in the wireframe footer. */
export function Pagination({
  page,
  perPage,
  totalItems,
  totalPages,
  noun,
  onPageChange,
  disabled = false,
  label = "Pagination",
  className,
}: PaginationProps) {
  if (totalItems === 0) return null;

  const first = (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, totalItems);
  // Thousands separators: "10,300", not "10300", once a list is long.
  const n = (value: number) => value.toLocaleString("en-US");

  return (
    <nav
      aria-label={label}
      className={cn(
        "border-border flex flex-col items-center justify-between gap-3 border-t px-5 py-2.5 sm:flex-row",
        className
      )}
    >
      <p className="text-muted-foreground text-xs tabular-nums">
        Showing {n(first)} – {n(last)} of {n(totalItems)} {noun}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="xs"
          onClick={() => onPageChange(page - 1)}
          disabled={disabled || page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-3.5" />
          Previous
        </Button>
        <span
          className="text-muted-foreground px-1.5 font-mono text-[11.5px] tabular-nums"
          aria-current="page"
        >
          Page {n(page)} of {n(totalPages)}
        </span>
        <Button
          variant="outline"
          size="xs"
          onClick={() => onPageChange(page + 1)}
          disabled={disabled || page >= totalPages}
          aria-label="Next page"
        >
          Next
          <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </nav>
  );
}
