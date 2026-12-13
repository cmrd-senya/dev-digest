/** Skill editor tabs, in display order. Evals / Stats from the design belong to
    later features (specs/skills/spec.md). Versions: specs/skill-versions/spec.md.
    Context: specs/project-context/spec.md. */
export const EDITOR_TABS = ["config", "preview", "context", "versions"] as const;
export type EditorTabKey = (typeof EDITOR_TABS)[number];

/** Tabs that need a saved skill (hidden while creating one). */
export const SAVED_ONLY_TABS: readonly EditorTabKey[] = ["context", "versions"];

export function toEditorTab(value: string | null): EditorTabKey {
  return (EDITOR_TABS as readonly string[]).includes(value ?? "") ? (value as EditorTabKey) : "config";
}
