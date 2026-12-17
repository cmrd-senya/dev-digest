/* Project Context — /repos/:repoId/context (specs/project-context/spec.md).
   Thin page: shell + repo guard; the feature lives in ContextWorkspace. */
"use client";

import React from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ContextWorkspace } from "./_components/ContextWorkspace/ContextWorkspace";

export default function ProjectContextPage() {
  const t = useTranslations("context.page");
  const { repoId } = useParams<{ repoId: string }>();
  const { repos } = useActiveRepo();
  const repo = repos.find((r) => r.id === repoId) ?? null;
  const repoNotFound = useRepoNotFound(repoId);
  const crumb = [{ label: t("crumbLab") }, { label: t("crumbContext") }];

  return (
    <AppShell crumb={crumb}>
      {repoNotFound ? <RepoNotFound /> : <ContextWorkspace key={repoId} repoId={repoId} repo={repo} />}
    </AppShell>
  );
}
