/* PreviewTab — the skill rendered as Markdown, exactly as it is appended to an
   agent's system prompt (heading + description + body). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Markdown } from "@devdigest/ui";
import { renderSkillMarkdown } from "../../../../helpers";
import type { SkillDraft } from "../../helpers";
import { s } from "./styles";

export function PreviewTab({ draft }: { draft: SkillDraft }) {
  const t = useTranslations("skills");
  return (
    <div style={s.wrap}>
      <h2 style={s.h2}>{t("preview.title")}</h2>
      <p style={s.sub}>{t("preview.subtitle")}</p>
      <div style={s.card}>
        <Markdown>{renderSkillMarkdown(draft)}</Markdown>
      </div>
    </div>
  );
}
