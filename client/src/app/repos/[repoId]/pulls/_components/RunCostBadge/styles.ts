import type { CSSProperties } from "react";

/** Co-located styles for RunCostBadge. */
export const s = {
  compact: {
    fontSize: 12,
    color: "var(--text-secondary)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  full: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: "var(--text-secondary)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  icon: { color: "var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
  tokens: { color: "var(--text-muted)" } satisfies CSSProperties,
  noData: { color: "var(--text-muted)" } satisfies CSSProperties,
};
