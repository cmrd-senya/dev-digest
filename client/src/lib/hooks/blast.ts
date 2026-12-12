/* hooks/blast.ts — Blast Radius of a PR (docs/features/blast-radius/spec.md).
     GET /pulls/:id/blast → BlastRadiusReport (read from the repo-intel index;
     no model call, so it is cheap to refetch after a resync). */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { BlastRadiusReport } from "@devdigest/shared";

export const blastKeys = {
  pull: (prId: string | null | undefined) => ["blast", prId] as const,
};

export function usePrBlast(prId: string | null | undefined) {
  return useQuery({
    queryKey: blastKeys.pull(prId),
    queryFn: () => api.get<BlastRadiusReport>(`/pulls/${prId}/blast`),
    enabled: !!prId,
  });
}
