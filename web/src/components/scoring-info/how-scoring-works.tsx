"use client";

import * as React from "react";
import { FileQuestion } from "lucide-react";

import { getActiveScorerModel, getScorerEvaluation } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorState } from "@/components/common/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ActiveModelPanel,
  EvaluationPanel,
  ExcludedPanel,
  FactorsPanel,
  HumanReviewPanel,
  LimitationsPanel,
  VersionsPanel,
} from "./card-sections";
import { ModelSwitcher } from "./model-switcher";
import { parseModelCard } from "./model-card";

export function HowScoringWorksSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading how scoring works">
      <Skeleton className="h-9 w-72" />
      {Array.from({ length: 3 }).map((_, i) => (
        <Skeleton key={i} className="h-40 w-full rounded-xl" />
      ))}
    </div>
  );
}

/**
 * F-24: what the scoring model reads and ignores, which version is in use, how it was evaluated,
 * where it is limited and how to ask for a person to look instead. Everything comes from the real
 * API: the active model (B-27) and the L-27 model card. Open to every signed-in role, because
 * everyone who sees a score may ask what it means. Only admins get the switcher.
 *
 * The two requests fail independently, and the switcher has its own request, so a broken
 * evaluation summary never takes away an admin's way to change the model.
 */
export function HowScoringWorks() {
  const loadActive = React.useCallback(async () => unwrap(await getActiveScorerModel()), []);
  const loadCard = React.useCallback(
    async () => parseModelCard(unwrap(await getScorerEvaluation())),
    []
  );
  const active = useResource(loadActive);
  const evaluation = useResource(loadCard);
  const refetchAll = () => {
    active.refetch();
    evaluation.refetch();
  };

  const loading = active.state.phase === "loading" || evaluation.state.phase === "loading";
  const card = evaluation.state.phase === "success" ? evaluation.state.data : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="How scoring works"
        description="What the match score is made of, what it ignores, how well it was tested and what to do if you want a person to decide instead."
      />

      {loading && <HowScoringWorksSkeleton />}

      {!loading && active.state.phase === "error" && (
        <ErrorState
          title="Couldn't load the scoring information"
          description="Something went wrong while fetching the active model."
          error={active.state.error}
          onRetry={active.refetch}
        />
      )}

      {!loading && evaluation.state.phase === "error" && (
        <ErrorState
          title="Couldn't load the evaluation summary"
          description="The weights, bands and test results are unavailable right now. The model in use is unaffected."
          error={evaluation.state.error}
          onRetry={evaluation.refetch}
          className="min-h-[160px]"
        />
      )}

      {!loading && evaluation.state.phase === "success" && !card && (
        <EmptyState
          icon={FileQuestion}
          title="The evaluation summary isn't available"
          description="The server returned a model card this version of the app can't read. The active model is still in use; ask an admin to check the deployment."
        />
      )}

      {!loading && active.state.phase === "success" && (
        <>
          {card && (
            <p className="text-muted-foreground max-w-3xl text-[13px] leading-relaxed">
              {card.notice}
            </p>
          )}
          <ActiveModelPanel active={active.state.data} card={card} />
          {card && (
            <>
              <div className="grid items-start gap-6 lg:grid-cols-2">
                <FactorsPanel card={card} active={active.state.data} />
                <ExcludedPanel card={card} active={active.state.data} />
              </div>
              <EvaluationPanel card={card} active={active.state.data} />
              <LimitationsPanel card={card} />
              <HumanReviewPanel card={card} />
              <VersionsPanel card={card} />
            </>
          )}
        </>
      )}

      {/* Always mounted, whatever the two requests above did: it loads the models itself. */}
      <ModelSwitcher onSwitched={refetchAll} />
    </div>
  );
}
