"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { Intent } from "@devdigest/shared";
import { s } from "./styles";

/** Intent, in scope, out of scope (AC-57). Rendered only when the brief has an intent. */
export function IntentCard({ intent }: { intent: Intent }) {
  const t = useTranslations("brief");
  return (
    <section style={s.card} aria-label={t("block.intent")}>
      <h3 style={s.cardTitle}>
        <Icon.Target size={14} />
        {t("block.intent")}
      </h3>
      <p style={s.intentText}>{intent.intent}</p>
      {intent.in_scope.length > 0 && (
        <div>
          <div style={s.scopeLabel}>{t("intent.inScope")}</div>
          <ul style={s.scopeList}>
            {intent.in_scope.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {intent.out_of_scope.length > 0 && (
        <div>
          <div style={s.scopeLabel}>{t("intent.outOfScope")}</div>
          <ul style={s.scopeList}>
            {intent.out_of_scope.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
