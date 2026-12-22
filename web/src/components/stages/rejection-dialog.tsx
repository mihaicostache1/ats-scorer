"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";

import { listRejectionReasons } from "@/api";
import { unwrap, useResource } from "@/components/candidates/use-resource";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export const NOTE_MAX_LENGTH = 2000;

export interface RejectionInput {
  reason: string;
  note: string;
}

const loadReasons = async () => unwrap(await listRejectionReasons());

function RejectionForm({
  candidateName,
  onConfirm,
  onCancel,
}: {
  candidateName: string;
  onConfirm: (input: RejectionInput) => void;
  onCancel: () => void;
}) {
  const { state, refetch } = useResource(loadReasons);
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [showError, setShowError] = React.useState(false);
  const firstReason = React.useRef<HTMLInputElement>(null);
  const id = React.useId();
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const countId = `${id}-count`;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!reason) {
      setShowError(true);
      firstReason.current?.focus();
      return;
    }
    onConfirm({ reason, note: note.trim() });
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <fieldset
        // `aria-required` and `aria-invalid` aren't allowed on a bare fieldset; a radio group is.
        role="radiogroup"
        aria-describedby={showError && !reason ? errorId : undefined}
        aria-invalid={showError && !reason ? true : undefined}
        aria-required="true"
        className="grid gap-2"
      >
        <legend className="text-foreground mb-2 text-sm font-medium">
          Reason <span className="text-muted-foreground font-normal">(required)</span>
        </legend>
        {state.phase === "loading" && (
          <div className="grid gap-2" role="status" aria-label="Loading reasons">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        )}
        {state.phase === "error" && (
          <div
            role="alert"
            className="border-destructive/25 bg-destructive-soft/50 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
          >
            <span>Couldn&apos;t load the rejection reasons. {state.error}</span>
            <Button type="button" variant="outline" size="sm" onClick={refetch}>
              Try again
            </Button>
          </div>
        )}
        {state.phase === "success" &&
          state.data.map((option, index) => (
            <label
              key={option.code}
              className={cn(
                "control border-control has-[:checked]:border-electric has-[:checked]:bg-electric-soft has-[:focus-visible]:ring-electric/20 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors has-[:focus-visible]:ring-[3px]",
                showError && !reason && "border-destructive"
              )}
            >
              <input
                ref={index === 0 ? firstReason : undefined}
                type="radio"
                name={`${id}-reason`}
                value={option.code}
                checked={reason === option.code}
                onChange={() => setReason(option.code)}
                className="accent-electric size-4 shrink-0 focus-visible:outline-none"
              />
              {option.label}
            </label>
          ))}
        {showError && !reason && (
          <p id={errorId} role="alert" className="text-destructive text-[13px]">
            Choose a reason to reject this candidate.
          </p>
        )}
      </fieldset>

      <div className="grid gap-2">
        <label htmlFor={noteId} className="text-foreground text-sm font-medium">
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </label>
        <Textarea
          id={noteId}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby={countId}
          placeholder="Anything the team should know about this decision."
        />
        <p id={countId} className="text-muted-foreground text-right text-xs tabular-nums">
          {note.length} / {NOTE_MAX_LENGTH}
        </p>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={state.phase !== "success"}>
          Reject {candidateName}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * F-16: confirm a rejection. A reason from the fixed catalog is required (US-10, B-20) and a note is
 * optional. Glass dialog with a focus trap; Escape or Cancel closes it without changing anything.
 */
export function RejectionDialog({
  open,
  onOpenChange,
  candidateName,
  jobTitle,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateName: string;
  jobTitle?: string | null;
  onConfirm: (input: RejectionInput) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="text-destructive size-5 shrink-0" aria-hidden="true" />
            Reject {candidateName}
          </DialogTitle>
          <DialogDescription>
            {jobTitle ? `For ${jobTitle}. ` : ""}Rejected is a final stage: it can&apos;t be changed
            afterwards. The reason is saved with the decision.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts empty every time. */}
        {open && (
          <RejectionForm
            candidateName={candidateName}
            onCancel={() => onOpenChange(false)}
            onConfirm={(input) => {
              onOpenChange(false);
              onConfirm(input);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
