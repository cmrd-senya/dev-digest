import type { SkillListItem } from "@devdigest/shared";

/** The skill as the agent receives it; mirrors `renderSkill` in reviewer-core. */
export function renderSkillMarkdown(d: Pick<SkillListItem, "name" | "description" | "body">): string {
  return `### ${d.name.trim()}\n${d.description.trim()}\n\n${d.body.trim()}`;
}
