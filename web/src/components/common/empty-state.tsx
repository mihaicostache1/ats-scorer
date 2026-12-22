import * as React from "react";
import { FolderSearch, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  /**
   * The title's heading level (default 2, which sits under a page's `h1` without skipping one).
   * Use 1 when this replaces the whole page, e.g. "not found" or "no access", and 3 or more when
   * it sits inside a section that has its own `h2`.
   */
  headingLevel?: 1 | 2 | 3 | 4;
}

export function EmptyState({
  icon: Icon = FolderSearch,
  title,
  description,
  action,
  headingLevel = 2,
  className,
  ...props
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div
      className={cn(
        // A quiet glass well, not a second blurred surface: it is often placed inside a card.
        "animate-pop-in flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-(--glass-border) bg-[color-mix(in_srgb,var(--electric)_4%,transparent)] p-8 text-center",
        className
      )}
      role="status"
      {...props}
    >
      <div className="bg-electric-soft text-electric mb-4 flex size-11 items-center justify-center rounded-xl">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <Heading className="text-foreground text-headline">{title}</Heading>
      <p className="text-muted-foreground mt-1 max-w-sm text-sm leading-relaxed">{description}</p>
      {action && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 max-sm:[&>a]:min-h-11 max-sm:[&>button]:min-h-11">
          {action}
        </div>
      )}
    </div>
  );
}
