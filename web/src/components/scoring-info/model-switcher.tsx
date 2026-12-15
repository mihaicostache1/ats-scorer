"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";

import { listScorerModels } from "@/api";
import { ErrorState } from "@/components/common/error-state";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { Panel } from "@/components/fairness/fairness-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/providers/session-provider";
import { ActivateModelDialog, type ScorerModel } from "./activate-model-dialog";
import { shortHash } from "./model-card";

/**
 * Admin-only control to switch the organization's active scoring model (B-27). Other roles get
 * nothing at all, not a disabled control: they can't act on it and the API refuses them anyway
 * (403). Choosing a model never changes anything by itself; the confirmation dialog does.
 */
export function ModelSwitcher({ onSwitched }: { onSwitched: () => void }) {
  const { can } = useSession();
  if (!can("scorer-model:manage")) return null;
  return <SwitcherPanel onSwitched={onSwitched} />;
}

function SwitcherPanel({ onSwitched }: { onSwitched: () => void }) {
  const load = React.useCallback(async () => unwrap(await listScorerModels()), []);
  const { state, refetch } = useResource(load);
  const [choice, setChoice] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const selectId = React.useId();
  const hintId = React.useId();

  const models = state.phase === "success" ? state.data : [];
  const active = models.find((m) => m.active) ?? null;
  const picked = choice ?? active?.version ?? "";
  const target = models.find((m) => m.version === picked) ?? null;
  const unchanged = !target || target.active;

  return (
    <Panel
      title="Switch the active model"
      description="Admins only. This changes which model scores every candidate in your organization."
    >
      {state.phase === "loading" && (
        <div role="status" aria-label="Loading models" className="space-y-3">
          <Skeleton className="h-9 w-full max-w-md" />
          <Skeleton className="h-9 w-40" />
        </div>
      )}
      {state.phase === "error" && (
        <ErrorState
          title="Couldn't load the models"
          description="You may not have access, or something went wrong."
          error={state.error}
          onRetry={refetch}
          className="min-h-[140px]"
        />
      )}
      {state.phase === "success" && (
        <div className="space-y-3">
          <div className="max-w-md space-y-1.5">
            <label htmlFor={selectId} className="text-foreground text-[13px] font-medium">
              Scoring model
            </label>
            <Select
              id={selectId}
              value={picked}
              aria-describedby={hintId}
              onChange={(event) => setChoice(event.target.value)}
            >
              {models.map((model) => (
                <option key={model.version} value={model.version}>
                  {model.version} · {model.type} · {shortHash(model.config_hash)}
                  {model.active ? " (active)" : ""}
                </option>
              ))}
            </Select>
            <p id={hintId} className="text-muted-foreground text-xs">
              Picking a model changes nothing until you confirm. You will see what happens to
              existing scores first.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={unchanged} onClick={() => setConfirming(true)}>
              <ShieldCheck className="size-4" aria-hidden="true" />
              Switch model…
            </Button>
            {/* The version string is ~46 characters: let the badge wrap rather than push the page wide. */}
            {active && (
              <Badge
                variant="info"
                className="h-auto min-h-[22px] max-w-full py-1 leading-snug whitespace-normal"
              >
                Active: <span className="font-mono break-all">{active.version}</span>
              </Badge>
            )}
          </div>
        </div>
      )}

      <ActivateModelDialog
        current={active}
        target={target}
        open={confirming}
        onOpenChange={setConfirming}
        onActivated={(model: ScorerModel) => {
          setChoice(model.version);
          refetch();
          onSwitched();
        }}
      />
    </Panel>
  );
}
