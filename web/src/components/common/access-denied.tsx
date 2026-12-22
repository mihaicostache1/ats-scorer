"use client";

import * as React from "react";
import Link from "next/link";
import { Lock, type LucideIcon } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { SystemPage } from "@/components/common/system-page";
import { buttonVariants } from "@/components/ui/button";
import { ROLE_LABELS } from "@/components/users/use-users";
import { useSession } from "@/providers/session-provider";

export interface AccessDeniedProps {
  /** "You don't have access to the audit log". */
  title: string;
  /** Why, in a sentence: who can see it. */
  description: string;
  /** Where the way back goes. Defaults to the jobs list, which every role can open. */
  backHref?: string;
  backLabel?: string;
  icon?: LucideIcon;
  /**
   * `page` (the default) replaces the whole screen and carries the page's `h1`. `section` is for a
   * screen that already has its own header, so the state is an `h2` under it.
   */
  within?: "page" | "section";
}

/**
 * The 403 of the app: a signed-in person asked for something their role doesn't include. Only the
 * UI decides here; the API stays the source of truth and answers 403 to anyone else.
 */
export function AccessDenied({
  title,
  description,
  backHref = "/jobs",
  backLabel = "Back to jobs",
  icon: Icon = Lock,
  within = "page",
}: AccessDeniedProps) {
  const { user } = useSession();
  // An unknown role (a newer API) just leaves the hint out.
  const role = (user && ROLE_LABELS[user.role]?.toLowerCase()) || null;
  const back = (
    <Link href={backHref} className={buttonVariants({ variant: "outline" })}>
      {backLabel}
    </Link>
  );

  if (within === "section") {
    return <EmptyState icon={Icon} title={title} description={description} action={back} />;
  }
  return (
    <SystemPage
      code="403"
      label="No access"
      icon={Icon}
      title={title}
      description={description}
      actions={
        <Link href={backHref} className={buttonVariants({ size: "lg" })}>
          {backLabel}
        </Link>
      }
    >
      {role && (
        <p className="text-muted-foreground text-[13px] leading-relaxed">
          You&apos;re signed in as {/^[aeiou]/.test(role) ? "an" : "a"} {role}. If you need access,
          ask an admin of your workspace to change your role.
        </p>
      )}
    </SystemPage>
  );
}
