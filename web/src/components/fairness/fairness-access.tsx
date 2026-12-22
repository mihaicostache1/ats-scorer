"use client";

import * as React from "react";

import { AccessDenied } from "@/components/common/access-denied";
import { useSession } from "@/providers/session-provider";

/**
 * Keeps roles without `fairness:read` (everyone but admins) out of the fairness dashboard. The
 * children are not rendered at all, so nothing is fetched. This only decides what the UI shows;
 * the API stays the source of truth and answers 403 to anyone else.
 */
export function FairnessAccess({ children }: { children: React.ReactNode }) {
  const { can } = useSession();
  if (can("fairness:read")) return <>{children}</>;

  return (
    <AccessDenied
      title="You don't have access to fairness reports"
      description="The fairness dashboard is limited to admins."
    />
  );
}
