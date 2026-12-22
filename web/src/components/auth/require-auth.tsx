"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/providers/session-provider";

/**
 * Keeps signed-out visitors out of the app. While the session is being checked it shows a
 * placeholder, so protected content never flashes. Someone who was never signed in is sent to
 * `/login`; someone whose session ended while they worked is sent to `/session-expired`, which
 * says so. Either way the address they were on, filters and all, travels as `?next=`.
 */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status, sessionEnded } = useSession();
  const router = useRouter();

  React.useEffect(() => {
    if (status !== "unauthenticated") return;
    // Read in the effect: the search string is only known in the browser, and reading it here
    // keeps this layout from needing a Suspense boundary for `useSearchParams`.
    const here = `${window.location.pathname}${window.location.search}`;
    const next = here !== "/" ? `?next=${encodeURIComponent(here)}` : "";
    router.replace(`${sessionEnded ? "/session-expired" : "/login"}${next}`);
  }, [status, sessionEnded, router]);

  if (status !== "authenticated") {
    return (
      <div
        className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-4 px-6"
        role="status"
        aria-label="Checking your session"
      >
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }

  return <>{children}</>;
}
