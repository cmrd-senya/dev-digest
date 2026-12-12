/* BodyEditor — Markdown body editor with a line-number gutter and a header
   showing the file name, an "unsaved" marker and the estimated token count. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import { estimateTokens } from "../../helpers";
import { s } from "./styles";

export function BodyEditor({
  fileName,
  value,
  onChange,
  dirty,
  maxLength,
}: {
  fileName: string;
  value: string;
  onChange: (v: string) => void;
  dirty: boolean;
  maxLength: number;
}) {
  const t = useTranslations("skills");
  const gutterRef = React.useRef<HTMLDivElement>(null);
  const lines = Math.max(1, value.split("\n").length);
  return (
    <div style={s.frame}>
      <div style={s.header}>
        <Icon.FileText size={13} style={s.headerIcon} />
        <span className="mono" style={s.fileName}>
          {fileName}
        </span>
        {dirty && <Badge color="var(--text-muted)">{t("config.unsaved")}</Badge>}
        <span className="mono" style={s.tokens}>
          {t("config.tokens", { count: estimateTokens(value) })}
        </span>
      </div>
      <div style={s.editorRow}>
        <div ref={gutterRef} aria-hidden style={s.gutter}>
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          aria-label={t("config.body")}
          value={value}
          maxLength={maxLength}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          className="mono"
          style={s.textarea}
        />
      </div>
    </div>
  );
}
