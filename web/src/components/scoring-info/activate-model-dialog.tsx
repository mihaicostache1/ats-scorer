"use client";

import * as React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

import { activateScorerModel } from "@/api";
import type { components } from "@/api/generated/schema";
import { ActionAlert } from "@/components/users/action-alert";
import type { UserActionError } from "@/components/users/user-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";

export type ScorerModel = components["schemas"]["ScorerModelResponse"];

/** The API's refusals, worded for the admin who clicked. */
export function describeActivationError(error: unknown, status?: number): UserActionError {
  if (status === 403) return { title: "Only admins can switch the scoring model" };
  if (status === 404) {
    return {
      title: "That model is no longer available",
      description: "Reload the page to see the models this workspace can use.",
    };
  }
  if (status === 409) {
    return {
      title: "This deployment can't load that model",
      description: "Nothing was changed and the current model is still active.",
    };
  }
  return { title: parseApiFailure(error, status).message };
}

export function jobsQueuedText(count: number): string {
  if (count === 0) return "No jobs needed rescoring.";
  return `${count} ${count === 1 ? "job was" : "jobs were"} queued for rescoring.`;
}

/**
 * Confirmation before switching the organization's active scoring model. Switching rescoring every
 * open job is the part people don't expect, so the dialog says what happens to existing scores
 * before it lets anyone confirm. Focus starts on Cancel, Esc closes it, and it can't be dismissed
 * while the request is in flight. A refusal is shown inside the dialog, which stays open.
 */
export function ActivateModelDialog({
  current,
  target,
  open,
  onOpenChange,
  onActivated,
}: {
  current: ScorerModel | null;
  target: ScorerModel | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onActivated: (model: ScorerModel, jobsScheduled: number) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<UserActionError | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  // A previous refusal must not greet the next model that is picked.
  const [seenVersion, setSeenVersion] = React.useState<string | undefined>(target?.version);
  if (target?.version !== seenVersion) {
    setSeenVersion(target?.version);
    setFailure(null);
  }

  const confirm = async () => {
    if (!target) return;
    setBusy(true);
    setFailure(null);
    try {
      const { data, error, response } = await activateScorerModel(target.version);
      if (!data) {
        setFailure(describeActivationError(error, response.status));
        return;
      }
      onOpenChange(false);
      toast.success(
        `${data.model.version} is now the active model. ${jobsQueuedText(data.jobs_scheduled)}`,
        "Scoring model switched"
      );
      onActivated(data.model, data.jobs_scheduled);
    } catch {
      setFailure({ title: NETWORK_ERROR_MESSAGE });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Don't let Esc or a backdrop click interrupt a request in flight.
        if (!next && busy) return;
        if (!next) setFailure(null);
        onOpenChange(next);
      }}
    >
      <DialogContent initialFocus={cancelRef} hideClose>
        <DialogHeader>
          <DialogTitle>Switch the active scoring model?</DialogTitle>
          <DialogDescription>
            {current && (
              <>
                From{" "}
                <span className="text-foreground font-mono text-[13px] break-all">
                  {current.version}
                </span>{" "}
                to{" "}
              </>
            )}
            {!current && "To "}
            <span className="text-foreground font-mono text-[13px] break-all">
              {target?.version}
            </span>
            , for
            your whole organization.
          </DialogDescription>
        </DialogHeader>

        <div
          role="note"
          className="border-warning/30 bg-warning-soft text-foreground flex gap-2.5 rounded-[10px] border px-3 py-3 text-sm"
        >
          <AlertTriangle className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-2">
            <p className="font-semibold">Every open job is rescored</p>
            <ul className="text-foreground/90 list-disc space-y-1 pl-4 text-[13px] leading-relaxed">
              <li>
                Open jobs, and any job already waiting for a rescore, are queued straight away.
                Closed and archived jobs are not queued, so nothing rescores them.
              </li>
              <li>
                Until the new scores arrive, candidates show as &ldquo;Being rescored&rdquo; with
                their previous result. Scores from two models are never ranked together. On a
                closed or archived job nothing is queued, so its candidates keep showing &ldquo;Being
                rescored&rdquo; with their old result until that job is scored again.
              </li>
              <li>
                Scores, bands and the order of candidates can change, including for people already
                shortlisted. Review decisions made on earlier scores if they matter.
              </li>
              <li>The switch is recorded in the audit log with your name.</li>
            </ul>
          </div>
        </div>

        {failure && <ActionAlert error={failure} />}
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {failure ? "Close" : "Cancel"}
          </Button>
          <Button type="button" disabled={busy} onClick={confirm}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {busy ? "Switching…" : "Switch and rescore"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
