import type { CSSProperties } from "react";

const LINE_HEIGHT = 20;
const EDITOR_HEIGHT = 420;

/** Co-located styles for BodyEditor. Gutter and textarea share font metrics so
    line numbers stay aligned with the text. */
export const s = {
  frame: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-surface)",
    overflow: "hidden",
  } satisfies CSSProperties,
  header: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 12px",
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  headerIcon: { color: "var(--text-muted)" } satisfies CSSProperties,
  fileName: { fontSize: 12, fontWeight: 600 } satisfies CSSProperties,
  tokens: { marginLeft: "auto", fontSize: 11, color: "var(--text-muted)" } satisfies CSSProperties,
  editorRow: { display: "flex", height: EDITOR_HEIGHT } satisfies CSSProperties,
  gutter: {
    flexShrink: 0,
    width: 44,
    padding: "10px 8px 10px 0",
    textAlign: "right",
    fontFamily: "var(--font-mono, monospace)",
    fontSize: 12,
    lineHeight: `${LINE_HEIGHT}px`,
    color: "var(--text-muted)",
    overflow: "hidden",
    userSelect: "none",
    borderRight: "1px solid var(--border)",
  } satisfies CSSProperties,
  textarea: {
    flex: 1,
    resize: "none",
    border: "none",
    outline: "none",
    padding: "10px 12px",
    fontSize: 12,
    lineHeight: `${LINE_HEIGHT}px`,
    whiteSpace: "pre",
    overflow: "auto",
    background: "transparent",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
} as const;
