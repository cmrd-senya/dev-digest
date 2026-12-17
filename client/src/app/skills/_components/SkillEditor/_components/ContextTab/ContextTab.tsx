/* ContextTab — attach the active repo's Markdown docs to this skill, in order
   (specs/project-context/spec.md AC-16, AC-26, AC-27). Every agent that links
   the (enabled) skill inherits them. Saving does not create a skill version. */
"use client";

import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { SkillListItem } from "@devdigest/shared";
import { ContextAttachList } from "@/components/context-attach/ContextAttachList";
import { useContextDocs, useSetSkillContext, useSkillContext } from "@/lib/hooks/context";
import { useActiveRepo } from "@/lib/repo-context";
import { s } from "./styles";

/** The prompt heading the attached docs are sent under (reviewer-core). */
const PROMPT_HEADING = "## Project context";

export function ContextTab({ skill }: { skill: SkillListItem }) {
  const t = useTranslations("skills.context");
  const tp = useTranslations("context.page");
  const { repoId } = useActiveRepo();
  const docs = useContextDocs(repoId);
  const ctx = useSkillContext(skill.id, repoId);
  const set = useSetSkillContext(skill.id, repoId ?? "");

  const header = (
    <div style={s.header}>
      <h2 style={s.h2}>{t("title")}</h2>
      <span style={s.usedBy}>{t("usedBy", { count: skill.linked_agents })}</span>
    </div>
  );
  if (!repoId) {
    return (
      <div style={s.wrap}>
        {header}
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
      {header}
      <ContextAttachList
        repoId={repoId}
        docs={docs.data.docs}
        attached={ctx.data.attached}
        effective={ctx.data.effective}
        saving={set.isPending}
        onSave={(paths) => set.mutate(paths)}
      />
      <div style={s.label}>{t("serializesAs")}</div>
      <pre data-testid="context-serialized" style={s.serialized}>
        {[PROMPT_HEADING, ...ctx.data.attached].join("\n")}
      </pre>
    </div>
  );
}
