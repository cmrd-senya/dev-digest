import { describe, it, expect } from "vitest";
import { parsePatch } from "./helpers";

const numbered = (patch: string) =>
  parsePatch(patch)
    .filter((l) => l.kind !== "hunk")
    .map((l) => [l.kind, l.text, l.oldNo ?? null, l.newNo ?? null]);

describe("parsePatch", () => {
  it("returns nothing for an empty or missing patch", () => {
    expect(parsePatch(null)).toEqual([]);
    expect(parsePatch("")).toEqual([]);
  });

  it("numbers context, deleted and added lines from the hunk header", () => {
    expect(numbered("@@ -10,2 +10,3 @@\n a\n-b\n+B\n+c")).toEqual([
      ["ctx", "a", 10, 10],
      ["del", "b", 11, null],
      ["add", "B", null, 11],
      ["add", "c", null, 12],
    ]);
  });

  it("restarts numbering at each hunk", () => {
    const lines = numbered("@@ -1,1 +1,1 @@\n-x\n+y\n@@ -40,1 +40,1 @@\n z");
    expect(lines.at(-1)).toEqual(["ctx", "z", 40, 40]);
  });

  it("skips '\\ No newline at end of file' without shifting later line numbers", () => {
    const patch = "@@ -1,2 +1,2 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n tail";
    expect(numbered(patch)).toEqual([
      ["del", "old", 1, null],
      ["add", "new", null, 1],
      ["ctx", "tail", 2, 2],
    ]);
  });
});
