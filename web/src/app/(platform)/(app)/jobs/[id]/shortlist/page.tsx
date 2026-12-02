import { Suspense } from "react";
import { ShortlistSkeleton, ShortlistView } from "@/components/shortlist/shortlist-view";

export default async function ShortlistPage({ params }: PageProps<"/jobs/[id]/shortlist">) {
  const { id } = await params;
  return (
    <Suspense fallback={<ShortlistSkeleton />}>
      <ShortlistView jobId={id} />
    </Suspense>
  );
}
