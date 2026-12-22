"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Clock } from "lucide-react";

import { safeNextPath, useRedirectWhenAuthenticated } from "@/components/auth/auth-card";
import { SystemPage } from "@/components/common/system-page";
import { NAV_SECTIONS } from "@/components/layout/nav-config";
import { buttonVariants } from "@/components/ui/button";

/** "/jobs/abc/shortlist?page=2" → "Jobs", so the page can say where the person will land. */
export function describeReturnPath(path: string): string | null {
  const pathname = path.split(/[?#]/)[0] ?? "";
  const items = NAV_SECTIONS.flatMap((section) => section.items);
  const match = items.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  return match?.title ?? null;
}

/** The link to sign in again: back to the same address, with a note on the sign-in page. */
export function signInAgainHref(next: string): string {
  return `/login?next=${encodeURIComponent(next)}&reason=expired`;
}

/**
 * The page a person lands on when their session ended while they were working (the 7-day refresh
 * cookie ran out, or an admin deactivated the account). It says what happened, that unsaved work
 * on the page wasn't kept, and takes them to sign in, then straight back to where they were,
 * including the filters in the address. Someone already signed in again (say, in another tab) is
 * sent on at once.
 */
export function SessionExpired() {
  useRedirectWhenAuthenticated();
  const next = safeNextPath(useSearchParams().get("next"));
  const place = describeReturnPath(next);

  return (
    <SystemPage
      label="Session ended"
      icon={Clock}
      tone="warning"
      live="polite"
      title="Your session has ended"
      description="You were signed out to keep your workspace safe, which happens after a long time away or when an admin changes your access. Sign in again to carry on."
      actions={
        <>
          <Link href={signInAgainHref(next)} className={buttonVariants({ size: "lg" })}>
            Sign in again
          </Link>
          <Link href="/" className={buttonVariants({ variant: "ghost", size: "lg" })}>
            Back to the homepage
          </Link>
        </>
      }
    >
      <p className="text-muted-foreground text-[13px] leading-relaxed">
        {place
          ? `After you sign in, you'll go back to ${place}, where you left off.`
          : "After you sign in, you'll go back to the page you were on."}{" "}
        Anything on that page you hadn&apos;t saved wasn&apos;t kept.
      </p>
    </SystemPage>
  );
}
