"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { SEVERITY_TONE } from "./constants";
import { focusTarget, riskIcon, type FocusContext } from "./helpers";
import { s } from "./styles";

/**
 * Risk areas card: icon by kind, color by severity, title and first file
 * (AC-58 … AC-60); a row expands to its explanation (AC-61) and the file opens
 * like a Review focus item (AC-76). `embedded` drops the card frame when it
 * sits inside another card.
 */
export function RiskAreas({ risks, ctx, embedded }: { risks: Risk[]; ctx: FocusContext; embedded?: boolean }) {
  const t = useTranslations("brief");
  // Embedded under the Intent card (SPEC-06 AC-72): no card of its own.
  return (
    <section style={embedded ? s.embedded : s.card} aria-label={t("block.risks")}>
      <h3 style={s.cardTitle}>
        <Icon.AlertTriangle size={14} />
        {t("block.risks")}
      </h3>
      {risks.length === 0 ? (
        <div style={s.muted}>{t("noRisks")}</div>
      ) : (
        <ul style={s.riskList}>
          {risks.map((r, i) => (
            <RiskRow key={`${i}:${r.title}`} id={`brief-risk-${i}`} risk={r} ctx={ctx} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RiskRow({ id, risk, ctx }: { id: string; risk: Risk; ctx: FocusContext }) {
  const t = useTranslations("brief");
  const [open, setOpen] = React.useState(false);
  const I = Icon[riskIcon(risk.kind)];
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;
  const file = risk.file_refs[0];
  return (
    <li style={s.riskRow}>
      <I size={15} style={{ ...s.riskIcon, color: SEVERITY_TONE[risk.severity] }} aria-hidden />
      <div style={s.riskMain}>
        <button
          type="button"
          style={s.riskTitleButton}
          aria-expanded={open}
          aria-controls={id}
          title={t("risks.expand", { title: risk.title })}
          onClick={() => setOpen((o) => !o)}
        >
          <Chevron size={13} aria-hidden />
          <span>
            <span style={s.srOnly}>{t(`risks.severity.${risk.severity}`)}: </span>
            {risk.title}
          </span>
        </button>
        {file && <RiskFile file={file} ctx={ctx} />}
        {open && (
          <p id={id} style={s.explanation}>
            {risk.explanation}
          </p>
        )}
      </div>
    </li>
  );
}

function RiskFile({ file, ctx }: { file: string; ctx: FocusContext }) {
  const t = useTranslations("brief");
  const target = focusTarget(file, null, ctx);
  if (target.kind === "diff") {
    return (
      <Link href={target.href} replace scroll={false} className="mono" style={s.pathLink} title={file} aria-label={t("risks.openFile", { file })}>
        {file}
      </Link>
    );
  }
  if (target.kind === "github") {
    return (
      <a href={target.url} target="_blank" rel="noreferrer" className="mono" style={s.pathLink} title={file}>
        {file}
      </a>
    );
  }
  return (
    <span className="mono" style={s.path} title={file}>
      {file}
    </span>
  );
}
