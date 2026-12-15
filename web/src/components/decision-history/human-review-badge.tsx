import { UserCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * F-25 (B-30): shown on an application whose candidate asked for a person, not the score, to
 * assess them. The words carry the meaning; the icon and tint only support them. `detail` is who
 * and when, for roles that may see it, and is kept out of the visible label so rows stay compact.
 */
export function HumanReviewBadge({ detail, className }: { detail?: string; className?: string }) {
  return (
    <Badge variant="info" title={detail} className={cn("gap-1", className)}>
      <UserCheck className="size-3" aria-hidden="true" />
      Human review requested
      {detail && <span className="sr-only">. {detail}</span>}
    </Badge>
  );
}
