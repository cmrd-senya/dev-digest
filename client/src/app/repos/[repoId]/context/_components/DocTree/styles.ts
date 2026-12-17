import type { CSSProperties } from "react";

/** Co-located styles for DocTree. */
export const s = {
  list: { listStyle: "none", margin: 0, padding: 0 } satisfies CSSProperties,
  folder: (depth: number): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "4px 8px",
    paddingLeft: 8 + depth * 14,
    fontSize: 12.5,
    color: "var(--text-muted)",
    minWidth: 0,
  }),
  file: (depth: number, selected: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 6,
    width: "100%",
    padding: "5px 8px",
    paddingLeft: 8 + depth * 14,
    borderRadius: 6,
    border: "none",
    backgroundColor: selected ? "var(--accent-bg)" : "transparent",
    color: selected ? "var(--accent-text)" : "var(--text-secondary)",
    fontSize: 13,
    textAlign: "left",
    cursor: "pointer",
    minWidth: 0,
  }),
  name: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: "var(--font-mono)",
  } satisfies CSSProperties,
  icon: { flexShrink: 0 } satisfies CSSProperties,
} as const;
