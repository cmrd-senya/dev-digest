/* hooks/conventions.ts — React Query hooks for the Conventions page
   (docs/features/conventions-extractor/spec.md). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { ConventionCandidate, ConventionList, ConventionPatch } from "@devdigest/shared";

export const conventionKeys = {
  list: (repoId: string) => ["conventions", repoId] as const,
};

export function useConventions(repoId: string) {
  return useQuery({
    queryKey: conventionKeys.list(repoId),
    queryFn: () => api.get<ConventionList>(`/repos/${repoId}/conventions`),
    enabled: !!repoId,
  });
}

/** One extraction run (one model call on the server). Replaces the cached list. */
export function useExtractConventions(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ConventionList>(`/repos/${repoId}/conventions/extract`),
    onSuccess: (data) => qc.setQueryData(conventionKeys.list(repoId), data),
  });
}

/** Accept / reject / edit one candidate, applied optimistically to the list. */
export function useUpdateConvention(repoId: string) {
  const qc = useQueryClient();
  const key = conventionKeys.list(repoId);
  const patchList = (list: ConventionList | undefined, id: string, fn: (c: ConventionCandidate) => ConventionCandidate) =>
    list ? { ...list, candidates: list.candidates.map((c) => (c.id === id ? fn(c) : c)) } : list;

  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ConventionPatch }) =>
      api.patch<ConventionCandidate>(`/conventions/${id}`, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<ConventionList>(key);
      qc.setQueryData<ConventionList | undefined>(key, (list) =>
        patchList(list, id, (c) => ({
          ...c,
          ...(patch.rule !== undefined ? { rule: patch.rule } : {}),
          ...(patch.status !== undefined ? { status: patch.status, accepted: patch.status === "accepted" } : {}),
        })),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSuccess: (row) => qc.setQueryData<ConventionList | undefined>(key, (list) => patchList(list, row.id, () => row)),
  });
}
