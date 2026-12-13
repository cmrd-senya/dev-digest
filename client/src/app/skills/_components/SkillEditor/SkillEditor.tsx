/* SkillEditor — right pane of the Skills page: header (name, type, version) and
   the Config / Preview tabs. Edits an existing skill, or creates one when
   `skill` is null. Remount per skill (`key`) so the draft starts fresh. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, Tabs } from "@devdigest/ui";
import type { SkillListItem } from "@devdigest/shared";
import { SkillTypeBadge } from "@/components/skill-type-badge/SkillTypeBadge";
import { useCreateSkill, useDeleteSkill, useRestoreSkillVersion, useUpdateSkill } from "@/lib/hooks/skills";
import { useToast } from "@/lib/toast";
import { SKILL_VERSION_NOTE_MAX } from "@/lib/skills";
import { ConfigTab } from "./_components/ConfigTab/ConfigTab";
import { ContextTab } from "./_components/ContextTab/ContextTab";
import { PreviewTab } from "./_components/PreviewTab/PreviewTab";
import { VersionsTab } from "./_components/VersionsTab/VersionsTab";
import { EDITOR_TABS, SAVED_ONLY_TABS, type EditorTabKey } from "./constants";
import { changedFields, draftFrom, EMPTY_DRAFT, isValidDraft } from "./helpers";
import { s } from "./styles";

export function SkillEditor({
  skill,
  tab: requestedTab,
  onTab,
  onCreated,
  onClose,
}: {
  skill: SkillListItem | null;
  tab: EditorTabKey;
  onTab: (tab: EditorTabKey) => void;
  onCreated: (id: string) => void;
  /** Leave the editor (cancel a new skill, or after delete). */
  onClose: () => void;
}) {
  const t = useTranslations("skills");
  const toast = useToast();
  const create = useCreateSkill();
  const update = useUpdateSkill();
  const toggle = useUpdateSkill();
  const del = useDeleteSkill();
  const restoreVersion = useRestoreSkillVersion();

  const [initial, setInitial] = React.useState(() => (skill ? draftFrom(skill) : EMPTY_DRAFT));
  const [draft, setDraft] = React.useState(initial);
  const [versionNote, setVersionNote] = React.useState("");
  const patch = changedFields(initial, draft);
  const dirty = Object.keys(patch).length > 0;
  const bodyChanged = patch.body !== undefined;
  const saving = create.isPending || update.isPending;

  /** Reset the form to a saved skill (after Save or Restore). */
  const resetTo = (saved: SkillListItem) => {
    setInitial(draftFrom(saved));
    setDraft(draftFrom(saved));
    setVersionNote("");
  };

  const save = () => {
    if (!skill) {
      create.mutate(
        { ...draft, source: "manual" },
        {
          onSuccess: (created) => {
            toast.success(t("config.createdToast", { name: created.name }));
            onCreated(created.id);
          },
        },
      );
      return;
    }
    const note = versionNote.trim();
    update.mutate(
      { id: skill.id, patch: bodyChanged && note ? { ...patch, version_note: note } : patch },
      {
        onSuccess: (saved) => {
          resetTo(saved);
          toast.success(t("config.savedToast", { version: saved.version }));
        },
      },
    );
  };

  /* Restore lives here, not in VersionsTab: the editor stays mounted across
     tabs, so the draft reset still runs if the user leaves the tab mid-request
     (TanStack skips per-call callbacks of an unmounted caller). */
  const restore = (version: number) => {
    if (!skill) return;
    restoreVersion.mutate(
      { id: skill.id, version },
      {
        onSuccess: (saved) => {
          resetTo(saved);
          toast.success(
            saved.version === skill.version
              ? t("versions.unchangedToast", { from: version })
              : t("versions.restoredToast", { from: version, version: saved.version }),
          );
        },
      },
    );
  };

  const remove = () => {
    if (!skill) return;
    if (!window.confirm(t("config.deleteConfirm", { name: skill.name, count: skill.linked_agents }))) return;
    del.mutate(skill.id, {
      onSuccess: () => {
        toast.success(t("config.deletedToast"));
        onClose();
      },
    });
  };

  /** A saved-only tab requested for a new skill falls back to Config. */
  const tab: EditorTabKey = skill || !SAVED_ONLY_TABS.includes(requestedTab) ? requestedTab : "config";
  const tabs = EDITOR_TABS.filter((k) => skill || !SAVED_ONLY_TABS.includes(k)).map((k) => ({
    key: k,
    label: t(`detail.tabs.${k}`),
  }));

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <Icon.Sparkles size={16} style={s.headerIcon} />
        <h1 className="mono" style={s.title}>
          {skill ? skill.name : t("detail.newTitle")}
        </h1>
        <SkillTypeBadge type={draft.type} />
        {skill && (
          <Badge color="var(--text-secondary)" icon="GitCommit" mono>
            {t("detail.version", { version: skill.version })}
          </Badge>
        )}
      </div>
      <Tabs tabs={tabs} value={tab} onChange={(k) => onTab(k as EditorTabKey)} pad="0 24px" />
      <div style={s.body}>
        {tab === "preview" ? (
          <PreviewTab draft={draft} />
        ) : tab === "context" && skill ? (
          <ContextTab key={skill.id} skill={skill} />
        ) : tab === "versions" && skill ? (
          <VersionsTab
            skill={skill}
            dirty={dirty}
            onRestore={restore}
            restoringVersion={restoreVersion.isPending ? (restoreVersion.variables?.version ?? null) : null}
          />
        ) : (
          <ConfigTab
            skill={skill}
            draft={draft}
            onChange={setDraft}
            dirty={dirty}
            canSave={
              isValidDraft(draft) &&
              (dirty || !skill) &&
              // the note is hidden (and not sent) unless the body changed
              (!bodyChanged || versionNote.trim().length <= SKILL_VERSION_NOTE_MAX)
            }
            saving={saving}
            onSave={save}
            onCancel={() => {
              if (!skill) return onClose();
              setDraft(initial);
              setVersionNote("");
            }}
            {...(skill && bodyChanged ? { versionNote, onVersionNote: setVersionNote } : {})}
            {...(skill
              ? {
                  onToggleEnabled: (enabled: boolean) => toggle.mutate({ id: skill.id, patch: { enabled } }),
                  onDelete: remove,
                }
              : {})}
          />
        )}
      </div>
    </div>
  );
}
