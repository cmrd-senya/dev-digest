/* skills.ts — runtime skill constants for the web app.
   The client bundles no runtime code from `@devdigest/shared` (its files use
   `.js` import specifiers webpack does not resolve here), only types. These
   mirror the contract; `satisfies` makes typecheck fail if they drift. */
import type { SkillType } from "@devdigest/shared";

/** Skill types in display order (contract enum `SkillType`). */
export const SKILL_TYPES = ["rubric", "convention", "security", "custom"] as const satisfies readonly SkillType[];

/** Field limits; the API enforces the same values (`SKILL_LIMITS` in the contract). */
export const SKILL_LIMITS = { name: 80, description: 500, body: 20_000 } as const;
/** Longest version change note; the API enforces `SKILL_VERSION_NOTE_MAX` in the contract. */
export const SKILL_VERSION_NOTE_MAX = 200;

export function isSkillType(value: string): value is SkillType {
  return (SKILL_TYPES as readonly string[]).includes(value);
}
