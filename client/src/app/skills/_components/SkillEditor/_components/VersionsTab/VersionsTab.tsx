/* VersionsTab — the skill's body history (docs/features/skill-versions/spec.md):
   one row per snapshot, newest first; Diff against the current body and
   Restore (saved as a new version, history is never rewritten). */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { SkillListItem, SkillVersion } from "@devdigest/shared";
import { useSkillVersions } from "@/lib/hooks/skills";
import { isUnchanged, lineDiff, versionNote } from "./helpers";
import { s } from "./styles";

export function VersionsTab({
  skill,
  dirty,
  onRestore,
  restoringVersion,
}: {
  skill: SkillListItem;
  /** The Config tab has unsaved edits: Restore would discard them, so it is off. */
  dirty: boolean;
  /** Owned by SkillEditor, which resets its draft when the restore lands. */
  onRestore: (version: number) => void;
  /** The version being restored right now, or null. */
  restoringVersion: number | null;
}) {
  const t = useTranslations("skills");
  const versions = useSkillVersions(skill.id);
  const [open, setOpen] = React.useState<number | null>(null);

  return (
    <div style={s.wrap}>
      <div style={s.titleRow}>
        <h2 style={s.h2}>{t("versions.title")}</h2>
        {versions.data && <Badge>{t("versions.count", { count: versions.data.length })}</Badge>}
      </div>
      <p style={s.sub}>{t("versions.subtitle")}</p>
      {dirty && <p style={s.hint}>{t("versions.dirtyHint")}</p>}

      {versions.isPending ? (
        <div style={s.list}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={62} />
          ))}
        </div>
      ) : versions.isError ? (
        <ErrorState title={t("versions.loadError")} onRetry={() => void versions.refetch()} />
      ) : versions.data.length === 0 ? (
        <EmptyState icon="History" title={t("versions.empty")} />
      ) : (
        <ol style={s.orderedList} aria-label={t("versions.title")}>
          {versions.data.map((v) => (
            <VersionRow
              key={v.version}
              v={v}
              skill={skill}
              open={open === v.version}
              onToggleDiff={() => setOpen(open === v.version ? null : v.version)}
              canRestore={!dirty && restoringVersion == null}
              restoring={restoringVersion === v.version}
              onRestore={() => {
                setOpen(null);
                onRestore(v.version);
              }}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function VersionRow({
  v,
  skill,
  open,
  onToggleDiff,
  canRestore,
  restoring,
  onRestore,
}: {
  v: SkillVersion;
  /** The live skill: its body and version are what the row compares against. */
  skill: Pick<SkillListItem, "body" | "version">;
  open: boolean;
  onToggleDiff: () => void;
  canRestore: boolean;
  restoring: boolean;
  onRestore: () => void;
}) {
  const t = useTranslations("skills");
  const format = useFormatter();
  const current = v.version === skill.version;
  const note = versionNote(v);
  const diff = React.useMemo(() => (open ? lineDiff(v.body, skill.body) : []), [open, v.body, skill.body]);

  return (
    <li style={s.card(current)}>
      <div style={s.row}>
        <span className="mono" style={s.num(current)}>
          {t("detail.version", { version: v.version })}
        </span>
        <div style={s.meta}>
          <div style={s.note} title={note.key === "custom" ? v.note ?? undefined : undefined}>
            {t(`versions.note.${note.key}`, note.values)}
          </div>
          <div className="mono" style={s.date}>
            {format.dateTime(new Date(v.created_at), { dateStyle: "medium", timeStyle: "short" })}
          </div>
        </div>
        {current ? (
          <Badge color="var(--ok)" bg="var(--ok-bg)" dot>
            {t("versions.current")}
          </Badge>
        ) : (
          <div style={s.actions}>
            <Button size="sm" kind="ghost" icon="Eye" onClick={onToggleDiff} aria-expanded={open}>
              {open ? t("versions.hideDiff") : t("versions.diff")}
            </Button>
            <Button size="sm" kind="secondary" icon="History" disabled={!canRestore} onClick={onRestore}>
              {restoring ? t("versions.restoring") : t("versions.restore")}
            </Button>
          </div>
        )}
      </div>
      {open && (
        <div style={s.diffWrap}>
          <div className="mono" style={s.diffTitle}>
            {t("versions.diffTitle", { from: v.version, to: skill.version })}
          </div>
          {isUnchanged(diff) ? (
            <div style={s.noDiff}>{t("versions.noDiff")}</div>
          ) : (
            <pre className="mono" style={s.diff} aria-label={t("versions.diffLabel", { version: v.version })}>
              {diff.map((l, i) => (
                <span key={i} style={s.diffLine(l.kind)} data-kind={l.kind}>
                  {l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}
                  {l.text}
                </span>
              ))}
            </pre>
          )}
        </div>
      )}
    </li>
  );
}
