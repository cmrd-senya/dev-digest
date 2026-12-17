import { describe, it, expect } from "vitest";
import { buildContextRows, promptTokens } from "./helpers";

const docs = ["specs/b.md", "README.md", "docs/a.md", "specs/a.md"].map((path, i) => ({ path, tokens: (i + 1) * 10 }));

describe("buildContextRows", () => {
  it("puts attached rows first in saved order, flags missing ones, then the rest by path", () => {
    const rows = buildContextRows(docs, ["specs/b.md", "gone.md", "docs/a.md"], "");
    expect(rows.map((r) => [r.path, r.attached, r.missing])).toEqual([
      ["specs/b.md", true, false],
      ["gone.md", true, true],
      ["docs/a.md", true, false],
      ["README.md", false, false],
      ["specs/a.md", false, false],
    ]);
    expect(rows[1]!.doc).toBeUndefined();
  });

  it("filters by path, case-insensitively, without reordering", () => {
    expect(buildContextRows(docs, ["specs/b.md", "docs/a.md"], " SPECS ").map((r) => r.path)).toEqual([
      "specs/b.md",
      "specs/a.md",
    ]);
  });
});

describe("promptTokens", () => {
  it("sums the effective paths present in the list", () => {
    expect(promptTokens(docs, ["specs/b.md", "specs/a.md", "gone.md"])).toBe(50);
  });
});
