import { FlaskConical } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { publicEnv as env } from "@/lib/public-env";
import { isDemoData } from "@/lib/demo-data";
import { cn } from "@/lib/utils";

/**
 * A slim strip that says the data on screen is synthetic. Frosted glass on a hairline, in the
 * Cobalt tint: always there while the app runs on demo data, but it is a note, not an
 * alert: it takes no focus, makes no sound and sits above the header instead of over content.
 * It is an `aside` (a landmark named "Demo data") so that its words belong to a region, which is what
 * screen-reader users and the axe `region` rule expect of content outside `main`.
 * Renders nothing on a real workspace.
 */
export function DemoDataBanner({ className }: { className?: string }) {
  if (!isDemoData(env)) return null;
  return (
    <aside
      aria-label="Demo data"
      data-demo-banner=""
      className={cn("glass-bar border-b border-(--glass-border)", className)}
    >
      <div className="mx-auto flex min-h-9 max-w-[1440px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1.5 text-center text-[13px] sm:px-6 lg:px-8">
        <Badge
          variant="outline"
          className="border-electric/40 bg-electric-soft text-foreground gap-1.5"
        >
          <FlaskConical className="text-electric size-3" aria-hidden="true" />
          Demo data
        </Badge>
        <p className="text-muted-foreground">
          Every candidate, CV and score here is synthetic. No real people.
        </p>
      </div>
    </aside>
  );
}
