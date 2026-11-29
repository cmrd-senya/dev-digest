import type { CSSProperties } from "react";
import { SEV } from "@devdigest/ui";
import type { Severity } from "@devdigest/shared";

/** Co-located styles for SeverityCounters. Colors come only from SEV tokens. */
export const s = {
  row: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  } satisfies CSSProperties,
  separator: { color: "var(--text-muted)", fontSize: 12 } satisfies CSSProperties,
  counter: (sev: Severity): CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "3px 9px",
    borderRadius: 5,
    border: "1px solid transparent",
    background: "transparent",
    color: SEV[sev].c,
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    cursor: "pointer",
    transition: "opacity .15s, background .15s",
  }),
  active: (sev: Severity): CSSProperties => ({
    background: SEV[sev].bg,
    borderColor: SEV[sev].c,
  }),
  dimmed: { opacity: 0.5 } satisfies CSSProperties,
} as const;
