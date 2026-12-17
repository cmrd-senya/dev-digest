/* CategoryBadge — the category chip of a Project Context document
   (specs | docs | insights | other, derived from the path on the server). */
"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { ContextCategory } from "@devdigest/shared";

const COLORS: Record<ContextCategory, { color: string; bg: string }> = {
  specs: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
  docs: { color: "var(--ok)", bg: "var(--ok-bg)" },
  insights: { color: "var(--warn)", bg: "var(--warn-bg)" },
  other: { color: "var(--text-secondary)", bg: "var(--bg-hover)" },
};

export function CategoryBadge({ category }: { category: ContextCategory | null | undefined }) {
  const t = useTranslations("context.category");
  const c = category ?? "other";
  return (
    <Badge color={COLORS[c].color} bg={COLORS[c].bg}>
      {t(c)}
    </Badge>
  );
}
