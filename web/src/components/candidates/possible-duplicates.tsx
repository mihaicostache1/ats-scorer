"use client";

import * as React from "react";
import Link from "next/link";
import { Columns2, TriangleAlert } from "lucide-react";
import type { components } from "@/api/generated/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DuplicateCompareDialog } from "./duplicate-compare-dialog";

export type PossibleDuplicate = components["schemas"]["PossibleDuplicate"];

/** Why B-16 flagged a record, in words. The name similarity is RapidFuzz's 85–100. */
export function matchReasons(match: PossibleDuplicate): string[] {
  return match.matched_on.map((reason) => {
    if (reason === "email") return "Same email";
    if (reason === "phone") return "Same phone";
    return match.name_similarity === null
      ? "Similar name"
      : `Similar name · ${Math.floor(match.name_similarity)}/100`;
  });
}

/**
 * F-21 / US-16: existing records that look like this candidate (B-16). Strictly informational: it
 * links to each record and can compare them side by side. Nothing is ever merged, changed or
 * blocked.
 */
export function PossibleDuplicates({
  matches,
  candidateId,
  title,
  className,
}: {
  matches?: readonly PossibleDuplicate[];
  /** The candidate these match; without it there is nothing to compare against. */
  candidateId?: string;
  title?: string;
  className?: string;
}) {
  const heading = React.useId();
  const [comparing, setComparing] = React.useState<PossibleDuplicate | null>(null);
  if (!matches?.length) return null;

  return (
    <section
      aria-labelledby={heading}
      className={cn(
        // Glass with a 3px accent: the warning colour is on the edge and icon, never the text.
        "surface animate-pop-in before:bg-warning relative overflow-hidden rounded-xl py-4 pr-4 pl-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
        className
      )}
    >
      <h2 id={heading} className="text-foreground flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="text-warning size-4 shrink-0" aria-hidden="true" />
        {title ?? (matches.length === 1 ? "Possible duplicate" : "Possible duplicates")}
      </h2>
      <p className="text-muted-foreground mt-1 text-[13px]">
        Check before keeping both records. Nothing is merged automatically.
      </p>
      <ul className="divide-border mt-2 divide-y">
        {matches.map((match) => (
          <li
            key={match.candidate_id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 last:pb-0"
          >
            <div className="min-w-0">
              <Link
                href={`/candidates/${match.candidate_id}`}
                className="text-foreground focus-visible:ring-ring rounded-sm text-sm font-medium break-words underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
              >
                {match.full_name}
              </Link>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {matchReasons(match).map((reason) => (
                  <Badge key={reason} variant="outline" className="font-normal">
                    {reason}
                  </Badge>
                ))}
              </div>
            </div>
            {candidateId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="dialog"
                aria-label={`Compare with ${match.full_name}`}
                onClick={() => setComparing(match)}
              >
                <Columns2 aria-hidden="true" />
                Compare
              </Button>
            )}
          </li>
        ))}
      </ul>
      {candidateId && (
        <DuplicateCompareDialog
          candidateId={candidateId}
          match={comparing}
          onClose={() => setComparing(null)}
        />
      )}
    </section>
  );
}
