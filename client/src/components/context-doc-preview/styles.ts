import type { CSSProperties } from "react";

/** Co-located styles for DocPreview. */
export const s = {
  wrap: { display: "flex", flexDirection: "column", minWidth: 0, gap: 12 } satisfies CSSProperties,
  header: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    paddingBottom: 10,
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  path: {
    fontFamily: "var(--font-mono)",
    fontSize: 13,
    fontWeight: 600,
    color: "var(--text-primary)",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  meta: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  body: { fontSize: 14, color: "var(--text-secondary)", overflowWrap: "anywhere" } satisfies CSSProperties,
  notFound: {
    padding: "14px 16px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    backgroundColor: "var(--bg-surface)",
    fontSize: 13,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  notFoundTitle: { fontWeight: 600, color: "var(--text-primary)", marginBottom: 2 } satisfies CSSProperties,
  loading: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
} as const;
