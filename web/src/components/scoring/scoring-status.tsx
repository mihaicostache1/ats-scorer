import * as React from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ScoringStatus as Status } from "./use-job-scoring";

const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function Computed({ at, prefix }: { at: string; prefix: string }) {
  return (
    <>
      {prefix}{" "}
      <time dateTime={at} className="tabular-nums">
        {DATE_TIME.format(new Date(at))}
      </time>
    </>
  );
}

const TONE = {
  rescoring: { icon: RefreshCw, accent: "before:bg-info", iconClass: "text-info" },
  ready: { icon: CheckCircle2, accent: "before:bg-success", iconClass: "text-success" },
  failed: { icon: AlertTriangle, accent: "before:bg-warning", iconClass: "text-warning" },
  idle: {
    icon: CircleDashed,
    accent: "before:bg-border-strong",
    iconClass: "text-muted-foreground",
  },
} as const;

/**
 * F-18: whether a job's scores are current (B-22 `scoring_status`, `scores_computed_at`). Always
 * rendered at the same size, in every state and while loading: only its icon, accent and words
 * change, so nothing around it moves when a rescore starts or finishes. Colour is never the only
 * cue, and text stays foreground/muted on the glass surface (AA).
 */
export function ScoringStatus({
  status,
  computedAt,
  lost = false,
  className,
}: {
  /** Null while the job loads. */
  status: Status | null;
  computedAt: string | null;
  /** Polling gave up after repeated failures. */
  lost?: boolean;
  className?: string;
}) {
  const tone = TONE[status ?? "idle"];
  const Icon = tone.icon;

  let text: React.ReactNode;
  if (status === null) text = <span className="text-muted-foreground">Checking scores…</span>;
  else if (status === "rescoring")
    text = (
      <>
        <span className="text-foreground font-medium">Scores updating…</span>{" "}
        <span className="text-muted-foreground">
          {computedAt ? (
            <Computed at={computedAt} prefix="Last computed" />
          ) : (
            "First scores are being computed"
          )}
          {lost ? ". Couldn't check for updates; reload to see the latest." : "."}
        </span>
      </>
    );
  else if (status === "failed")
    text = (
      <>
        <span className="text-foreground font-medium">Scores couldn&apos;t be updated.</span>{" "}
        <span className="text-muted-foreground">
          {computedAt ? <Computed at={computedAt} prefix="Showing results from" /> : null}
          {computedAt ? "." : "Saving the job again retries it."}
        </span>
      </>
    );
  else if (status === "ready")
    text = (
      <>
        <span className="text-foreground font-medium">Scores up to date</span>
        {computedAt && (
          <span className="text-muted-foreground">
            {" "}
            · <Computed at={computedAt} prefix="last computed" />
          </span>
        )}
      </>
    );
  else text = <span className="text-muted-foreground">Not scored yet</span>;

  return (
    <p
      role="status"
      aria-live="polite"
      aria-busy={status === "rescoring" || undefined}
      data-status={status ?? "loading"}
      className={cn(
        "surface relative flex h-10 max-w-full min-w-0 items-center gap-2 overflow-hidden rounded-lg py-0 pr-3 pl-4 text-[13px]",
        // A 3px accent on the left edge carries the status colour, never the text itself.
        "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:transition-colors before:duration-(--motion-base)",
        tone.accent,
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 transition-colors duration-(--motion-base)",
          tone.iconClass,
          status === "rescoring" &&
            "animate-spin [animation-duration:1.6s] motion-reduce:animate-none"
        )}
      />
      <span className="min-w-0 truncate">{text}</span>
    </p>
  );
}
