import type { CSSProperties } from "react";

/** Co-located styles for the skill ConfigTab (mirrors the agent ConfigTab). */
export const s = {
  wrap: { maxWidth: 860 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "center", marginBottom: 20 } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700 } satisfies CSSProperties,
  enabledLabel: {
    marginLeft: "auto",
    display: "flex",
    alignItems: "center",
    gap: 10,
    fontSize: 13,
    color: "var(--text-secondary)",
  } satisfies CSSProperties,
  notice: {
    marginBottom: 20,
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--warn)",
    background: "var(--warn-bg)",
    color: "var(--text-primary)",
    fontSize: 13,
    lineHeight: 1.45,
  } satisfies CSSProperties,
  counter: (over: boolean): CSSProperties => ({
    fontSize: 11,
    fontFamily: "var(--font-mono)",
    color: over ? "var(--crit)" : "var(--text-muted)",
  }),
  actions: { display: "flex", alignItems: "center", gap: 10, marginTop: 10 } satisfies CSSProperties,
  deleteWrap: { marginLeft: "auto" } satisfies CSSProperties,
} as const;
