import { describe, it, expect } from "vitest";
import type { FindingRecord, Severity } from "@devdigest/shared";
import { countBySeverity, visibleFindings } from "./helpers";

function finding(id: string, severity: Severity, confidence = 0.9): FindingRecord {
  return {
    id,
    severity,
    category: "bug",
    title: id,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "",
    suggestion: null,
    confidence,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
  };
}

const MIXED = [
  finding("s1", "SUGGESTION"),
  finding("c1", "CRITICAL"),
  finding("w1", "WARNING", 0.4),
  finding("c2", "CRITICAL", 0.5),
  finding("w2", "WARNING"),
];

describe("countBySeverity", () => {
  it("counts each level", () => {
    expect(countBySeverity(MIXED)).toEqual({ CRITICAL: 2, WARNING: 2, SUGGESTION: 1 });
  });

  it("returns zeros for every level when there are no findings", () => {
    expect(countBySeverity([])).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0 });
  });
});

describe("visibleFindings", () => {
  const ids = (fs: FindingRecord[]) => fs.map((f) => f.id);

  it("sorts by severity with no filters", () => {
    expect(ids(visibleFindings(MIXED, false))).toEqual(["c1", "c2", "w1", "w2", "s1"]);
  });

  it("keeps only the selected severity", () => {
    expect(ids(visibleFindings(MIXED, false, "WARNING"))).toEqual(["w1", "w2"]);
  });

  it("drops low confidence when hideLow is on", () => {
    expect(ids(visibleFindings(MIXED, true))).toEqual(["c1", "w2", "s1"]);
  });

  it("applies severity and hideLow together", () => {
    expect(ids(visibleFindings(MIXED, true, "CRITICAL"))).toEqual(["c1"]);
    expect(ids(visibleFindings(MIXED, true, "WARNING"))).toEqual(["w2"]);
  });
});
