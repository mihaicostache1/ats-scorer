"use client";

import * as React from "react";
import Link from "next/link";

import { getCandidate } from "@/api";
import { ErrorState } from "@/components/common/error-state";
import { buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { readParsedSummary } from "./parsed-cv";
import type { PossibleDuplicate } from "./possible-duplicates";
import type { CandidateResponse } from "./use-candidates";
import { unwrap, useResource } from "./use-resource";

const text = (value: string) => value.trim().toLowerCase();
const digits = (value: string) => value.replace(/\D/g, "");

const FIELDS: {
  label: string;
  read: (c: CandidateResponse) => string | null;
  /** How two values are judged the same; omitted for fields where that means nothing. */
  normalize?: (value: string) => string;
}[] = [
  { label: "Name", read: (c) => c.full_name, normalize: text },
  { label: "Email", read: (c) => c.email, normalize: text },
  { label: "Phone", read: (c) => c.phone, normalize: digits },
  { label: "Location", read: (c) => c.location, normalize: text },
  { label: "Headline", read: (c) => readParsedSummary(c.parsed_data)?.headline ?? null },
  { label: "Added", read: (c) => formatDate(c.created_at) },
];

function Comparison({ candidateId, otherId }: { candidateId: string; otherId: string }) {
  const load = React.useCallback(
    async () =>
      Promise.all([getCandidate(candidateId).then(unwrap), getCandidate(otherId).then(unwrap)]),
    [candidateId, otherId]
  );
  const { state, refetch } = useResource(load);

  if (state.phase === "loading") {
    return (
      <div className="space-y-2" role="status" aria-label="Loading both records">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (state.phase === "error") {
    return (
      <ErrorState
        title="Couldn't load both records"
        description="One of them may have been removed."
        error={state.error}
        onRetry={refetch}
        className="min-h-0 p-4"
      />
    );
  }
  const [current, existing] = state.data;
  const cell = "px-2 py-2 align-top break-words";
  return (
    <>
      <table className="w-full table-fixed text-[13px]">
        <caption className="sr-only">The two candidate records, field by field</caption>
        <colgroup>
          <col className="w-[30%] sm:w-[22%]" />
          <col />
          <col />
        </colgroup>
        <thead className="border-border border-b">
          <tr>
            <td />
            <th scope="col" className={cn(cell, "text-left text-xs font-semibold")}>
              This candidate
            </th>
            <th scope="col" className={cn(cell, "text-left text-xs font-semibold")}>
              Existing candidate
            </th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {FIELDS.map(({ label, read, normalize }) => {
            const [a, b] = [read(current), read(existing)];
            const verdict =
              normalize && a && b ? (normalize(a) === normalize(b) ? "Same" : "Different") : null;
            return (
              <tr key={label}>
                <th
                  scope="row"
                  className={cn(
                    cell,
                    "text-muted-foreground px-1 text-left text-xs break-normal sm:px-2"
                  )}
                >
                  {label}
                  {verdict && (
                    <span
                      className={cn(
                        "mt-0.5 block text-[11px]",
                        verdict === "Same" ? "text-foreground font-semibold" : "font-normal"
                      )}
                    >
                      {verdict}
                    </span>
                  )}
                </th>
                <td className={cn(cell, "text-foreground")}>{a || "—"}</td>
                <td className={cn(cell, "text-foreground")}>{b || "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <DialogFooter>
        <Link href={`/candidates/${current.id}`} className={buttonVariants({ variant: "outline" })}>
          Open this candidate
        </Link>
        <Link href={`/candidates/${existing.id}`} className={buttonVariants()}>
          Open existing candidate
        </Link>
      </DialogFooter>
    </>
  );
}

/** F-21: two records side by side, read-only, so a person can judge whether they are the same. */
export function DuplicateCompareDialog({
  candidateId,
  match,
  onClose,
}: {
  candidateId: string;
  /** The record to compare against; the dialog is open while set. */
  match: PossibleDuplicate | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={match !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Compare records</DialogTitle>
          <DialogDescription>
            For you to judge. Nothing is merged or changed from here.
          </DialogDescription>
        </DialogHeader>
        {match && <Comparison candidateId={candidateId} otherId={match.candidate_id} />}
      </DialogContent>
    </Dialog>
  );
}
