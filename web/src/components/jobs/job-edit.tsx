"use client";

import Link from "next/link";
import { Briefcase } from "lucide-react";

import { NotFoundState } from "@/components/common/not-found-state";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { buttonVariants } from "@/components/ui/button";
import { JobDetailSkeleton } from "./job-detail";
import { JobForm } from "./job-form";
import { useJob } from "./use-job";

/** Loads the job, then shows the form pre-filled. */
export function JobEdit({ id }: { id: string }) {
  const { state, refetch } = useJob(id);

  if (state.phase === "loading") return <JobDetailSkeleton />;

  if (state.phase === "error") {
    return state.notFound ? (
      <NotFoundState
        icon={Briefcase}
        title="Job not found"
        backHref="/jobs"
        backLabel="Back to jobs"
      />
    ) : (
      <ErrorState
        title="Couldn't load this job"
        headingLevel={1}
        description="Something went wrong while fetching the job."
        error={state.error}
        onRetry={refetch}
      />
    );
  }

  // Archived jobs are read-only.
  if (state.job.status === "archived") {
    return (
      <EmptyState
        icon={Briefcase}
        title="This job is archived"
        headingLevel={1}
        description="Archived jobs can't be edited."
        action={
          <Link href={`/jobs/${id}`} className={buttonVariants({ variant: "outline" })}>
            Back to job
          </Link>
        }
      />
    );
  }

  return <JobForm job={state.job} />;
}
