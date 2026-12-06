/* SkillEditor — right pane of the Skills page: header (name, type, version) and
   the Config / Preview tabs. Edits an existing skill, or creates one when
   `skill` is null. Remount per skill (`key`) so the draft starts fresh. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, Tabs } from "@devdigest/ui";
import type { SkillListItem } from "@devdigest/shared";
import { SkillTypeBadge } from "@/components/skill-type-badge/SkillTypeBadge";
import { useCreateSkill, useDeleteSkill, useUpdateSkill } from "@/lib/hooks/skills";
import { useToast } from "@/lib/toast";
import { ConfigTab } from "./_components/ConfigTab/ConfigTab";
import { PreviewTab } from "./_components/PreviewTab/PreviewTab";
import { EDITOR_TABS, type EditorTabKey } from "./constants";
import { changedFields, draftFrom, EMPTY_DRAFT, isValidDraft } from "./helpers";
import { s } from "./styles";

export function SkillEditor({
  skill,
  tab,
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

  const [initial, setInitial] = React.useState(() => (skill ? draftFrom(skill) : EMPTY_DRAFT));
  const [draft, setDraft] = React.useState(initial);
  const patch = changedFields(initial, draft);
  const dirty = Object.keys(patch).length > 0;
  const saving = create.isPending || update.isPending;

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
    update.mutate(
      { id: skill.id, patch },
      {
        onSuccess: (saved) => {
          setInitial(draftFrom(saved));
          setDraft(draftFrom(saved));
          toast.success(t("config.savedToast", { version: saved.version }));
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

  const tabs = EDITOR_TABS.map((k) => ({ key: k, label: t(`detail.tabs.${k}`) }));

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
        ) : (
          <ConfigTab
            skill={skill}
            draft={draft}
            onChange={setDraft}
            dirty={dirty}
            canSave={isValidDraft(draft) && (dirty || !skill)}
            saving={saving}
            onSave={save}
            onCancel={() => (skill ? setDraft(initial) : onClose())}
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
