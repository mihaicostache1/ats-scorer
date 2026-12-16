import Link from "next/link";
import { Info } from "lucide-react";

import { cn } from "@/lib/utils";

export const HOW_SCORING_WORKS_HREF = "/how-scoring-works";

/**
 * F-24: the link from a displayed score to "How scoring works". The full variant carries visible
 * text; `compact` is an icon for tight spots (table headers, list rows) and keeps the same
 * accessible name, so a screen reader hears one consistent destination.
 */
export function ScoringInfoLink({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={HOW_SCORING_WORKS_HREF}
      aria-label={compact ? "How scoring works: factors, limits and human review" : undefined}
      title={compact ? "How scoring works" : undefined}
      className={cn(
        "text-link focus-visible:ring-ring inline-flex items-center gap-1 rounded-sm text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none",
        compact && "text-muted-foreground hover:text-foreground size-5 justify-center",
        className
      )}
    >
      <Info className="size-3.5 shrink-0" aria-hidden="true" />
      {!compact && <span>How scoring works</span>}
    </Link>
  );
}
