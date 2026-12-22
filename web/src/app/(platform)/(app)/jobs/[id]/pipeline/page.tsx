import { Suspense } from "react";
import { PipelineBoard, PipelineBoardSkeleton } from "@/components/pipeline/pipeline-board";

export default async function PipelinePage({ params }: PageProps<"/jobs/[id]/pipeline">) {
  const { id } = await params;
  return (
    <Suspense fallback={<PipelineBoardSkeleton />}>
      <PipelineBoard jobId={id} />
    </Suspense>
  );
}
