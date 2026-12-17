/* DocPreview — one Project Context document rendered read-only with the UI
   kit Markdown (no raw HTML, images shown as text). Used by the Project
   Context page and the Preview modal of the agent / skill Context tabs. */
"use client";

import { useTranslations } from "next-intl";
import { ErrorState, Markdown, Skeleton } from "@devdigest/ui";
import type { SpecFile } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useContextFile } from "@/lib/hooks/context";
import { CategoryBadge } from "../context-attach/CategoryBadge";
import { s } from "./styles";

export function DocPreview({ repoId, path, doc }: { repoId: string; path: string; doc?: SpecFile }) {
  const t = useTranslations("context.preview");
  const file = useContextFile(repoId, path);
  const tokens = doc?.tokens ?? file.data?.tokens;
  const names = doc?.used_by_agent_names ?? [];

  let body: React.ReactNode;
  if (file.isLoading) {
    body = (
      <div style={s.loading}>
        <Skeleton height={16} width="60%" />
        <Skeleton height={14} />
        <Skeleton height={14} />
      </div>
    );
  } else if (file.isError && file.error instanceof ApiError && file.error.status === 404) {
    body = (
      <div role="alert" style={s.notFound}>
        <div style={s.notFoundTitle}>{t("notFound")}</div>
        <div>{t("notFoundBody")}</div>
      </div>
    );
  } else if (file.isError) {
    body = <ErrorState body={t("loadError")} onRetry={() => void file.refetch()} />;
  } else {
    body = (
      <div style={s.body}>
        <Markdown>{file.data?.content ?? ""}</Markdown>
      </div>
    );
  }

  return (
    <section style={s.wrap} aria-label={path}>
      <header style={s.header}>
        <span style={s.path} title={path}>
          {path}
        </span>
        <CategoryBadge category={doc?.category ?? file.data?.category} />
        {tokens != null && <span style={s.meta}>{t("tokens", { tokens })}</span>}
        {doc?.used_by_agents != null && (
          <span style={s.meta} title={names.join(", ")}>
            {t("usedBy", { count: doc.used_by_agents })}
          </span>
        )}
      </header>
      {body}
    </section>
  );
}
