import type { SpecFile } from "@devdigest/shared";

export interface TreeFolder {
  kind: "folder";
  name: string;
  /** Repo-relative folder path, unique key. */
  path: string;
  children: TreeNode[];
}

export interface TreeFile {
  kind: "file";
  name: string;
  doc: SpecFile;
}

export type TreeNode = TreeFolder | TreeFile;

/** Nested folders from flat doc paths; folders first, then files, each by name. */
export function buildTree(docs: SpecFile[]): TreeNode[] {
  const root: TreeFolder = { kind: "folder", name: "", path: "", children: [] };
  for (const doc of docs) {
    const parts = doc.path.split("/");
    const fileName = parts.pop() ?? doc.path;
    let folder = root;
    for (const part of parts) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.children.find((c): c is TreeFolder => c.kind === "folder" && c.name === part);
      if (!next) {
        next = { kind: "folder", name: part, path, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }
    folder.children.push({ kind: "file", name: fileName, doc });
  }
  sortTree(root);
  return root.children;
}

function sortTree(folder: TreeFolder): void {
  folder.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const c of folder.children) if (c.kind === "folder") sortTree(c);
}
