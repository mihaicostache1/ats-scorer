import { Suspense } from "react";
import { AuditAccess } from "@/components/audit/audit-access";
import { AuditLog, AuditLogSkeleton } from "@/components/audit/audit-log";

export default function AuditPage() {
  // AuditLog reads the URL (`useSearchParams`), which must sit inside a Suspense boundary.
  return (
    <AuditAccess>
      <Suspense fallback={<AuditLogSkeleton />}>
        <AuditLog />
      </Suspense>
    </AuditAccess>
  );
}
