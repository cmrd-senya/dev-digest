import { describe, it, expect } from "vitest";
import { SKILL_LIMITS as CONTRACT_LIMITS, SkillType } from "@devdigest/shared";
import { isSkillType, SKILL_LIMITS, SKILL_TYPES } from "./skills";

// Vitest resolves the shared contract at runtime (webpack in the app does not),
// so this is where the local mirror is checked against it.
describe("lib/skills mirrors the contract", () => {
  it("has the same limits and types", () => {
    expect(SKILL_LIMITS).toEqual(CONTRACT_LIMITS);
    expect([...SKILL_TYPES]).toEqual(SkillType.options);
  });

  it("isSkillType narrows only contract values", () => {
    expect(isSkillType("rubric")).toBe(true);
    expect(isSkillType("magic")).toBe(false);
  });
});
