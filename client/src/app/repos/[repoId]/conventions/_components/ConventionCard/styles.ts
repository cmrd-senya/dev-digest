import type { CSSProperties } from "react";
import type { ConventionStatus } from "@devdigest/shared";

const STATUS_COLOR: Record<ConventionStatus, string> = {
  pending: "var(--border)",
  accepted: "var(--ok)",
  rejected: "var(--border)",
};

/** Co-located styles for ConventionCard. Longhand borders only (see client LEARNINGS). */
export const s = {
  card: (status: ConventionStatus): CSSProperties => ({
    padding: "16px 18px",
    borderRadius: 10,
    borderStyle: "solid",
    borderWidth: 1,
    borderTopColor: STATUS_COLOR[status],
    borderRightColor: STATUS_COLOR[status],
    borderBottomColor: STATUS_COLOR[status],
    borderLeftColor: STATUS_COLOR[status],
    backgroundColor: "var(--bg-elevated)",
    opacity: status === "rejected" ? 0.6 : 1,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  }),
  head: { display: "flex", alignItems: "flex-start", gap: 16 } satisfies CSSProperties,
  ruleCol: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  rule: {
    fontSize: 15,
    fontWeight: 600,
    lineHeight: 1.4,
    margin: 0,
    color: "var(--text-primary)",
    cursor: "text",
  } satisfies CSSProperties,
  tags: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } satisfies CSSProperties,
  actions: { display: "flex", gap: 8, flexShrink: 0 } satisfies CSSProperties,
  editRow: { display: "flex", gap: 8, marginTop: 6 } satisfies CSSProperties,
  evidence: {
    borderRadius: 8,
    border: "1px solid var(--border)",
    backgroundColor: "var(--code-bg)",
    overflow: "hidden",
  } satisfies CSSProperties,
  evidenceHead: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "8px 12px",
    borderBottom: "1px solid var(--border)",
    fontSize: 12.5,
  } satisfies CSSProperties,
  evidenceLink: {
    color: "var(--text-secondary)",
    textDecoration: "none",
    fontFamily: "var(--font-mono)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  snippet: {
    margin: 0,
    padding: "10px 14px",
    fontFamily: "var(--font-mono)",
    fontSize: 12.5,
    lineHeight: 1.55,
    overflowX: "auto",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  confidence: { display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  bar: { width: 160 } satisfies CSSProperties,
};
