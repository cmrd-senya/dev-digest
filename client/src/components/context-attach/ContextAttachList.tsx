/* ContextAttachList — attach a repo's Markdown docs to an agent or a skill
   and order them (specs/project-context/spec.md AC-16 … AC-29). Checkbox =
   attached; drag an attached row, or focus its handle and press ↑/↓, to change
   the order. Every change saves the full ordered list at once; while a save is
   in flight every control is disabled. Shared by the agent and skill Context tabs. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Checkbox, Icon, Modal } from "@devdigest/ui";
import type { ContextAttachment, SpecFile } from "@devdigest/shared";
import { CONTEXT_MAX_ATTACHMENTS } from "@/lib/context";
import { moveBy, moveTo, toggleLink } from "@/lib/reorder";
import { DocPreview } from "../context-doc-preview/DocPreview";
import { CategoryBadge } from "./CategoryBadge";
import { buildContextRows, promptTokens } from "./helpers";
import { s } from "./styles";

export interface ContextAttachListProps {
  repoId: string;
  docs: SpecFile[];
  /** Own attachments in saved order. */
  attached: string[];
  /** Agent only: docs inherited from linked, enabled skills (read-only). */
  inherited?: ContextAttachment[];
  /** The deduped list that reaches the prompt. */
  effective: string[];
  saving: boolean;
  onSave: (paths: string[]) => void;
}

export function ContextAttachList({
  repoId,
  docs,
  attached,
  inherited,
  effective,
  saving,
  onSave,
}: ContextAttachListProps) {
  const t = useTranslations("context.attach");
  const [filter, setFilter] = React.useState("");
  const [dragPath, setDragPath] = React.useState<string | null>(null);
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  const rows = buildContextRows(docs, attached, filter);
  const listed = new Set(docs.map((d) => d.path));
  const full = attached.length >= CONTEXT_MAX_ATTACHMENTS;
  const save = (next: string[]) => {
    if (!saving && next !== attached) onSave(next);
  };
  const previewDoc = docs.find((d) => d.path === previewPath);

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {t("count", { attached: attached.length, total: docs.length })}
        </Badge>
        <div style={s.filter}>
          <Icon.Search size={13} style={s.filterIcon} />
          <input
            aria-label={t("filter")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("filter")}
            style={s.filterInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("orderHint")}</p>

      {docs.length === 0 && attached.length === 0 && <p style={s.hint}>{t("noDocs")}</p>}
      {rows.length === 0 && (docs.length > 0 || attached.length > 0) && <p style={s.hint}>{t("noMatch")}</p>}
      <ul style={s.list} aria-label={t("count", { attached: attached.length, total: docs.length })}>
        {rows.map((row) => {
          const draggable = row.attached && !row.missing && !saving;
          return (
            <li
              key={row.path}
              data-testid={`context-row-${row.path}`}
              draggable={draggable}
              onDragStart={(e) => {
                setDragPath(row.path);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (row.attached && dragPath) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragPath && row.attached) save(moveTo(attached, dragPath, row.path));
                setDragPath(null);
              }}
              onDragEnd={() => setDragPath(null)}
              style={s.row(row.attached, dragPath === row.path)}
            >
              <button
                type="button"
                aria-label={t("dragHandle", { path: row.path })}
                disabled={!draggable}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    save(moveBy(attached, row.path, e.key === "ArrowUp" ? -1 : 1));
                  }
                }}
                style={s.handle(draggable)}
              >
                <Icon.Menu size={14} />
              </button>
              <Checkbox
                checked={row.attached}
                disabled={saving || (!row.attached && full)}
                onChange={() => save(toggleLink(attached, row.path))}
                label={<span style={s.srOnly}>{t("checkbox", { path: row.path })}</span>}
              />
              <span style={s.path(row.attached)} title={row.path}>
                {row.path}
              </span>
              {row.missing ? (
                <span title={t("missingTitle")}>
                  <Badge color="var(--warn)" bg="var(--warn-bg)">
                    {t("missing")}
                  </Badge>
                </span>
              ) : (
                <>
                  <CategoryBadge category={row.doc?.category} />
                  {row.doc?.tokens != null && <span style={s.tokens}>{t("tokens", { tokens: row.doc.tokens })}</span>}
                  <Button
                    kind="ghost"
                    size="sm"
                    icon="Eye"
                    aria-label={t("previewOf", { path: row.path })}
                    onClick={() => setPreviewPath(row.path)}
                  >
                    {t("preview")}
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>

      {inherited && inherited.length > 0 && (
        <>
          <div style={s.group}>{t("fromSkills")}</div>
          <p style={s.hint}>{t("fromSkillsHint")}</p>
          <ul style={s.list} aria-label={t("fromSkills")}>
            {inherited.map((i) => (
              <li key={`${i.skill_id ?? ""}:${i.path}`} style={s.inheritedRow}>
                <span style={s.path(false)} title={i.path}>
                  {i.path}
                </span>
                <span style={s.from}>{t("fromSkill", { skill: i.skill_name ?? "" })}</span>
                {!listed.has(i.path) && (
                  <span title={t("missingTitle")}>
                    <Badge color="var(--warn)" bg="var(--warn-bg)">
                      {t("missing")}
                    </Badge>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <p style={s.footer}>{t("footer", { tokens: promptTokens(docs, effective) })}</p>

      {previewPath && (
        <Modal title={previewPath} onClose={() => setPreviewPath(null)} width={820}>
          <div style={s.preview}>
            <DocPreview repoId={repoId} path={previewPath} doc={previewDoc} />
          </div>
        </Modal>
      )}
    </div>
  );
}
