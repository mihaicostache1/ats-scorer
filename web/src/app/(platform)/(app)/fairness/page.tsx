import { Suspense } from "react";
import { FairnessAccess } from "@/components/fairness/fairness-access";
import { FairnessDashboard, FairnessSkeleton } from "@/components/fairness/fairness-dashboard";

export default function FairnessPage() {
  // The dashboard reads the URL (`useSearchParams`), which must sit inside a Suspense boundary.
  return (
    <FairnessAccess>
      <Suspense fallback={<FairnessSkeleton />}>
        <FairnessDashboard />
      </Suspense>
    </FairnessAccess>
  );
}
