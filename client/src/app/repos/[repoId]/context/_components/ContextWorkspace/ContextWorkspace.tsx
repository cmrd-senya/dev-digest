/* ContextWorkspace — /repos/:repoId/context (specs/project-context/spec.md).
   A read-only browser of the repo's Markdown documents: tree on the left,
   rendered preview on the right. No edit / create / upload / delete (AC-9). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Repo } from "@devdigest/shared";
import { useContextDocs } from "@/lib/hooks/context";
import { DocPreview } from "@/components/context-doc-preview/DocPreview";
import { DocTree } from "../DocTree/DocTree";
import { s } from "./styles";

export function ContextWorkspace({ repoId, repo }: { repoId: string; repo: Repo | null }) {
  const t = useTranslations("context.page");
  const { data, isLoading, isError, isFetching, refetch } = useContextDocs(repoId);
  const [selected, setSelected] = React.useState<string | null>(null);

  const header = (
    <div style={s.header}>
      <div style={s.titleCol}>
        <h1 style={s.h1}>
          {t("headingPrefix")}
          <span style={s.repo}>{repo?.full_name ?? t("repoFallback")}</span>
        </h1>
        <p style={s.subtitle}>{t("subtitle")}</p>
      </div>
      <Button kind="secondary" icon="RefreshCw" loading={isFetching} onClick={() => void refetch()}>
        {t("refresh")}
      </Button>
    </div>
  );

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div style={s.loading}>
        <Skeleton height={36} />
        <Skeleton height={240} />
      </div>
    );
  } else if (isError || !data) {
    body = <ErrorState body={t("loadError")} onRetry={() => void refetch()} />;
  } else if (!data.cloned) {
    body = <EmptyState icon="FileText" title={t("notClonedTitle")} body={t("notClonedBody")} />;
  } else {
    const docs = data.docs;
    const selectedDoc = docs.find((d) => d.path === selected);
    body = (
      <>
        {data.missing.length > 0 && (
          <div role="note" aria-label={t("missingNotice", { count: data.missing.length })} style={s.missing}>
            <div style={s.missingTitle}>{t("missingNotice", { count: data.missing.length })}</div>
            <div>{t("missingBody")}</div>
            <ul style={s.missingList}>
              {data.missing.map((m) => (
                <li key={`${m.owner_kind}:${m.owner_id}:${m.path}`}>
                  <span style={s.missingPath}>{m.path}</span> — {m.owner_name} (
                  {m.owner_kind === "agent" ? t("ownerAgent") : t("ownerSkill")})
                </li>
              ))}
            </ul>
          </div>
        )}
        {docs.length === 0 ? (
          <EmptyState icon="FileText" title={t("noDocsTitle")} body={t("noDocsBody")} />
        ) : (
          <>
            {data.truncated && <p style={s.note}>{t("truncated")}</p>}
            <div style={s.split}>
              <div style={s.pane}>
                <DocTree docs={docs} selected={selected} onSelect={setSelected} label={t("treeLabel")} />
              </div>
              <div style={s.preview}>
                {selected ? (
                  <DocPreview key={selected} repoId={repoId} path={selected} doc={selectedDoc} />
                ) : (
                  <p style={s.hint}>{t("selectHint")}</p>
                )}
              </div>
            </div>
            <p style={s.footer}>{t("footer", { count: docs.length, tokens: data.total_tokens })}</p>
          </>
        )}
      </>
    );
  }

  return (
    <div style={s.wrap}>
      {header}
      {body}
    </div>
  );
}
