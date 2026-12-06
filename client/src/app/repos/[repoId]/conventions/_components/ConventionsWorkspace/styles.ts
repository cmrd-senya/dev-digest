import type { CSSProperties } from "react";

/** Co-located styles for ConventionsWorkspace. */
export const s = {
  wrap: { maxWidth: 1080, margin: "0 auto", padding: "28px 32px 48px" } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", gap: 16, marginBottom: 20 } satisfies CSSProperties,
  titleCol: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  h1: { fontSize: 24, fontWeight: 700, margin: 0 } satisfies CSSProperties,
  repo: { fontFamily: "var(--font-mono)", color: "var(--accent-text)" } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-muted)", margin: "6px 0 0" } satisfies CSSProperties,
  actions: { display: "flex", alignItems: "center", gap: 10, flexShrink: 0 } satisfies CSSProperties,
  count: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  runResult: { fontSize: 12.5, color: "var(--text-muted)", marginBottom: 14 } satisfies CSSProperties,
  error: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--crit)",
    backgroundColor: "var(--crit-bg)",
    fontSize: 13,
    marginBottom: 16,
    lineHeight: 1.45,
  } satisfies CSSProperties,
  errorTitle: { fontWeight: 600, marginBottom: 2 } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
  loading: { display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
};
