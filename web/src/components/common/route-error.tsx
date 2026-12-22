"use client";

import * as React from "react";
import Link from "next/link";
import { RotateCcw, TriangleAlert } from "lucide-react";

import { SystemPage } from "@/components/common/system-page";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * The page that takes over when something throws while a screen renders (an unexpected bug, not an
 * API error: those are handled where they happen, with their own retry). It says plainly that
 * nothing was lost on the server, offers "Try again" first and a way out second, and keeps the
 * technical message behind a disclosure for whoever reports it.
 */
export function RouteError({
  error,
  retry,
  home = "/overview",
}: {
  error: unknown;
  retry: () => void;
  /** Where "Go to overview" leads. */
  home?: string;
}) {
  const [showDetails, setShowDetails] = React.useState(false);
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : null;
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : "";

  React.useEffect(() => {
    // Leaves a trace in the console for whoever is debugging; nothing is sent anywhere.
    console.error(error);
  }, [error]);

  return (
    <SystemPage
      code="Error"
      label="Something broke"
      icon={TriangleAlert}
      tone="danger"
      live="assertive"
      title="Something went wrong on this page"
      description="This page hit an unexpected problem and couldn't be shown. Nothing you've saved was changed. Try again, and if it keeps happening, tell your admin what you were doing."
      actions={
        <>
          <Button size="lg" onClick={retry} className="gap-2">
            <RotateCcw aria-hidden="true" />
            Try again
          </Button>
          <Link href={home} className={buttonVariants({ variant: "outline", size: "lg" })}>
            Go to overview
          </Link>
        </>
      }
    >
      {(message || digest) && (
        <div>
          <button
            type="button"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((open) => !open)}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 rounded px-1 py-2 text-xs underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
          >
            {showDetails ? "Hide technical details" : "Show technical details"}
          </button>
          {showDetails && (
            <pre className="bg-secondary text-foreground mt-2 max-w-full overflow-x-auto rounded-md p-3 text-left font-mono text-xs whitespace-pre-wrap">
              {[message, digest && `Reference: ${digest}`].filter(Boolean).join("\n")}
            </pre>
          )}
        </div>
      )}
    </SystemPage>
  );
}
