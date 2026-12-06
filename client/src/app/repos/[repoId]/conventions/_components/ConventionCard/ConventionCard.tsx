/* ConventionCard — one extracted convention: the rule (click to edit), its
   category and review status, the evidence (file:lines linking to GitHub, and the
   verbatim snippet), the confidence, and Accept / Reject toggles. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Icon, ProgressBar, Textarea } from "@devdigest/ui";
import type { ConventionCandidate, ConventionPatch } from "@devdigest/shared";
import { CONVENTION_LIMITS } from "@/lib/conventions";
import { confidencePct, evidenceLabel, evidenceUrl } from "./helpers";
import { s } from "./styles";

export function ConventionCard({
  convention: c,
  repo,
  onChange,
}: {
  convention: ConventionCandidate;
  /** Null while the repo list loads: the evidence then renders without a link. */
  repo: { owner: string; name: string; default_branch: string } | null;
  onChange: (patch: ConventionPatch) => void;
}) {
  const t = useTranslations("conventions.card");
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(c.rule);
  const pct = confidencePct(c.confidence);
  const label = evidenceLabel(c);
  const trimmed = draft.trim();
  const canSave = trimmed.length > 0 && trimmed.length <= CONVENTION_LIMITS.rule && trimmed !== c.rule;

  const startEdit = () => {
    setDraft(c.rule);
    setEditing(true);
  };
  const save = () => {
    if (canSave) onChange({ rule: trimmed });
    setEditing(false);
  };
  // Clicking the active button again returns the candidate to pending.
  const toggle = (status: "accepted" | "rejected") => onChange({ status: c.status === status ? "pending" : status });

  return (
    <article style={s.card(c.status)} aria-label={c.rule} data-status={c.status}>
      <div style={s.head}>
        <div style={s.ruleCol}>
          {editing ? (
            <div>
              <Textarea value={draft} onChange={setDraft} rows={3} />
              <div style={s.editRow}>
                <Button kind="primary" size="sm" icon="Check" onClick={save} disabled={!canSave}>
                  {t("save")}
                </Button>
                <Button kind="secondary" size="sm" onClick={() => setEditing(false)}>
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <p style={s.rule} onDoubleClick={startEdit} title={t("edit")}>
              {c.rule}
            </p>
          )}
          <div style={s.tags}>
            {c.category && <Badge color="var(--text-muted)">{c.category}</Badge>}
            {c.status === "accepted" && (
              <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Check">
                {t("accepted")}
              </Badge>
            )}
            {c.status === "rejected" && (
              <Badge color="var(--text-muted)" icon="X">
                {t("rejected")}
              </Badge>
            )}
          </div>
        </div>
        <div style={s.actions}>
          {!editing && (
            <Button kind="ghost" size="sm" icon="Edit" aria-label={t("edit")} onClick={startEdit} />
          )}
          <Button
            kind={c.status === "accepted" ? "primary" : "secondary"}
            size="sm"
            icon="Check"
            aria-pressed={c.status === "accepted"}
            onClick={() => toggle("accepted")}
          >
            {t("accept")}
          </Button>
          <Button
            kind="secondary"
            size="sm"
            icon="X"
            aria-pressed={c.status === "rejected"}
            onClick={() => toggle("rejected")}
          >
            {t("reject")}
          </Button>
        </div>
      </div>

      <div style={s.evidence}>
        <div style={s.evidenceHead}>
          {repo ? (
            <a
              href={evidenceUrl(repo, c)}
              target="_blank"
              rel="noopener noreferrer"
              style={s.evidenceLink}
              aria-label={t("openOnGithub", { path: label })}
            >
              {label} <Icon.ExternalLink size={11} />
            </a>
          ) : (
            <span style={s.evidenceLink}>{label}</span>
          )}
        </div>
        <pre style={s.snippet}>
          <code>{c.evidence_snippet}</code>
        </pre>
      </div>

      <div style={s.confidence}>
        <div style={s.bar}>
          <ProgressBar value={pct} />
        </div>
        <span>{t("confidencePct", { pct })}</span>
      </div>
    </article>
  );
}
