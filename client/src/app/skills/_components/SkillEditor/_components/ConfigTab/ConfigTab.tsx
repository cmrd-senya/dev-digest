/* ConfigTab — skill form: name, directive description, type, Markdown body.
   The draft lives in SkillEditor so the Preview tab renders unsaved edits. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, FormField, SelectInput, TextInput, Toggle } from "@devdigest/ui";
import type { SkillListItem } from "@devdigest/shared";
import { isSkillType, SKILL_LIMITS, SKILL_TYPES, SKILL_VERSION_NOTE_MAX } from "@/lib/skills";
import { BodyEditor } from "../BodyEditor/BodyEditor";
import type { SkillDraft } from "../../helpers";
import { s } from "./styles";

export function ConfigTab({
  skill,
  draft,
  onChange,
  dirty,
  canSave,
  saving,
  onSave,
  onCancel,
  onToggleEnabled,
  onDelete,
  versionNote,
  onVersionNote,
}: {
  /** null while creating a new skill. */
  skill: SkillListItem | null;
  draft: SkillDraft;
  onChange: (d: SkillDraft) => void;
  dirty: boolean;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  onToggleEnabled?: (enabled: boolean) => void;
  onDelete?: () => void;
  /** Change note for the version this save creates; shown only while the body is edited. */
  versionNote?: string;
  onVersionNote?: (note: string) => void;
}) {
  const t = useTranslations("skills");
  const set =
    <K extends keyof SkillDraft>(key: K) =>
    (value: SkillDraft[K]) =>
      onChange({ ...draft, [key]: value });
  const counter = (length: number, max: number) => (
    <span style={s.counter(length > max)}>{t("config.counter", { length, max })}</span>
  );

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("config.title")}</h2>
        {skill && onToggleEnabled && (
          <label style={s.enabledLabel}>
            {t("config.enabled")}
            <Toggle on={skill.enabled} onChange={onToggleEnabled} size={16} />
          </label>
        )}
      </div>

      {skill?.source === "imported_file" && (
        <div role="note" style={s.notice}>
          {t("config.importedNotice")}
        </div>
      )}

      <FormField label={t("config.name")} required right={counter(draft.name.length, SKILL_LIMITS.name)}>
        <TextInput mono value={draft.name} onChange={set("name")} placeholder={t("config.namePlaceholder")} />
      </FormField>
      <FormField
        label={t("config.description")}
        required
        hint={t("config.descriptionHint")}
        right={counter(draft.description.length, SKILL_LIMITS.description)}
      >
        <TextInput
          value={draft.description}
          onChange={set("description")}
          placeholder={t("config.descriptionPlaceholder")}
        />
      </FormField>
      <FormField label={t("config.type")}>
        <SelectInput
          mono
          value={draft.type}
          onChange={(v) => {
            if (isSkillType(v)) set("type")(v);
          }}
          options={SKILL_TYPES.map((v) => ({ value: v, label: t(`type.${v}`) }))}
        />
      </FormField>
      <FormField label={t("config.body")} required right={counter(draft.body.length, SKILL_LIMITS.body)}>
        <BodyEditor
          fileName={`${draft.name.trim() || "skill"}.md`}
          value={draft.body}
          onChange={set("body")}
          dirty={dirty}
          maxLength={SKILL_LIMITS.body}
        />
      </FormField>
      {onVersionNote && (
        <FormField
          label={t("config.versionNote")}
          right={counter(versionNote?.length ?? 0, SKILL_VERSION_NOTE_MAX)}
        >
          <TextInput
            value={versionNote ?? ""}
            onChange={onVersionNote}
            placeholder={t("config.versionNotePlaceholder")}
          />
        </FormField>
      )}

      <div style={s.actions}>
        <Button kind="primary" icon="Check" disabled={!canSave || saving} onClick={onSave}>
          {saving ? t("config.saving") : skill ? t("config.save") : t("config.create")}
        </Button>
        <Button kind="secondary" disabled={saving} onClick={onCancel}>
          {t("config.cancel")}
        </Button>
        {onDelete && (
          <span style={s.deleteWrap}>
            <Button kind="ghost" icon="Trash" onClick={onDelete}>
              {t("config.delete")}
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}
