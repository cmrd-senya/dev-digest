/* ImportSkillModal — upload a .md / .zip, show what the server extracted
   (rendered body, ignored files, notes, a trust warning) and save only when the
   user confirms. Nothing from the upload is executed. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Icon, Markdown, Modal } from "@devdigest/ui";
import type { SkillImportPreview } from "@devdigest/shared";
import { SkillTypeBadge } from "@/components/skill-type-badge/SkillTypeBadge";
import { useCreateSkill, useImportSkillPreview } from "@/lib/hooks/skills";
import { useToast } from "@/lib/toast";
import { renderSkillMarkdown } from "../../helpers";
import { ACCEPTED_EXTENSIONS, bytesToBase64, isAcceptedFile, MAX_IMPORT_BYTES, readFileBytes } from "./helpers";
import { s } from "./styles";

export function ImportSkillModal({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (id: string) => void;
}) {
  const t = useTranslations("skills");
  const toast = useToast();
  const previewMut = useImportSkillPreview();
  const create = useCreateSkill();
  const [preview, setPreview] = React.useState<SkillImportPreview | null>(null);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const readFile = async (file: File) => {
    setLocalError(null);
    if (file.size > MAX_IMPORT_BYTES) return setLocalError(t("import.tooLarge"));
    if (!isAcceptedFile(file.name)) return setLocalError(t("import.badType"));
    const bytes = await readFileBytes(file);
    previewMut.mutate(
      { filename: file.name, content_base64: bytesToBase64(bytes) },
      { onSuccess: setPreview },
    );
  };

  const save = () => {
    if (!preview) return;
    const { name, description, type, body } = preview;
    create.mutate(
      { name, description, type, body, source: "imported_file" },
      {
        onSuccess: (created) => {
          toast.success(t("import.savedToast", { name: created.name }));
          onImported(created.id);
        },
      },
    );
  };

  const footer = preview ? (
    <>
      <Button kind="secondary" onClick={() => setPreview(null)} disabled={create.isPending}>
        {t("import.back")}
      </Button>
      <Button kind="primary" icon="Check" onClick={save} disabled={create.isPending}>
        {create.isPending ? t("import.saving") : t("import.save")}
      </Button>
    </>
  ) : (
    <Button kind="secondary" onClick={onClose}>
      {t("import.cancel")}
    </Button>
  );

  return (
    <Modal width={760} title={t("import.title")} subtitle={t("import.subtitle")} onClose={onClose} footer={footer}>
      {!preview ? (
        <div
          style={s.drop}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file) void readFile(file);
          }}
        >
          <Icon.Upload size={22} style={s.dropIcon} />
          <span>{t("import.drop")}</span>
          <Button kind="secondary" size="sm" onClick={() => inputRef.current?.click()} disabled={previewMut.isPending}>
            {t("import.choose")}
          </Button>
          <input
            ref={inputRef}
            type="file"
            data-testid="skill-file-input"
            accept={ACCEPTED_EXTENSIONS.join(",")}
            style={s.hiddenInput}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void readFile(file);
              e.target.value = "";
            }}
          />
          {localError && (
            <span role="alert" style={s.error}>
              {localError}
            </span>
          )}
        </div>
      ) : (
        <div style={s.previewWrap}>
          <div role="alert" style={s.trust}>
            <Icon.AlertTriangle size={16} style={s.trustIcon} />
            <div>
              <div style={s.trustTitle}>{t("import.trustTitle")}</div>
              <div>{t("import.trustBody")}</div>
            </div>
          </div>
          <div style={s.metaRow}>
            <span className="mono" style={s.name}>
              {preview.name}
            </span>
            <SkillTypeBadge type={preview.type} />
            <span style={s.from}>{t("import.from", { file: preview.core_file })}</span>
          </div>
          {preview.ignored_files.length > 0 && (
            <div style={s.box}>
              <div style={s.boxTitle}>{t("import.ignoredTitle", { count: preview.ignored_files.length })}</div>
              <div style={s.chips}>
                {preview.ignored_files.map((f) => (
                  <Badge key={f} color="var(--text-muted)" mono>
                    {f}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {preview.warnings.length > 0 && (
            <div style={s.box}>
              <div style={s.boxTitle}>{t("import.warnings")}</div>
              <ul style={s.list}>
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <div style={s.rendered}>
            <Markdown>{renderSkillMarkdown(preview)}</Markdown>
          </div>
        </div>
      )}
    </Modal>
  );
}
