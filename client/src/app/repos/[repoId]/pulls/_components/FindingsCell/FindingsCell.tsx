/* FindingsCell — PR list FINDINGS column: SEV icon + count per level, summed over
   the latest run of each agent (computed by the API). Each icon is its own hover /
   focus target: hovering WARNING opens a FindingsPreview with only the warnings,
   hovering CRITICAL only the criticals. The preview renders in a portal (the list
   card clips overflow). Data ships with the list response: hovering sends no request. */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Icon, SEV } from "@devdigest/ui";
import type { PrFindingsSummary, Severity } from "@devdigest/shared";
import { CLOSE_DELAY_MS } from "./constants";
import { placePreview, severityEntries, type PreviewPosition } from "./helpers";
import { FindingsPreview } from "./FindingsPreview";
import { s } from "./styles";

type Open = { severity: Severity; position: PreviewPosition };

export function FindingsCell({ summary }: { summary: PrFindingsSummary | null | undefined }) {
  const t = useTranslations("prReview");
  const previewId = React.useId();
  const closeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);

  const cancelClose = React.useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);

  /** Open (or switch) the preview to `severity`, anchored under its icon. */
  const show = React.useCallback(
    (severity: Severity, anchor: HTMLElement) => {
      cancelClose();
      const position = placePreview(anchor.getBoundingClientRect(), {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      setOpen({ severity, position });
    },
    [cancelClose],
  );

  const close = React.useCallback(() => {
    cancelClose();
    setOpen(null);
  }, [cancelClose]);

  const scheduleClose = React.useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(null), CLOSE_DELAY_MS);
  }, [cancelClose]);

  // A fixed-position card would drift from its icon: close on scroll / resize / Esc.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Scrolling inside the preview itself must not close it.
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && document.getElementById(previewId)?.contains(target)) return;
      close();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, close, previewId]);

  React.useEffect(() => cancelClose, [cancelClose]);

  const entries = severityEntries(summary);
  if (!summary || entries.length === 0) {
    return (
      <span style={s.muted} aria-label={t("list.findings.none")}>
        —
      </span>
    );
  }

  return (
    <>
      <div
        role="group"
        aria-label={t("list.findings.cellLabel")}
        data-testid="findings-cell"
        style={s.cell}
        // The row navigates on click; the cell is a hover target only.
        onClick={(e) => e.stopPropagation()}
      >
        {entries.map(([sev, n]) => {
          const I = Icon[SEV[sev].icon];
          const active = open?.severity === sev;
          return (
            <span
              key={sev}
              tabIndex={0}
              data-severity={sev}
              aria-label={t("list.findings.levelLabel", {
                count: n,
                level: t(`list.findings.level.${sev}`),
              })}
              aria-describedby={active ? previewId : undefined}
              style={s.count(sev, active)}
              onMouseEnter={(e) => show(sev, e.currentTarget)}
              onMouseLeave={scheduleClose}
              onFocus={(e) => show(sev, e.currentTarget)}
              onBlur={scheduleClose}
            >
              <I size={12} />
              <span className="tnum">{n}</span>
            </span>
          );
        })}
      </div>
      {open &&
        createPortal(
          <FindingsPreview
            id={previewId}
            summary={summary}
            severity={open.severity}
            position={open.position}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          />,
          document.body,
        )}
    </>
  );
}

export default FindingsCell;
