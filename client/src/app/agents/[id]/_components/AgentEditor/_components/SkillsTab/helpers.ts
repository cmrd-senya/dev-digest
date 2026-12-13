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
