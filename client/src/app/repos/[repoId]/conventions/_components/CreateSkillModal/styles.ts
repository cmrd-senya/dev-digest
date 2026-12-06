import type { CSSProperties } from "react";

/** Co-located styles for CreateSkillModal. */
export const s = {
  checklist: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    maxHeight: 180,
    overflowY: "auto",
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--border)",
  } satisfies CSSProperties,
};
