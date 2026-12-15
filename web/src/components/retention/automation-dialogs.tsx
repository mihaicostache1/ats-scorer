"use client";

import * as React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

import { updateRetentionPolicy } from "@/api";
import { ActionAlert } from "@/components/users/action-alert";
import type { UserActionError } from "@/components/users/user-errors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { formatDateTime } from "@/lib/format";
import { nextScheduledRun, RUN_TIME_LABEL, type RetentionPolicy } from "./retention";

/** How many candidates the next run would erase, as far as the page knows. */
export type OverdueCount = number | "loading" | "unknown";

export function describeRetentionError(error: unknown, status?: number): UserActionError {
  if (status === 403) return { title: "Only admins can change data retention" };
  return { title: parseApiFailure(error, status).message };
}

type SaveResult = { policy: RetentionPolicy } | { failure: UserActionError };

async function saveAutoPurge(enabled: boolean): Promise<SaveResult> {
  try {
    const { data, error, response } = await updateRetentionPolicy({ auto_purge_enabled: enabled });
    if (!data) return { failure: describeRetentionError(error, response.status) };
    return { policy: data };
  } catch {
    return { failure: { title: NETWORK_ERROR_MESSAGE } };
  }
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the policy the API saved. */
  onSaved: (policy: RetentionPolicy) => void;
}

function overdueSentence(count: OverdueCount, nextRun: string): string {
  if (count === "loading") return "Counting the candidates who are overdue now…";
  if (count === "unknown") {
    return "The number of overdue candidates could not be loaded. Check the list on this page before you continue.";
  }
  if (count === 0) {
    return `No candidates are overdue now, so the next run (${nextRun}) would erase nobody unless more reach their deadline first.`;
  }
  return `${count} ${count === 1 ? "candidate is" : "candidates are"} overdue now and would be erased at the next run (${nextRun}).`;
}

/**
 * The only way to turn automatic deletion on. Flipping the switch just opens this dialog; the
 * request is sent from the confirm button, and that button stays disabled until the admin ticks
 * the acknowledgement. Focus starts on Cancel, Esc closes without changes, and nothing can dismiss
 * it while the request is in flight. A refusal is shown inside, and the dialog stays open.
 */
export function EnableAutomationDialog({
  open,
  onOpenChange,
  onSaved,
  overdue,
  now,
}: DialogProps & { overdue: OverdueCount; now: Date }) {
  const [understood, setUnderstood] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<UserActionError | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const checkId = React.useId();

  const close = (next: boolean) => {
    // Don't let Esc or a backdrop click interrupt a request in flight.
    if (!next && busy) return;
    if (!next) {
      setUnderstood(false);
      setFailure(null);
    }
    onOpenChange(next);
  };

  const confirm = async () => {
    if (!understood) return;
    setBusy(true);
    setFailure(null);
    const result = await saveAutoPurge(true);
    setBusy(false);
    if ("failure" in result) {
      setFailure(result.failure);
      return;
    }
    setUnderstood(false);
    onOpenChange(false);
    toast.success(
      `Candidates past their retention deadline will be erased every day at ${RUN_TIME_LABEL}.`,
      "Automatic deletion is on"
    );
    onSaved(result.policy);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent initialFocus={cancelRef} hideClose>
        <DialogHeader>
          <DialogTitle>Turn on automatic deletion?</DialogTitle>
          <DialogDescription>
            Until now, the daily retention run only reports who is overdue. Once this is on, it
            deletes them.
          </DialogDescription>
        </DialogHeader>

        <div
          role="alert"
          className="border-destructive/30 bg-destructive-soft text-foreground flex gap-2.5 rounded-[10px] border px-3 py-3 text-sm"
        >
          <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-2">
            <p className="font-semibold">This permanently erases candidate data</p>
            <ul className="text-foreground/90 list-disc space-y-1 pl-4 text-[13px] leading-relaxed">
              <li>
                Every day at {RUN_TIME_LABEL}, each candidate past their retention deadline is
                erased: their CVs, parsed data, applications and scores.
              </li>
              <li>
                <strong>It cannot be undone.</strong> No one can restore an erased candidate. Only a
                deletion receipt is kept.
              </li>
              <li>The change is recorded in the audit log with your name.</li>
            </ul>
          </div>
        </div>

        <p className="text-foreground text-sm leading-relaxed" aria-live="polite">
          {overdueSentence(overdue, formatDateTime(nextScheduledRun(now).toISOString()))}
        </p>

        <label htmlFor={checkId} className="flex cursor-pointer items-start gap-2.5 text-sm">
          <Checkbox
            id={checkId}
            checked={understood}
            disabled={busy}
            onCheckedChange={(checked) => setUnderstood(checked === true)}
            className="mt-0.5"
          />
          <span className="text-foreground leading-snug">
            I understand this permanently deletes candidate data and cannot be undone.
          </span>
        </label>

        {failure && <ActionAlert error={failure} />}
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => close(false)}
          >
            {failure ? "Close" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !understood}
            onClick={confirm}
          >
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {busy ? "Turning on…" : "Turn on automatic deletion"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Going back to reports only is safe, but it is audit-logged, so it is deliberate too. */
export function DisableAutomationDialog({ open, onOpenChange, onSaved }: DialogProps) {
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<UserActionError | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  const close = (next: boolean) => {
    if (!next && busy) return;
    if (!next) setFailure(null);
    onOpenChange(next);
  };

  const confirm = async () => {
    setBusy(true);
    setFailure(null);
    const result = await saveAutoPurge(false);
    setBusy(false);
    if ("failure" in result) {
      setFailure(result.failure);
      return;
    }
    onOpenChange(false);
    toast.success("Scheduled runs only report who is overdue. Nothing is deleted.", "Dry run only");
    onSaved(result.policy);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent initialFocus={cancelRef} hideClose>
        <DialogHeader>
          <DialogTitle>Turn off automatic deletion?</DialogTitle>
          <DialogDescription>
            The daily run goes back to a dry run: it lists who is overdue and deletes nobody.
            Candidates already erased stay erased. The change is recorded in the audit log.
          </DialogDescription>
        </DialogHeader>
        {failure && <ActionAlert error={failure} />}
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => close(false)}
          >
            {failure ? "Close" : "Cancel"}
          </Button>
          <Button type="button" disabled={busy} onClick={confirm}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {busy ? "Turning off…" : "Turn off automatic deletion"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
