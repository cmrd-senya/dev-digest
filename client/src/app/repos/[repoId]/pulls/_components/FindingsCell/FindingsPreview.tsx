/* FindingsPreview — hover card for one severity icon in the PR list FINDINGS cell
   (design: FindingsTooltip). Shows only the findings of the hovered level.
   Rendered by FindingsCell into a portal, so it is never clipped by the list
   card. Pure view over the API's preview (capped per severity). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SeverityBadge, CategoryTag, ConfidenceNum, type Category } from "@devdigest/ui";
import type { PrFindingsSummary, Severity } from "@devdigest/shared";
import { lineRange, previewFor, type PreviewPosition } from "./helpers";
import { s } from "./styles";

/** Markdown emphasis / code ticks read as noise in a 2-line clamp. */
function stripMd(text: string): string {
  return text.replace(/\*\*|`/g, "");
}

export function FindingsPreview({
  id,
  summary,
  severity,
  position,
  onMouseEnter,
  onMouseLeave,
}: {
  id: string;
  summary: PrFindingsSummary;
  severity: Severity;
  position: PreviewPosition;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  const t = useTranslations("prReview");
  const items = previewFor(summary, severity);
  const total = summary[severity];
  const hidden = total - items.length;

  return (
    <div
      id={id}
      role="tooltip"
      data-severity={severity}
      style={s.preview(position)}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      // React bubbles portal events to the row (which navigates): stop them here.
      onClick={(e) => e.stopPropagation()}
    >
      <div style={s.header}>
        {t("list.findings.previewTitle", {
          count: total,
          level: t(`list.findings.level.${severity}`),
          runs: summary.runs,
        })}
      </div>
      <div style={s.list}>
        {items.map((f, i) => (
          <div key={f.id} style={s.item(i === items.length - 1)}>
            <div style={s.itemHead}>
              <SeverityBadge severity={f.severity} compact />
              <span style={s.itemTitle}>{f.title}</span>
              <CategoryTag category={f.category as Category} />
            </div>
            <div style={s.itemMeta}>
              <span className="mono" style={s.location}>
                {f.file}:{lineRange(f.start_line, f.end_line)}
              </span>
              <ConfidenceNum value={f.confidence} />
              {f.agent_name && (
                <span style={s.agent}>{t("list.findings.byAgent", { agent: f.agent_name })}</span>
              )}
            </div>
            {f.rationale && <div style={s.rationale}>{stripMd(f.rationale)}</div>}
          </div>
        ))}
      </div>
      {hidden > 0 && <div style={s.more}>{t("list.findings.more", { count: hidden })}</div>}
    </div>
  );
}

export default FindingsPreview;
