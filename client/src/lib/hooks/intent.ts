/* hooks/intent.ts — Intent Layer (specs/intent-layer/spec.md, SPEC-06).
     GET  /pulls/:id/intent → PrIntentResponse (stored intent or `intent: null`)
     POST /pulls/:id/intent → derive synchronously (one cheap model call)
   The cache is updated in the hook's onSuccess, so an intent derived while the
   user left the tab still lands in the cache (client LEARNINGS 2026-12-06).
   A new intent also changes what PR Brief reads, so the brief is invalidated.
   The derive error renders inline in the Intent card (`meta.inlineError`). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PrIntentResponse } from "@devdigest/shared";
import { briefKeys } from "./brief";

export const intentKeys = {
  pull: (prId: string | null | undefined) => ["intent", prId] as const,
};

export function usePrIntent(prId: string | null | undefined) {
  return useQuery({
    queryKey: intentKeys.pull(prId),
    queryFn: () => api.get<PrIntentResponse>(`/pulls/${prId}/intent`),
    enabled: !!prId,
  });
}

export function useDeriveIntent(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrIntentResponse>(`/pulls/${prId}/intent`),
    meta: { inlineError: true },
    onSuccess: (data) => {
      qc.setQueryData(intentKeys.pull(prId), data);
      qc.invalidateQueries({ queryKey: intentKeys.pull(prId) });
      qc.invalidateQueries({ queryKey: briefKeys.pull(prId) });
    },
  });
}
