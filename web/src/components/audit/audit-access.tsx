"use client";

import * as React from "react";

import { AccessDenied } from "@/components/common/access-denied";
import { useSession } from "@/providers/session-provider";

/**
 * Keeps roles without `audit:read` (everyone but admins) out of the audit log. The children are not
 * rendered at all, so nothing is fetched. This only decides what the UI shows; the API stays the
 * source of truth and answers 403 to anyone else.
 */
export function AuditAccess({ children }: { children: React.ReactNode }) {
  const { can } = useSession();
  if (can("audit:read")) return <>{children}</>;

  return (
    <AccessDenied
      title="You don't have access to the audit log"
      description="The record of who did what is limited to admins."
    />
  );
}
