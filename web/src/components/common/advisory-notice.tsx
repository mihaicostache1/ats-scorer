import { FlaskConical, UserCheck } from "lucide-react";

import { ADVISORY_STATEMENT, ADVISORY_TITLE, DEMO_STATEMENT } from "@/lib/disclaimer-copy";
import { isDemoData } from "@/lib/demo-data";
import { publicEnv as env } from "@/lib/public-env";
import { cn } from "@/lib/utils";

/**
 * The disclaimer under the sign-in, registration and invitation forms (F-32): frosted glass on a
 * hairline, in the Cobalt tint, like the "Demo data" strip. It is plain text inside the page's
 * main region, not a landmark or an alert: it is there to be read before signing in, takes no
 * focus and makes no sound. On a demo it adds a second line saying the data is synthetic.
 */
export function AdvisoryNotice({ className }: { className?: string }) {
  const demo = isDemoData(env);
  return (
    <div
      data-advisory-notice=""
      className={cn("surface rounded-xl px-4 py-3.5 text-[13px] leading-relaxed", className)}
    >
      <p className="text-foreground flex items-center gap-2 font-medium">
        <UserCheck className="text-electric size-4 shrink-0" aria-hidden="true" />
        {ADVISORY_TITLE}
      </p>
      <p className="text-muted-foreground mt-1.5">{ADVISORY_STATEMENT}</p>
      {demo && (
        <p className="text-muted-foreground mt-3 flex items-start gap-2 border-t border-(--glass-border) pt-3">
          <FlaskConical className="text-electric mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{DEMO_STATEMENT}</span>
        </p>
      )}
    </div>
  );
}
