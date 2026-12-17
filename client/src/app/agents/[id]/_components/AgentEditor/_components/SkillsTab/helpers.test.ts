import { describe, it, expect } from "vitest";
import type { SkillListItem } from "@devdigest/shared";
import { moveBy, moveTo, toggleLink } from "@/lib/reorder";
import { buildRows, linkedIds } from "./helpers";

const skill = (id: string, name: string, type: SkillListItem["type"] = "rubric"): SkillListItem => ({
  id,
  name,
  description: `about ${name}`,
  type,
  source: "manual",
  body: "b",
  enabled: true,
  version: 1,
  linked_agents: 0,
});

const SKILLS = [skill("a", "zeta"), skill("b", "alpha"), skill("c", "mid", "security"), skill("d", "beta")];

describe("SkillsTab helpers", () => {
  it("linkedIds sorts links by order", () => {
    expect(
      linkedIds([
        { agent_id: "x", skill_id: "c", order: 1 },
        { agent_id: "x", skill_id: "a", order: 0 },
      ]),
    ).toEqual(["a", "c"]);
  });

  it("buildRows puts linked skills first in link order, then the rest by name", () => {
    const rows = buildRows(SKILLS, ["c", "a"], "");
    expect(rows.map((r) => [r.skill.name, r.linked])).toEqual([
      ["mid", true],
      ["zeta", true],
      ["alpha", false],
      ["beta", false],
    ]);
  });

  it("buildRows filters by name, description or type and skips unknown link ids", () => {
    expect(buildRows(SKILLS, ["gone"], "security").map((r) => r.skill.id)).toEqual(["c"]);
    expect(buildRows(SKILLS, ["gone"], "").every((r) => !r.linked)).toBe(true);
  });

  it("toggleLink appends on attach and removes on detach", () => {
    expect(toggleLink(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleLink(["a", "b"], "a")).toEqual(["b"]);
  });

  it("moveTo / moveBy reorder and are no-ops at the ends", () => {
    expect(moveTo(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moveBy(["a", "b"], "b", -1)).toEqual(["b", "a"]);
    const ids = ["a", "b"];
    expect(moveBy(ids, "a", -1)).toBe(ids);
    expect(moveBy(ids, "b", 1)).toBe(ids);
  });
});
