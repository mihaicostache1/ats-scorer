"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, Info, Loader2 } from "lucide-react";

import { createCandidate } from "@/api";
import { FormError } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { NETWORK_ERROR_MESSAGE, parseApiFailure } from "@/lib/api-error";
import { PossibleDuplicates } from "./possible-duplicates";
import type { CandidateResponse } from "./use-candidates";
import { useDuplicateHint } from "./use-duplicate-hint";

const today = () => new Date().toISOString().slice(0, 10);

/** Limits mirror the API's CreateCandidateRequest. */
const schema = z.object({
  full_name: z.string().trim().min(1, "Enter their name").max(255, "At most 255 characters"),
  email: z
    .string()
    .trim()
    .min(1, "Enter an email address")
    .max(255, "At most 255 characters")
    .email("Enter a valid email address"),
  phone: z.string().trim().max(50, "At most 50 characters"),
  location: z.string().trim().max(255, "At most 255 characters"),
  consent_date: z
    .string()
    .refine((v) => v === "" || v <= today(), "The date can't be in the future"),
});
type Values = z.infer<typeof schema>;
const FIELD_NAMES = Object.keys(schema.shape);

const EMPTY: Values = { full_name: "", email: "", phone: "", location: "", consent_date: "" };

/** Shown before saving. Informational: it never stops the form from being submitted. */
function ExistingHint({ control }: { control: Control<Values> }) {
  const [name, email] = useWatch({ control, name: ["full_name", "email"] });
  const hints = useDuplicateHint(name ?? "", email ?? "");
  return (
    <div role="status" aria-live="polite">
      {hints.length > 0 && (
        <div className="surface before:bg-warning relative overflow-hidden rounded-lg py-3 pr-3 pl-4 text-[13px] before:absolute before:inset-y-0 before:left-0 before:w-[3px]">
          <p className="text-foreground flex items-center gap-2 font-semibold">
            <Info className="text-warning size-4 shrink-0" aria-hidden="true" />
            Possibly already in your list
          </p>
          <ul className="mt-1.5 space-y-1">
            {hints.map(({ candidate, reason }) => (
              <li key={candidate.id} className="break-words">
                {/* A new tab, so what has been typed here isn't lost. */}
                <Link
                  href={`/candidates/${candidate.id}`}
                  target="_blank"
                  className="text-foreground focus-visible:ring-ring rounded-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
                >
                  {candidate.full_name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </Link>
                <span className="text-muted-foreground ml-2 text-xs">{reason}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-1.5 text-xs">
            You can still save. Nothing is merged automatically.
          </p>
        </div>
      )}
    </div>
  );
}

function Created({ candidate, onDone }: { candidate: CandidateResponse; onDone: () => void }) {
  const router = useRouter();
  const matches = candidate.possible_duplicates ?? [];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CheckCircle2 className="text-success size-5 shrink-0" aria-hidden="true" />
          Candidate added
        </DialogTitle>
        <DialogDescription>
          {candidate.full_name} is now in your list.
          {matches.length === 0 ? " No possible duplicates were found." : ""}
        </DialogDescription>
      </DialogHeader>
      <div role="status">
        <PossibleDuplicates matches={matches} candidateId={candidate.id} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Done
        </Button>
        <Button type="button" onClick={() => router.push(`/candidates/${candidate.id}`)}>
          Open new candidate
        </Button>
      </DialogFooter>
    </>
  );
}

function TextField({
  control,
  name,
  label,
  hint,
  ...input
}: {
  control: Control<Values>;
  name: keyof Values;
  label: string;
  hint?: string;
} & Pick<React.ComponentProps<typeof Input>, "type" | "max">) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input autoComplete="off" error={!!fieldState.error} {...input} {...field} />
          </FormControl>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function AddBody({ onCreated, onClose }: { onCreated: () => void; onClose: () => void }) {
  const [created, setCreated] = React.useState<CandidateResponse | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { isSubmitting } = form.formState;
  const { control } = form;

  const onSubmit = async (values: Values) => {
    setFormError(null);
    try {
      const { data, error, response } = await createCandidate({
        full_name: values.full_name,
        email: values.email,
        phone: values.phone || null,
        location: values.location || null,
        consent_given_at: values.consent_date ? `${values.consent_date}T00:00:00Z` : null,
      });
      if (data) {
        setCreated(data);
        onCreated();
        return;
      }
      const failure = parseApiFailure(error, response.status);
      let placed = false;
      for (const [field, message] of Object.entries(failure.fields)) {
        if (FIELD_NAMES.includes(field)) {
          form.setError(field as keyof Values, { message });
          placed = true;
        }
      }
      if (!placed) setFormError(failure.message);
    } catch {
      setFormError(NETWORK_ERROR_MESSAGE);
    }
  };

  if (created) return <Created candidate={created} onDone={onClose} />;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a candidate</DialogTitle>
        <DialogDescription>
          Name and email are required. Upload their CV from the profile afterwards.
        </DialogDescription>
      </DialogHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <TextField control={control} name="full_name" label="Full name" />
          <TextField control={control} name="email" label="Email" type="email" />
          <ExistingHint control={control} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={control} name="phone" label="Phone (optional)" type="tel" />
            <TextField control={control} name="location" label="Location (optional)" />
          </div>
          <TextField
            control={control}
            name="consent_date"
            label="Consent given on (optional)"
            type="date"
            max={today()}
            hint="Leave empty if consent hasn't been recorded."
          />
          <FormError message={formError} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              {isSubmitting ? "Adding…" : "Add candidate"}
            </Button>
          </DialogFooter>
        </form>
      </Form>
    </>
  );
}

/**
 * F-21 / US-02: add a candidate, with duplicate warnings before saving (a hint from the candidate
 * search) and after (B-16's matches). The warnings never block or merge anything.
 */
export function AddCandidateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Mounted only while open, so the form starts empty every time. */}
        {open && <AddBody onCreated={onCreated} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
