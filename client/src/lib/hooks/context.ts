/* hooks/context.ts — React Query hooks for Project Context: the repo's
   Markdown docs and their attachments to agents and skills
   (specs/project-context/spec.md). Saves are not optimistic: the tab disables
   its controls while one is in flight and shows the server's result. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { ContextAttachments, ContextDocList, SpecFile } from "@devdigest/shared";

export const contextKeys = {
  all: ["context"] as const,
  docs: (repoId: string) => ["context", "docs", repoId] as const,
  file: (repoId: string, path: string) => ["context", "file", repoId, path] as const,
  agents: ["context", "agent"] as const,
  agent: (agentId: string, repoId: string) => ["context", "agent", agentId, repoId] as const,
  skill: (skillId: string, repoId: string) => ["context", "skill", skillId, repoId] as const,
};

export function useContextDocs(repoId: string | null | undefined) {
  return useQuery({
    queryKey: contextKeys.docs(repoId ?? ""),
    queryFn: () => api.get<ContextDocList>(`/repos/${repoId}/context`),
    enabled: !!repoId,
  });
}

export function useContextFile(repoId: string, path: string | null) {
  return useQuery({
    queryKey: contextKeys.file(repoId, path ?? ""),
    queryFn: () =>
      api.get<SpecFile>(`/repos/${repoId}/context/file?path=${encodeURIComponent(path ?? "")}`),
    enabled: !!repoId && !!path,
    retry: false,
  });
}

export function useAgentContext(agentId: string, repoId: string | null) {
  return useQuery({
    queryKey: contextKeys.agent(agentId, repoId ?? ""),
    queryFn: () => api.get<ContextAttachments>(`/agents/${agentId}/context?repo_id=${repoId}`),
    enabled: !!repoId,
  });
}

export function useSkillContext(skillId: string, repoId: string | null) {
  return useQuery({
    queryKey: contextKeys.skill(skillId, repoId ?? ""),
    queryFn: () => api.get<ContextAttachments>(`/skills/${skillId}/context?repo_id=${repoId}`),
    enabled: !!repoId,
  });
}

/** Replace an agent's attached docs for one repo with `paths`, in that order. */
export function useSetAgentContext(agentId: string, repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (paths: string[]) =>
      api.put<ContextAttachments>(`/agents/${agentId}/context?repo_id=${repoId}`, { paths }),
    onSuccess: (data) => {
      qc.setQueryData(contextKeys.agent(agentId, repoId), data);
      void qc.invalidateQueries({ queryKey: contextKeys.docs(repoId) });
    },
  });
}

/** Replace a skill's attached docs for one repo. Agents inherit them, so their
    attachment queries refresh too. */
export function useSetSkillContext(skillId: string, repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (paths: string[]) =>
      api.put<ContextAttachments>(`/skills/${skillId}/context?repo_id=${repoId}`, { paths }),
    onSuccess: (data) => {
      qc.setQueryData(contextKeys.skill(skillId, repoId), data);
      void qc.invalidateQueries({ queryKey: contextKeys.docs(repoId) });
      void qc.invalidateQueries({ queryKey: contextKeys.agents });
    },
  });
}
