"use client";

import "./globals.css";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";

/**
 * The last resort: an error in the root layout or in a page outside the workspace (sign-in, the
 * public site). It replaces the whole document, so it brings its own `<html>` and `<body>` and
 * loads the global styles itself. It uses the Ink surface of the 404 page, whatever the theme.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : "";
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <title>Something went wrong</title>
      </head>
      <body className="flex min-h-full flex-col">
        <main className="bg-ink-950 text-canvas relative isolate flex min-h-screen flex-col [color-scheme:dark]">
          <div aria-hidden="true" className="ambient-ink absolute inset-0 -z-10" />
          <div aria-hidden="true" className="bg-blueprint mask-fade-y absolute inset-0 -z-10" />
          <div className="mx-auto flex w-full max-w-[1360px] flex-1 flex-col justify-center px-6 pb-24 sm:px-10 lg:px-16">
            <p role="alert" className="text-eyebrow text-mist flex items-center gap-3">
              <TriangleAlert className="text-cobalt-300 size-4" aria-hidden="true" />
              <span className="text-cobalt-300">Error</span>
              <span aria-hidden="true" className="text-ink-700">
                /
              </span>
              Something broke
            </p>
            <h1 className="text-section mt-6 max-w-[18ch]">Something went wrong.</h1>
            <p className="text-mist mt-6 max-w-md leading-relaxed">
              The page hit an unexpected problem and couldn&apos;t be shown. Nothing you&apos;ve
              saved was changed.
              {digest && <span className="mt-3 block font-mono text-xs">Reference: {digest}</span>}
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
              <button
                type="button"
                onClick={() => retry()}
                className="bg-canvas text-ink-950 focus-visible:outline-cobalt-300 inline-flex h-11 items-center rounded-[10px] px-5 text-[15px] font-semibold transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-[3px]"
              >
                Try again
              </button>
              <Link
                href="/"
                className="text-canvas hover:text-cobalt-300 focus-visible:outline-cobalt-300 inline-flex min-h-11 items-center rounded-md text-[15px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                Back to the homepage
              </Link>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
