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
        "border-border animate-pop-in flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed p-8 text-center",
        className
      )}
      role="status"
      {...props}
    >
      <div className="border-border bg-background-secondary text-muted-foreground mb-4 flex size-11 items-center justify-center rounded-lg border">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <Heading className="text-foreground text-headline">{title}</Heading>
      <p className="text-muted-foreground mt-1 max-w-sm text-sm leading-relaxed">{description}</p>
      {action && <div className="mt-6 flex items-center gap-3">{action}</div>}
    </div>
  );
}
