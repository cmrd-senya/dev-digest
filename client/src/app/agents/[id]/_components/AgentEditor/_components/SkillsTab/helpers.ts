import type { AgentSkillLink, SkillListItem } from "@devdigest/shared";

export interface SkillRow {
  skill: SkillListItem;
  linked: boolean;
}

/** Linked skill ids in prompt order. */
export function linkedIds(links: AgentSkillLink[]): string[] {
  return [...links].sort((a, b) => a.order - b.order).map((l) => l.skill_id);
}

/**
 * Rows for the tab: linked skills first, in link order (= prompt order), then
 * the rest by name. `filter` matches name, description or type.
 */
export function buildRows(skills: SkillListItem[], ids: string[], filter: string): SkillRow[] {
  const byId = new Map(skills.map((sk) => [sk.id, sk]));
  const linked = ids.flatMap((id) => {
    const skill = byId.get(id);
    return skill ? [{ skill, linked: true }] : [];
  });
  const linkedSet = new Set(ids);
  const rest = skills
    .filter((sk) => !linkedSet.has(sk.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((skill) => ({ skill, linked: false }));
  const q = filter.trim().toLowerCase();
  const rows = [...linked, ...rest];
  if (!q) return rows;
  return rows.filter(({ skill }) => `${skill.name} ${skill.description} ${skill.type}`.toLowerCase().includes(q));
}

/** Check = append to the end of the prompt order; uncheck = remove. */
export function toggleLink(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Move `id` to the position currently held by `targetId`. */
export function moveTo(ids: string[], id: string, targetId: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Move `id` one step up (-1) or down (+1); no-op at the ends. */
export function moveBy(ids: string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const target = ids[from + delta];
  return from < 0 || target === undefined ? ids : moveTo(ids, id, target);
}
