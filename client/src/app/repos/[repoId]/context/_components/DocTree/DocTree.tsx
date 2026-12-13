/* DocTree — Project Context documents as an always-expanded folder tree.
   Paths are repo-controlled: rendered as text, truncated with a full-path tooltip. */
"use client";

import { Icon } from "@devdigest/ui";
import type { SpecFile } from "@devdigest/shared";
import { CategoryBadge } from "@/components/context-attach/CategoryBadge";
import { buildTree, type TreeNode } from "./helpers";
import { s } from "./styles";

export function DocTree({
  docs,
  selected,
  onSelect,
  label,
}: {
  docs: SpecFile[];
  selected: string | null;
  onSelect: (path: string) => void;
  label: string;
}) {
  return (
    <ul style={s.list} aria-label={label}>
      <Nodes nodes={buildTree(docs)} depth={0} selected={selected} onSelect={onSelect} />
    </ul>
  );
}

function Nodes({
  nodes,
  depth,
  selected,
  onSelect,
}: {
  nodes: TreeNode[];
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((n) =>
        n.kind === "folder" ? (
          <li key={`d:${n.path}`}>
            <div style={s.folder(depth)} title={n.path}>
              <Icon.Folder size={13} style={s.icon} />
              <span style={s.name}>{n.name}</span>
            </div>
            <ul style={s.list}>
              <Nodes nodes={n.children} depth={depth + 1} selected={selected} onSelect={onSelect} />
            </ul>
          </li>
        ) : (
          <li key={`f:${n.doc.path}`}>
            <button
              type="button"
              title={n.doc.path}
              aria-current={selected === n.doc.path ? "true" : undefined}
              onClick={() => onSelect(n.doc.path)}
              style={s.file(depth, selected === n.doc.path)}
            >
              <Icon.FileText size={13} style={s.icon} />
              <span style={s.name}>{n.name}</span>
              <CategoryBadge category={n.doc.category} />
            </button>
          </li>
        ),
      )}
    </>
  );
}
