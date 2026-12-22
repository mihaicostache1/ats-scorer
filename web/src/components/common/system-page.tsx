import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type SystemTone = "neutral" | "danger" | "warning";

/** Soft tile behind the icon, and the 3px status bar along the top edge (as on a toast). */
const TONES: Record<SystemTone, { tile: string; bar: string }> = {
  neutral: { tile: "bg-electric-soft text-electric", bar: "bg-electric" },
  danger: { tile: "bg-destructive-soft text-destructive", bar: "bg-destructive" },
  warning: { tile: "bg-warning-soft text-warning", bar: "bg-warning" },
};

export interface SystemPageProps {
  /** A short code in the eyebrow, such as "403" or "404". */
  code?: string;
  /** The words beside the code: "Forbidden", "Not found". */
  label: string;
  icon: LucideIcon;
  title: string;
  description: React.ReactNode;
  /** Buttons and links. The first one is the way forward. */
  actions?: React.ReactNode;
  /** Extra detail under the description, such as where a person was headed. */
  children?: React.ReactNode;
  tone?: SystemTone;
  /**
   * How the text is announced when the page appears *without* a navigation: "assertive" for
   * something that just went wrong (a session that ended, a crash), "polite" for a state that
   * replaces content. Leave it out for a page someone navigated to; the route announcer already
   * reads its `h1`.
   */
  live?: "polite" | "assertive";
  className?: string;
}

/**
 * One frame for every page that replaces a whole screen: no access (403), not found (404), a
 * session that ended, and an unexpected error. A Liquid Glass surface with a status bar, a code,
 * one `h1` and one clear way forward. The entrance finishes at once under reduced motion.
 */
export function SystemPage({
  code,
  label,
  icon: Icon,
  title,
  description,
  actions,
  children,
  tone = "neutral",
  live,
  className,
}: SystemPageProps) {
  const headingId = React.useId();
  const colours = TONES[tone];
  return (
    <section
      aria-labelledby={headingId}
      className={cn("mx-auto flex w-full max-w-xl flex-1 flex-col justify-center", className)}
    >
      <div className="surface animate-pop-in relative overflow-hidden rounded-2xl p-6 sm:p-10">
        <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-[3px]", colours.bar)} />
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-xl",
              colours.tile
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <p className="text-muted-foreground font-mono text-xs tracking-wide uppercase">
            {code && <span className="text-foreground font-semibold">{code}</span>}
            {code && (
              <span aria-hidden="true" className="px-2">
                /
              </span>
            )}
            {label}
          </p>
        </div>

        <div
          role={live === "assertive" ? "alert" : live === "polite" ? "status" : undefined}
          className="mt-6"
        >
          <h1 id={headingId} className="text-foreground text-title-1 text-balance">
            {title}
          </h1>
          <p className="text-muted-foreground mt-3 max-w-[48ch] text-[15px] leading-relaxed">
            {description}
          </p>
        </div>

        {children && <div className="mt-6">{children}</div>}

        {actions && (
          <div className="mt-8 flex flex-wrap items-center gap-3 [&>a]:min-h-11 [&>button]:min-h-11">
            {actions}
          </div>
        )}
      </div>
    </section>
  );
}
