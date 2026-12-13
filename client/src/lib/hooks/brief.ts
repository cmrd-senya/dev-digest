/* hooks/brief.ts — PR Brief (specs/pr-brief/spec.md, SPEC-04).
     GET  /pulls/:id/brief → PrBriefResponse (cached brief or `brief: null`)
     POST /pulls/:id/brief → generate synchronously (one model call)
   The cache is updated in the hook's onSuccess, so a brief generated while
   the user left the tab still lands in the cache (client LEARNINGS 2026-12-06).
   The generate error renders inline in the PR Brief section, so it opts out of
   the global mutation toast (`meta.inlineError`). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PrBriefResponse } from "@devdigest/shared";

export const briefKeys = {
  pull: (prId: string | null | undefined) => ["brief", prId] as const,
};

export function usePrBrief(prId: string | null | undefined) {
  return useQuery({
    queryKey: briefKeys.pull(prId),
    queryFn: () => api.get<PrBriefResponse>(`/pulls/${prId}/brief`),
    enabled: !!prId,
  });
}

export function useGenerateBrief(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrBriefResponse>(`/pulls/${prId}/brief`),
    meta: { inlineError: true },
    onSuccess: (data) => {
      qc.setQueryData(briefKeys.pull(prId), data);
      qc.invalidateQueries({ queryKey: briefKeys.pull(prId) });
    },
  });
}
