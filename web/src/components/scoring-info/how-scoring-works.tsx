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
 */
export function HowScoringWorks() {
  const load = React.useCallback(async () => {
    const [active, evaluation] = await Promise.all([getActiveScorerModel(), getScorerEvaluation()]);
    return { active: unwrap(active), card: parseModelCard(unwrap(evaluation)) };
  }, []);
  const { state, refetch } = useResource(load);

  return (
    <div className="space-y-6">
      <PageHeader
        title="How scoring works"
        description="What the match score is made of, what it ignores, how well it was tested and what to do if you want a person to decide instead."
      />

      {state.phase === "loading" && <HowScoringWorksSkeleton />}

      {state.phase === "error" && (
        <ErrorState
          title="Couldn't load the scoring information"
          description="Something went wrong while fetching the active model and its evaluation."
          error={state.error}
          onRetry={refetch}
        />
      )}

      {state.phase === "success" && !state.data.card && (
        <EmptyState
          icon={FileQuestion}
          title="The evaluation summary isn't available"
          description="The server returned a model card this version of the app can't read. The active model is still in use; ask an admin to check the deployment."
        />
      )}

      {state.phase === "success" && state.data.card && (
        <>
          <p className="text-muted-foreground max-w-3xl text-[13px] leading-relaxed">
            {state.data.card.notice}
          </p>
          <ActiveModelPanel active={state.data.active} card={state.data.card} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <FactorsPanel card={state.data.card} />
            <ExcludedPanel card={state.data.card} />
          </div>
          <EvaluationPanel card={state.data.card} />
          <LimitationsPanel card={state.data.card} />
          <HumanReviewPanel card={state.data.card} />
          <VersionsPanel card={state.data.card} />
        </>
      )}

      {/* Outside the card check: an admin can still switch models if the summary can't be read. */}
      {state.phase === "success" && <ModelSwitcher onSwitched={refetch} />}
    </div>
  );
}
