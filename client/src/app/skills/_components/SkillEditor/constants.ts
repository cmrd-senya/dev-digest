/** Skill editor tabs, in display order. Context / Evals / Stats / Versions from
    the design belong to later features (docs/features/skills/spec.md). */
export const EDITOR_TABS = ["config", "preview"] as const;
export type EditorTabKey = (typeof EDITOR_TABS)[number];

export function toEditorTab(value: string | null): EditorTabKey {
  return (EDITOR_TABS as readonly string[]).includes(value ?? "") ? (value as EditorTabKey) : "config";
}
