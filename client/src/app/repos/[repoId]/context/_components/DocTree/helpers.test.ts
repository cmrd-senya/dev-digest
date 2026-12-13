import { describe, it, expect } from "vitest";
import { buildTree, type TreeNode } from "./helpers";

const names = (nodes: TreeNode[]): unknown =>
  nodes.map((n) => (n.kind === "folder" ? { [n.name]: names(n.children) } : n.name));

describe("buildTree", () => {
  it("nests folders, folders first, each level sorted by name", () => {
    const docs = ["specs/b.md", "README.md", "specs/a.md", "docs/x/y.md", "AGENTS.md"].map((path) => ({ path }));
    expect(names(buildTree(docs))).toEqual([
      { docs: [{ x: ["y.md"] }] },
      { specs: ["a.md", "b.md"] },
      "AGENTS.md",
      "README.md",
    ]);
  });

  it("keeps the full doc on each file node", () => {
    const [folder] = buildTree([{ path: "a/b.md", tokens: 5 }]);
    expect(folder).toMatchObject({ kind: "folder", path: "a", children: [{ kind: "file", doc: { tokens: 5 } }] });
  });
});
