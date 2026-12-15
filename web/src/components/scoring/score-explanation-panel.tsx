"use client";

import * as React from "react";
import { ClipboardList, FileSearch } from "lucide-react";

import { getApplicationScore } from "@/api";
import { DecisionHistory } from "@/components/decision-history/decision-history";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  hasScoreDetail,
  ScoreBreakdown,
  scoreStatusLabel,
  type ScoreResponse,
} from "./score-breakdown";

function PanelSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading score explanation">
      <div className="flex justify-between">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-24" />
      </div>
      <Skeleton className="h-10 w-full" />
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-1.5 w-full rounded-full" />
        </div>
      ))}
    </div>
  );
}

const NO_SCORE_TEXT: Record<string, string> = {
  needs_manual_review:
    "The CV could not be read or needs a person to check it, so there is no score to explain. Open the CV and decide.",
  pending: "The score is still being worked out. Check back shortly.",
};

function PanelContent({
  applicationId,
  jobTitle,
  initialScore,
}: {
  applicationId: string;
  jobTitle?: string | null;
  initialScore?: ScoreResponse | null;
}) {
  const load = React.useCallback(
    async () => initialScore ?? unwrap(await getApplicationScore(applicationId)),
    [applicationId, initialScore]
  );
  const { state, refetch } = useResource(load);

  if (state.phase === "loading") return <PanelSkeleton />;
  if (state.phase === "error") {
    return state.notFound ? (
      <EmptyState
        icon={FileSearch}
        title="This application was not found"
        description="It may have been removed, or you may not have access to it."
        className="min-h-[200px]"
      />
    ) : (
      <ErrorState
        title="Couldn't load the score explanation"
        description="Something went wrong while fetching this score."
        error={state.error}
        onRetry={refetch}
        className="min-h-[200px]"
      />
    );
  }
  const score = state.data;
  if (!hasScoreDetail(score)) {
    return (
      <EmptyState
        icon={ClipboardList}
        title={scoreStatusLabel(score.status)}
        description={NO_SCORE_TEXT[score.status] ?? NO_SCORE_TEXT.pending}
        className="min-h-[200px]"
      />
    );
  }
  return <ScoreBreakdown score={score} jobTitle={jobTitle} headingLevel={3} />;
}

/**
 * F-15: the explanation of one application's score, in a glass side panel. Opened from the ranked
 * list (F-14) and from the candidate profile (F-9). Open while `applicationId` is set.
 */
export function ScoreExplanationPanel({
  applicationId,
  onClose,
  candidateName,
  jobTitle,
  initialScore,
  actions,
}: {
  applicationId: string | null;
  onClose: () => void;
  candidateName?: string | null;
  jobTitle?: string | null;
  /** A score already loaded by the page; skips the request. */
  initialScore?: ScoreResponse | null;
  /** Links for the footer, e.g. to the candidate profile or the ranked list. */
  actions?: React.ReactNode;
}) {
  const context = [candidateName, jobTitle].filter(Boolean).join(" · ");
  return (
    <Sheet
      open={applicationId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent closeLabel="Close score explanation">
        <SheetHeader>
          <SheetTitle>Score explanation</SheetTitle>
          <SheetDescription>
            {context && <span className="text-foreground font-medium">{context}. </span>}A match
            against this job&apos;s requirements, not an assessment of the person.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {applicationId !== null && (
            <div key={applicationId} className="space-y-8">
              <PanelContent
                applicationId={applicationId}
                jobTitle={jobTitle}
                initialScore={initialScore}
              />
              <div className="border-border border-t pt-6">
                <DecisionHistory applicationId={applicationId} />
              </div>
            </div>
          )}
        </SheetBody>
        {actions && <SheetFooter>{actions}</SheetFooter>}
      </SheetContent>
    </Sheet>
  );
}
