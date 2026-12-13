/* hooks/skills.ts — React Query hooks for the Skills page and the Agent
   editor's Skills tab (specs/skills/spec.md). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type {
  AgentSkillLink,
  SkillImportPreview,
  SkillImportRequest,
  SkillInput,
  SkillListItem,
  SkillPatch,
  SkillVersion,
} from "@devdigest/shared";

export const skillKeys = {
  all: ["skills"] as const,
  list: () => [...skillKeys.all, "list"] as const,
  detail: (id: string) => [...skillKeys.all, "detail", id] as const,
  versions: (id: string) => [...skillKeys.all, "versions", id] as const,
  agentLinks: (agentId: string) => ["agent-skills", agentId] as const,
};

/** Counts on agent cards (`skill_count`) and skill cards (`linked_agents`) both
    derive from agent_skills, so any link change refreshes both lists. */
function invalidateLinkCounts(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: skillKeys.all });
  void qc.invalidateQueries({ queryKey: ["agents"] });
  void qc.invalidateQueries({ queryKey: ["agent"] });
  // Linked, enabled skills decide which Project Context docs agents inherit.
  void qc.invalidateQueries({ queryKey: ["context"] });
}

export function useSkills() {
  return useQuery({
    queryKey: skillKeys.list(),
    queryFn: () => api.get<SkillListItem[]>("/skills"),
  });
}

export function useSkill(id: string | null | undefined) {
  return useQuery({
    queryKey: skillKeys.detail(id ?? ""),
    queryFn: () => api.get<SkillListItem>(`/skills/${id}`),
    enabled: !!id,
  });
}

export function useCreateSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SkillInput) => api.post<SkillListItem>("/skills", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: skillKeys.all }),
  });
}

export function useUpdateSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: SkillPatch }) =>
      api.put<SkillListItem>(`/skills/${id}`, patch),
    onSuccess: (data) => onSkillSaved(qc, data),
  });
}

/** After any save: fresh detail, list, version history and agent Skills tab. */
function onSkillSaved(qc: ReturnType<typeof useQueryClient>, data: SkillListItem) {
  qc.setQueryData(skillKeys.detail(data.id), data);
  void qc.invalidateQueries({ queryKey: skillKeys.list() });
  void qc.invalidateQueries({ queryKey: skillKeys.versions(data.id) });
  // The Agent editor's Skills tab shows the enabled state too.
  void qc.invalidateQueries({ queryKey: ["agent-skills"] });
}

/** Body snapshots of a skill, newest first (specs/skill-versions/spec.md). */
export function useSkillVersions(id: string) {
  return useQuery({
    queryKey: skillKeys.versions(id),
    queryFn: () => api.get<SkillVersion[]>(`/skills/${id}/versions`),
  });
}

/** Save an old body as a new version. */
export function useRestoreSkillVersion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      api.post<SkillListItem>(`/skills/${id}/versions/${version}/restore`),
    onSuccess: (data) => onSkillSaved(qc, data),
  });
}

export function useDeleteSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: boolean }>(`/skills/${id}`),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: skillKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: ["agent-skills"] });
      invalidateLinkCounts(qc);
    },
  });
}

/** Parse an uploaded .md / .zip on the server. Persists nothing. */
export function useImportSkillPreview() {
  return useMutation({
    mutationFn: (req: SkillImportRequest) =>
      api.post<SkillImportPreview>("/skills/import/preview", req),
  });
}

export function useAgentSkillLinks(agentId: string) {
  return useQuery({
    queryKey: skillKeys.agentLinks(agentId),
    queryFn: () => api.get<AgentSkillLink[]>(`/agents/${agentId}/skills`),
  });
}

/** Replace an agent's linked skills with `skillIds`, in that order. */
export function useSetAgentSkills(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (skillIds: string[]) =>
      api.post<AgentSkillLink[]>(`/agents/${agentId}/skills`, { skill_ids: skillIds }),
    // Optimistic: the list reorders under the pointer, not after a round trip.
    onMutate: async (skillIds) => {
      const key = skillKeys.agentLinks(agentId);
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<AgentSkillLink[]>(key);
      qc.setQueryData<AgentSkillLink[]>(
        key,
        skillIds.map((skill_id, order) => ({ agent_id: agentId, skill_id, order })),
      );
      return { previous };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.previous) qc.setQueryData(skillKeys.agentLinks(agentId), ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: skillKeys.agentLinks(agentId) });
      invalidateLinkCounts(qc);
    },
  });
}
