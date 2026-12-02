"use client";

import * as React from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";

import { listSimilarCandidates } from "@/api";
import { Can } from "@/components/auth/can";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getInitials } from "@/lib/format";
import { staggerStyle } from "@/lib/motion";
import { ProfileSection, SectionBody } from "./profile-section";
import { unwrap, useResource } from "./use-resource";

export const SIMILAR_LIMIT = 5;

function SimilarList({ candidateId }: { candidateId: string }) {
  const load = React.useCallback(
    async () => unwrap(await listSimilarCandidates(candidateId, SIMILAR_LIMIT)),
    [candidateId]
  );
  const { state, refetch } = useResource(load);

  return (
    <ProfileSection
      id="similar"
      title="Similar candidates"
      description="Based on how alike their CVs read, within your organization. Not a match score for any job."
    >
      <SectionBody state={state} label="similar candidates" onRetry={refetch}>
        {(results) => (
          <>
            {results.length === 0 ? (
              <p role="status" className="text-muted-foreground text-sm">
                No similar candidates to show yet. This needs a processed CV for this candidate and
                for others.
              </p>
            ) : (
              <ul className="divide-border divide-y">
                {results.map((similar, index) => (
                  <li
                    key={similar.candidate_id}
                    style={staggerStyle(index)}
                    className="animate-row-in flex gap-3 py-3.5 first:pt-0"
                  >
                    <span
                      aria-hidden="true"
                      className="bg-secondary text-foreground flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold"
                    >
                      {getInitials(similar.full_name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <Link
                          href={`/candidates/${similar.candidate_id}`}
                          className="text-foreground focus-visible:ring-ring rounded-sm text-sm font-medium break-words hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
                        >
                          {similar.full_name}
                        </Link>
                        {/* A plain number: cosine similarity is neither a percentage nor odds. */}
                        <span className="text-muted-foreground text-xs">
                          Similarity{" "}
                          <span className="text-foreground font-mono tabular-nums">
                            {similar.similarity.toFixed(2)}
                          </span>
                        </span>
                      </div>
                      {similar.shared_skills.length === 0 ? (
                        <p className="text-muted-foreground mt-1.5 text-xs">
                          No shared recognised skills.
                        </p>
                      ) : (
                        <ul
                          aria-label={`Skills shared with ${similar.full_name}`}
                          className="mt-1.5 flex flex-wrap gap-1.5"
                        >
                          {similar.shared_skills.map((skill) => (
                            <li key={skill}>
                              <Badge variant="outline" className="font-normal">
                                {skill}
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {/* Embeddings are computed in the background, so a fresh CV appears a little later. */}
            <Button type="button" variant="ghost" size="sm" onClick={refetch} className="mt-3">
              <RotateCcw aria-hidden="true" />
              Refresh
            </Button>
          </>
        )}
      </SectionBody>
    </ProfileSection>
  );
}

/** F-21 / US-15: candidates whose CVs are close to this one (B-24), for admins and recruiters. */
export function SimilarCandidates({ candidateId }: { candidateId: string }) {
  return (
    <Can action="candidate:read">
      <SimilarList candidateId={candidateId} />
    </Can>
  );
}
