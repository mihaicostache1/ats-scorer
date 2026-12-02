import { Suspense } from "react";
import { RankedCandidates, RankedCandidatesSkeleton } from "@/components/ranking/ranked-candidates";

export default async function RankedCandidatesPage({ params }: PageProps<"/jobs/[id]/candidates">) {
  const { id } = await params;
  return (
    <Suspense fallback={<RankedCandidatesSkeleton />}>
      <RankedCandidates jobId={id} />
    </Suspense>
  );
}
