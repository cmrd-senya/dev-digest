/** Skill editor tabs, in display order. Context / Evals / Stats from the design
    belong to later features (docs/features/skills/spec.md). Versions:
    docs/features/skill-versions/spec.md. */
export const EDITOR_TABS = ["config", "preview", "versions"] as const;
export type EditorTabKey = (typeof EDITOR_TABS)[number];

/** Tabs that need a saved skill (hidden while creating one). */
export const SAVED_ONLY_TABS: readonly EditorTabKey[] = ["versions"];

export function toEditorTab(value: string | null): EditorTabKey {
  return (EDITOR_TABS as readonly string[]).includes(value ?? "") ? (value as EditorTabKey) : "config";
}
