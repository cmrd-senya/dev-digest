/* ContextTab — attach the active repo's Markdown docs to this agent, in order
   (specs/project-context/spec.md). Docs inherited from linked, enabled skills
   are listed read-only below. Attachments are per repo: the sidebar repo decides. */
"use client";

import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ContextAttachList } from "@/components/context-attach/ContextAttachList";
import { useAgentContext, useContextDocs, useSetAgentContext } from "@/lib/hooks/context";
import { useActiveRepo } from "@/lib/repo-context";
import { s } from "./styles";

export function ContextTab({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.context");
  const tp = useTranslations("context.page");
  const { repoId } = useActiveRepo();
  const docs = useContextDocs(repoId);
  const ctx = useAgentContext(agent.id, repoId);
  const set = useSetAgentContext(agent.id, repoId ?? "");

  const title = <h2 style={s.h2}>{t("title")}</h2>;
  if (!repoId) {
    return (
      <div style={s.wrap}>
        {title}
        <p style={s.hint}>{t("selectRepo")}</p>
      </div>
    );
  }
  if (docs.isLoading || ctx.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    );
  }
  if (docs.isError || ctx.isError || !docs.data || !ctx.data) {
    return (
      <ErrorState
        body={t("loadError")}
        onRetry={() => {
          void docs.refetch();
          void ctx.refetch();
        }}
      />
    );
  }
  if (!docs.data.cloned) {
    return <EmptyState icon="FileText" title={tp("notClonedTitle")} body={tp("notClonedBody")} />;
  }

  return (
    <div style={s.wrap}>
      {title}
      {agent.strategy === "map-reduce" && (
        <div role="note" style={s.warning}>
          {t("mapReduceWarning")}
        </div>
      )}
      <ContextAttachList
        repoId={repoId}
        docs={docs.data.docs}
        attached={ctx.data.attached}
        inherited={ctx.data.inherited}
        effective={ctx.data.effective}
        saving={set.isPending}
        onSave={(paths) => set.mutate(paths)}
      />
    </div>
  );
}
