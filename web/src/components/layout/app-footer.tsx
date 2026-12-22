import { ADVISORY_LINE, DEMO_LINE } from "@/lib/disclaimer-copy";
import { isDemoData } from "@/lib/demo-data";
import { publicEnv as env } from "@/lib/public-env";
import { cn } from "@/lib/utils";

/**
 * The footer of the signed-in app (F-32): one line, always there, saying what a score is. It sits
 * at the end of the page, not over the content, so it never covers a table or the pipeline board.
 * Frosted glass on a hairline, like the "Demo data" strip above the header.
 */
export function AppFooter({ className }: { className?: string }) {
  const demo = isDemoData(env);
  return (
    <footer className={cn("glass-bar border-t border-(--glass-border)", className)}>
      <div className="text-muted-foreground mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[12.5px] sm:px-6 lg:px-8">
        <p>{ADVISORY_LINE}</p>
        {demo && <p>{DEMO_LINE}</p>}
      </div>
    </footer>
  );
}
