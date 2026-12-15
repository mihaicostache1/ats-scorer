"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { updateHumanOnlyAssessment } from "@/api";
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
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";
import { useSession } from "@/providers/session-provider";

export type HumanReviewApplication = components["schemas"]["ApplicationResponse"];

export function describeHumanReviewError(error: unknown, status?: number): UserActionError {
  if (status === 403) return { title: "Only admins and recruiters can record this" };
  if (status === 404) {
    return {
      title: "This application no longer exists in your workspace",
      description: "Reload the page to see the current applications.",
    };
  }
  return { title: parseApiFailure(error, status).message };
}

/**
 * Records, or withdraws, that a candidate asked for a person to assess them (B-30). Rendered only
 * for roles that may record it; viewers get nothing, and the API answers them 403 anyway. A change
 * asks first, because it tells the next recruiter not to rely on the score, and it is audit-logged.
 */
export function HumanReviewToggle({
  applicationId,
  candidateName,
  requested,
  onChanged,
}: {
  applicationId: string;
  candidateName: string;
  requested: boolean;
  onChanged: (application: HumanReviewApplication) => void;
}) {
  const { can } = useSession();
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<UserActionError | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const labelId = React.useId();

  if (!can("human-review:record")) return null;

  const next = !requested;
  const confirm = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const { data, error, response } = await updateHumanOnlyAssessment(applicationId, {
        human_only_assessment: next,
      });
      if (!data) {
        setFailure(describeHumanReviewError(error, response.status));
        return;
      }
      setConfirming(false);
      toast.success(
        next
          ? `Human review recorded for ${candidateName}.`
          : `Human review request withdrawn for ${candidateName}.`,
        next ? "Human review requested" : "Request withdrawn"
      );
      onChanged(data);
    } catch {
      setFailure({ title: NETWORK_ERROR_MESSAGE });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <Switch
          checked={requested}
          aria-labelledby={labelId}
          onCheckedChange={() => {
            setFailure(null);
            setConfirming(true);
          }}
        />
        <span id={labelId} className="text-foreground text-[13px]">
          Candidate asked for a human review
        </span>
      </div>

      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          // Don't let Esc or a backdrop click interrupt a request in flight.
          if (!open && busy) return;
          if (!open) setFailure(null);
          setConfirming(open);
        }}
      >
        <DialogContent initialFocus={cancelRef} hideClose>
          <DialogHeader>
            <DialogTitle>
              {next ? "Record a human review request?" : "Withdraw the human review request?"}
            </DialogTitle>
            <DialogDescription>
              {next
                ? `${candidateName} asked for a person, not the score, to assess this application. Scoring continues, but whoever reviews it must assess it themselves. This is recorded in the audit log.`
                : `This records that ${candidateName} no longer needs a human-only assessment. It is recorded in the audit log.`}
            </DialogDescription>
          </DialogHeader>
          {failure && <ActionAlert error={failure} />}
          <DialogFooter>
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {failure ? "Close" : "Cancel"}
            </Button>
            <Button type="button" disabled={busy} onClick={confirm}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {busy ? "Saving…" : next ? "Record request" : "Withdraw request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
