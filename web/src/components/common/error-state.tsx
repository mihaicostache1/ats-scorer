"use client";

import * as React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ErrorStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  error?: Error | string;
  onRetry?: () => void;
  action?: React.ReactNode;
  /** The title's heading level; see `EmptyState`. Defaults to 2. */
  headingLevel?: 1 | 2 | 3 | 4;
}

export function ErrorState({
  title = "Something went wrong",
  description = "An error occurred while processing your request. Please try again.",
  error,
  onRetry,
  action,
  headingLevel = 2,
  className,
  ...props
}: ErrorStateProps) {
  const Heading = `h${headingLevel}` as const;
  const [showDetails, setShowDetails] = React.useState(false);
  const errorMessage =
    error instanceof Error ? error.message : typeof error === "string" ? error : null;

  return (
    <div
      role="alert"
      className={cn(
        "border-destructive/25 bg-destructive-soft/50 animate-pop-in flex min-h-[260px] flex-col items-center justify-center rounded-xl border p-8 text-center",
        className
      )}
      {...props}
    >
      <div className="bg-destructive-soft text-destructive mb-4 flex size-11 items-center justify-center rounded-xl">
        <AlertTriangle className="size-5" aria-hidden="true" />
      </div>
      <Heading className="text-foreground text-base font-semibold tracking-tight">{title}</Heading>
      <p className="text-muted-foreground mt-1 max-w-md text-sm">{description}</p>

      {errorMessage && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowDetails(!showDetails)}
            aria-expanded={showDetails}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded px-1 py-2 text-xs underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
          >
            {showDetails ? "Hide technical details" : "Show technical details"}
          </button>
          {showDetails && (
            <pre className="bg-secondary text-foreground mt-2 max-w-lg overflow-x-auto rounded-md p-3 text-left font-mono text-xs">
              {errorMessage}
            </pre>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 max-sm:[&>a]:min-h-11">
        {onRetry && (
          <Button variant="outline" onClick={onRetry} className="gap-2 max-sm:h-11">
            <RotateCcw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        )}
        {action}
      </div>
    </div>
  );
}
