import * as React from "react";
import Link from "next/link";
import { SearchX, type LucideIcon } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { SystemPage } from "@/components/common/system-page";
import { buttonVariants } from "@/components/ui/button";

export interface NotFoundStateProps {
  /** "Job not found". */
  title: string;
  description?: string;
  icon?: LucideIcon;
  backHref: string;
  backLabel: string;
  /** See `AccessDenied`: `page` carries the `h1`, `section` sits under a page header. */
  within?: "page" | "section";
}

/**
 * The 404 of the app, for a record that isn't there (a job, a candidate, a CV): the link is out of
 * date or the record was removed. An address that matches no page at all is `app/not-found.tsx`.
 */
export function NotFoundState({
  title,
  description = "It may have been removed, or the link is wrong.",
  icon: Icon = SearchX,
  backHref,
  backLabel,
  within = "page",
}: NotFoundStateProps) {
  if (within === "section") {
    return (
      <EmptyState
        icon={Icon}
        title={title}
        description={description}
        action={
          <Link href={backHref} className={buttonVariants({ variant: "outline" })}>
            {backLabel}
          </Link>
        }
      />
    );
  }
  return (
    <SystemPage
      code="404"
      label="Not found"
      icon={Icon}
      title={title}
      description={description}
      actions={
        <Link href={backHref} className={buttonVariants({ size: "lg" })}>
          {backLabel}
        </Link>
      }
    >
      <p className="text-muted-foreground text-[13px] leading-relaxed">
        Nothing was changed. If you followed a link from someone, ask them to send it again.
      </p>
    </SystemPage>
  );
}
