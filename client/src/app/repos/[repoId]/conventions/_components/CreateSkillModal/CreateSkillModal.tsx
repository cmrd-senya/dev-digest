/* CreateSkillModal — merge the accepted conventions into one skill
   (type `convention`, source `extracted`). Name, description, the included
   conventions and the Markdown body are all editable; nothing is saved until
   "Create skill". Unchecking conventions lets one scan feed several skills. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox, FormField, Modal, TextInput, Textarea, Toggle } from "@devdigest/ui";
import type { ConventionCandidate } from "@devdigest/shared";
import { useCreateSkill } from "@/lib/hooks/skills";
import { SKILL_LIMITS } from "@/lib/skills";
import { useToast } from "@/lib/toast";
import { buildSkillBody, DEFAULT_SKILL_NAME, SKILL_SLUG } from "./helpers";
import { s } from "./styles";

export function CreateSkillModal({
  repoName,
  conventions,
  onClose,
  onCreated,
}: {
  repoName: string;
  /** Every candidate of the repo; only accepted ones are offered. */
  conventions: ConventionCandidate[];
  onClose: () => void;
  onCreated: (skillId: string) => void;
}) {
  const t = useTranslations("conventions.modal");
  const toast = useToast();
  const create = useCreateSkill();
  const accepted = React.useMemo(() => conventions.filter((c) => c.status === "accepted"), [conventions]);

  const [name, setName] = React.useState(DEFAULT_SKILL_NAME);
  const [description, setDescription] = React.useState(() =>
    t("defaultDescription", { count: accepted.length, repo: repoName }),
  );
  const [enabled, setEnabled] = React.useState(true);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(accepted.map((c) => c.id)));
  // The body follows name + selection until the user edits it by hand.
  const [bodyEdited, setBodyEdited] = React.useState(false);
  const text = { intro: t("bodyIntro"), detectedIn: t("detectedIn"), generalCategory: t("generalCategory") };
  const generated = buildSkillBody(name, accepted, selected, text);
  const [manualBody, setManualBody] = React.useState(generated);
  const body = bodyEdited ? manualBody : generated;

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const nameOk = SKILL_SLUG.test(name) && name.length <= SKILL_LIMITS.name;
  const canSave =
    nameOk &&
    description.trim().length > 0 &&
    description.length <= SKILL_LIMITS.description &&
    selected.size > 0 &&
    body.trim().length > 0 &&
    body.length <= SKILL_LIMITS.body &&
    !create.isPending;

  const save = () =>
    create.mutate(
      { name, description: description.trim(), type: "convention", source: "extracted", body, enabled },
      {
        onSuccess: (skill) => {
          toast.success(t("savedToast", { name: skill.name }));
          onCreated(skill.id);
        },
      },
    );

  const footer = (
    <>
      <Button kind="secondary" onClick={onClose} disabled={create.isPending}>
        {t("cancel")}
      </Button>
      <Button kind="primary" icon="Sparkles" onClick={save} disabled={!canSave}>
        {create.isPending ? t("creating") : t("create")}
      </Button>
    </>
  );

  return (
    <Modal
      width={760}
      title={t("title")}
      subtitle={t("subtitle", { count: accepted.length, repo: repoName })}
      onClose={onClose}
      footer={footer}
    >
      <FormField label={t("name")} required hint={t("nameHint")}>
        <TextInput mono value={name} onChange={(v) => setName(v.trim().toLowerCase())} aria-label={t("name")} />
      </FormField>
      <FormField label={t("description")} required>
        <TextInput value={description} onChange={setDescription} aria-label={t("description")} />
      </FormField>
      <FormField label={t("enabled")} hint={t("enabledHint")}>
        <Toggle on={enabled} onChange={setEnabled} />
      </FormField>
      <FormField label={t("include")} hint={t("includeHint")}>
        <div style={s.checklist}>
          {accepted.map((c) => (
            <Checkbox key={c.id} checked={selected.has(c.id)} onChange={(on) => toggle(c.id, on)} label={c.rule} />
          ))}
        </div>
      </FormField>
      <FormField
        label={t("body")}
        required
        right={
          bodyEdited ? (
            <Button kind="ghost" size="sm" icon="RefreshCw" onClick={() => setBodyEdited(false)}>
              {t("regenerate")}
            </Button>
          ) : undefined
        }
      >
        <Textarea
          mono
          rows={14}
          value={body}
          onChange={(v) => {
            setManualBody(v);
            setBodyEdited(true);
          }}
        />
      </FormField>
    </Modal>
  );
}
