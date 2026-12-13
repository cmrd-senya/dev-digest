import type { CSSProperties } from "react";

export const s = {
  /** `?file=` points at a file this PR's diff does not have (specs/pr-brief AC-75). */
  notInDiff: {
    marginBottom: 12,
    padding: "8px 12px",
    borderRadius: 6,
    backgroundColor: "var(--warn-bg)",
    color: "var(--warn)",
    fontSize: 13,
  } satisfies CSSProperties,
} as const;
