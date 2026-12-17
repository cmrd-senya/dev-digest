import type { CSSProperties } from "react";

/** Co-located styles for the agent ContextTab. */
export const s = {
  wrap: { maxWidth: 860, display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700, margin: 0 } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  warning: {
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--warn)",
    backgroundColor: "var(--warn-bg)",
    fontSize: 13,
    lineHeight: 1.45,
  } satisfies CSSProperties,
} as const;
