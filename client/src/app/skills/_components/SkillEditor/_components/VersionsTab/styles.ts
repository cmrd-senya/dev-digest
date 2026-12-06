import type { CSSProperties } from "react";
import type { DiffLine } from "./helpers";

const DIFF_COLORS: Record<DiffLine["kind"], { bg: string; color: string }> = {
  same: { bg: "transparent", color: "var(--text-muted)" },
  del: { bg: "var(--code-del)", color: "var(--code-del-text)" },
  add: { bg: "var(--code-add)", color: "var(--code-add-text)" },
};

/** Co-located styles for VersionsTab. */
export const s = {
  wrap: { maxWidth: 860 } satisfies CSSProperties,
  titleRow: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  h2: { fontSize: 16, fontWeight: 700 } satisfies CSSProperties,
  sub: { fontSize: 12, color: "var(--text-muted)", margin: "4px 0 14px" } satisfies CSSProperties,
  hint: { fontSize: 12, color: "var(--warn)", margin: "0 0 12px" } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  orderedList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    listStyle: "none",
    padding: 0,
    margin: 0,
  } satisfies CSSProperties,
  card: (current: boolean): CSSProperties => ({
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: current ? "var(--border-strong)" : "var(--border)",
    background: "var(--bg-surface)",
  }),
  row: { display: "flex", alignItems: "center", gap: 14, padding: "12px 16px" } satisfies CSSProperties,
  num: (current: boolean): CSSProperties => ({
    minWidth: 32,
    padding: "3px 6px",
    borderRadius: 5,
    textAlign: "center",
    fontSize: 12,
    fontWeight: 700,
    color: current ? "var(--accent-text)" : "var(--text-secondary)",
    background: current ? "var(--accent-bg)" : "var(--bg-hover)",
  }),
  meta: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  note: {
    fontSize: 13.5,
    fontWeight: 500,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  date: { fontSize: 12, color: "var(--text-muted)", marginTop: 2 } satisfies CSSProperties,
  actions: { display: "flex", gap: 8, flexShrink: 0 } satisfies CSSProperties,
  diffWrap: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: "var(--border)",
    padding: "10px 16px 14px",
  } satisfies CSSProperties,
  diffTitle: { fontSize: 12, color: "var(--text-muted)", marginBottom: 8 } satisfies CSSProperties,
  diff: {
    margin: 0,
    maxHeight: 420,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--code-bg)",
    fontSize: 12.5,
    lineHeight: 1.55,
    padding: "6px 0",
  } satisfies CSSProperties,
  diffLine: (kind: DiffLine["kind"]): CSSProperties => ({
    display: "block",
    padding: "0 12px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    background: DIFF_COLORS[kind].bg,
    color: DIFF_COLORS[kind].color,
  }),
  noDiff: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
