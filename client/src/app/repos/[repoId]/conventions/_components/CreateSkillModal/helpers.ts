/** Pure helpers for CreateSkillModal. */
import type { ConventionCandidate } from "@devdigest/shared";
import { evidenceLabel } from "../ConventionCard/helpers";

export const DEFAULT_SKILL_NAME = "repo-conventions";

/** Lowercase letters, digits and single dashes (the hint under the Name field). */
export const SKILL_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Text the body is built from; translated strings come in from the component. */
export interface BodyText {
  intro: string;
  detectedIn: string;
  generalCategory: string;
}

/**
 * Markdown body of a convention skill: one `##` section per category (in first-seen
 * order), each rule followed by the evidence it was detected in. Only ACCEPTED
 * candidates whose id is in `selected` are included (spec R6.1).
 */
export function buildSkillBody(
  name: string,
  conventions: ConventionCandidate[],
  selected: ReadonlySet<string>,
  text: BodyText,
): string {
  const picked = conventions.filter((c) => c.status === "accepted" && selected.has(c.id));
  const groups = new Map<string, ConventionCandidate[]>();
  for (const c of picked) {
    const key = c.category.trim() || text.generalCategory;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const sections = [...groups].map(([category, items]) =>
    [`## ${category}`, ...items.map((c) => `- ${c.rule.trim()}\n  ${text.detectedIn} \`${evidenceLabel(c)}\`.`)].join(
      "\n",
    ),
  );
  return [`# ${name.trim() || DEFAULT_SKILL_NAME}`, text.intro, ...sections].join("\n\n") + "\n";
}
