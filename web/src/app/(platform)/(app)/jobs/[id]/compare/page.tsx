import { Suspense } from "react";
import { CompareSkeleton, CompareView } from "@/components/shortlist/compare-view";

export default async function ComparePage({ params }: PageProps<"/jobs/[id]/compare">) {
  const { id } = await params;
  return (
    <Suspense fallback={<CompareSkeleton />}>
      <CompareView jobId={id} />
    </Suspense>
  );
}
