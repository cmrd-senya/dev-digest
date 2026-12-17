"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@devdigest/ui";
import { s } from "./styles";

/** Banner + two cards placeholder while the first brief is generated (AC-52). */
export function BriefSkeleton() {
  const t = useTranslations("brief");
  return (
    <div role="progressbar" aria-busy="true" aria-label={t("generating")} style={s.section}>
      <div style={s.banner}>
        <Skeleton height={16} width="80%" />
        <Skeleton height={16} width="60%" />
        <Skeleton height={12} width={220} />
      </div>
      <div style={s.grid}>
        <div style={s.card}>
          <Skeleton height={12} width={120} />
          <Skeleton height={40} />
        </div>
        <div style={s.card}>
          <Skeleton height={12} width={120} />
          <Skeleton height={40} />
        </div>
      </div>
    </div>
  );
}
