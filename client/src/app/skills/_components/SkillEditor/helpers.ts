import type { SkillListItem, SkillPatch, SkillType } from "@devdigest/shared";
import { SKILL_LIMITS } from "@/lib/skills";

/** The editable fields of a skill (`enabled` is saved on toggle, not here). */
export interface SkillDraft {
  name: string;
  description: string;
  type: SkillType;
  body: string;
}

export const EMPTY_DRAFT: SkillDraft = { name: "", description: "", type: "custom", body: "" };

export function draftFrom(skill: Pick<SkillListItem, "name" | "description" | "type" | "body">): SkillDraft {
  return { name: skill.name, description: skill.description, type: skill.type, body: skill.body };
}

/** Only the fields that differ from `initial`, so a concurrent change elsewhere
    (e.g. the list toggle) is never reverted by Save. */
export function changedFields(initial: SkillDraft, draft: SkillDraft): SkillPatch {
  const patch: SkillPatch = {};
  if (draft.name !== initial.name) patch.name = draft.name;
  if (draft.description !== initial.description) patch.description = draft.description;
  if (draft.type !== initial.type) patch.type = draft.type;
  if (draft.body !== initial.body) patch.body = draft.body;
  return patch;
}

/** Same rules as the API's SkillInput (spec R1.2). */
export function isValidDraft(d: SkillDraft): boolean {
  const name = d.name.trim();
  const description = d.description.trim();
  return (
    name.length > 0 &&
    name.length <= SKILL_LIMITS.name &&
    description.length > 0 &&
    description.length <= SKILL_LIMITS.description &&
    d.body.trim().length > 0 &&
    d.body.length <= SKILL_LIMITS.body
  );
}

/** Rough token estimate for the editor header (~4 chars per token). The run
    trace shows the exact tokenizer count. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
