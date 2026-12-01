/* SeverityCounters — "N CRITICAL · N WARNING · N SUGGESTION" row above a run's
   finding list. Each counter toggles a severity filter; the active one is
   highlighted with its SEV color and the others are dimmed. Pure view: counts
   and the active level come from FindingsPanel. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SEV } from "@devdigest/ui";
import type { Severity } from "@devdigest/shared";
import { SEVERITY_LEVELS } from "../constants";
import { s } from "./styles";

export function SeverityCounters({
  counts,
  active,
  onToggle,
}: {
  counts: Record<Severity, number>;
  active: Severity | null;
  onToggle: (sev: Severity) => void;
}) {
  const t = useTranslations("prReview");

  return (
    <div style={s.row} role="group" aria-label={t("panel.severity.groupLabel")}>
      {SEVERITY_LEVELS.map((sev, i) => {
        const I = Icon[SEV[sev].icon];
        const isActive = active === sev;
        const label = t(`panel.severity.${sev}`);
        const hint = isActive
          ? t("panel.severity.clearFilter", { level: label })
          : t("panel.severity.filterBy", { level: label });
        return (
          <React.Fragment key={sev}>
            {i > 0 && (
              <span style={s.separator} aria-hidden>
                ·
              </span>
            )}
            <button
              type="button"
              aria-pressed={isActive}
              aria-label={hint}
              title={hint}
              data-severity={sev}
              onClick={() => onToggle(sev)}
              style={{
                ...s.counter(sev),
                ...(isActive ? s.active(sev) : null),
                ...(active && !isActive ? s.dimmed : null),
              }}
            >
              <I size={12.5} />
              <span className="tnum">{counts[sev]}</span>
              {label}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default SeverityCounters;
