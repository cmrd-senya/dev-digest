"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { ReviewFocusItem } from "@devdigest/shared";
import { focusTarget, type FocusContext } from "./helpers";
import { s } from "./styles";

/** "Review focus — read these first": ordered `file:line — reason` links (AC-63, AC-64, AC-71, AC-74, AC-77). */
export function ReviewFocus({ items, ctx }: { items: ReviewFocusItem[]; ctx: FocusContext }) {
  const t = useTranslations("brief");
  return (
    <section style={s.card} aria-label={t("focus.title")}>
      <h3 style={s.cardTitle}>
        <Icon.ListChecks size={14} />
        {t("focus.title")}
        <span style={s.count}>· {t("focus.count", { count: items.length })}</span>
      </h3>
      {items.length === 0 ? (
        <div style={s.muted}>{t("focus.empty")}</div>
      ) : (
        <ol style={s.focusList}>
          {items.map((item, i) => (
            <li key={`${i}:${item.file}:${item.line ?? ""}`} style={s.focusItem}>
              <FocusEntry item={item} ctx={ctx} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function FocusEntry({ item, ctx }: { item: ReviewFocusItem; ctx: FocusContext }) {
  const t = useTranslations("brief");
  const target = focusTarget(item.file, item.line, ctx);
  const location = item.line != null ? `${item.file}:${item.line}` : item.file;
  const content = (
    <>
      <span className="mono" style={s.focusPath} title={item.file}>
        {location}
      </span>
      <span style={s.focusReason}>— {item.reason}</span>
    </>
  );
  if (target.kind === "diff") {
    return (
      <Link href={target.href} replace scroll={false} style={s.focusLink} title={t("focus.openDiff", { file: item.file })}>
        {content}
      </Link>
    );
  }
  if (target.kind === "github") {
    return (
      <a href={target.url} target="_blank" rel="noreferrer" style={s.focusLink} title={t("focus.openGithub", { file: item.file })}>
        {content}
        <Icon.ExternalLink size={12} aria-hidden />
      </a>
    );
  }
  return <span style={s.focusLink}>{content}</span>;
}
