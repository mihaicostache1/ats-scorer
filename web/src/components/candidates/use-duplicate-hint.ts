"use client";

import * as React from "react";
import { listCandidates } from "@/api";
import type { CandidateResponse } from "./use-candidates";

export const HINT_DEBOUNCE_MS = 500;

export interface DuplicateHint {
  candidate: CandidateResponse;
  reason: "Same email" | "Same name";
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function search(term: string): Promise<CandidateResponse[]> {
  const { data } = await listCandidates({ search: term, per_page: 20 });
  return data?.items ?? [];
}

/**
 * F-21: while a new candidate is being typed in, looks for an existing record with exactly the same
 * email or name. Only a hint (B-16 judges duplicates properly once saved, including phone numbers
 * and similar names), so failures are silent and nothing is ever blocked.
 */
export function useDuplicateHint(fullName: string, email: string): DuplicateHint[] {
  const name = normalize(fullName);
  const address = normalize(email);
  const nameTerm = name.length >= 3 ? name : "";
  const emailTerm = looksLikeEmail(address) ? address : "";
  const key = `${nameTerm}|${emailTerm}`;
  const [result, setResult] = React.useState<{ key: string; hints: DuplicateHint[] }>();

  React.useEffect(() => {
    if (!nameTerm && !emailTerm) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [byEmail, byName] = await Promise.all([
          emailTerm ? search(emailTerm) : [],
          nameTerm ? search(nameTerm) : [],
        ]);
        const found = new Map<string, DuplicateHint>();
        for (const candidate of byEmail) {
          if (normalize(candidate.email) === emailTerm) {
            found.set(candidate.id, { candidate, reason: "Same email" });
          }
        }
        for (const candidate of byName) {
          if (!found.has(candidate.id) && normalize(candidate.full_name) === nameTerm) {
            found.set(candidate.id, { candidate, reason: "Same name" });
          }
        }
        if (!cancelled) setResult({ key: `${nameTerm}|${emailTerm}`, hints: [...found.values()] });
      } catch {
        // A hint that can't be fetched is simply not shown.
      }
    }, HINT_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [nameTerm, emailTerm]);

  // A hint for what was typed before is not shown against what is typed now.
  return result?.key === key ? result.hints : [];
}
