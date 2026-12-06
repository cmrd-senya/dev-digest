/* Conventions — /repos/:repoId/conventions (docs/features/conventions-extractor/spec.md).
   Thin page: shell + repo guard; the feature lives in ConventionsWorkspace. */
"use client";

import React from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ConventionsWorkspace } from "./_components/ConventionsWorkspace/ConventionsWorkspace";

export default function ConventionsPage() {
  const t = useTranslations("conventions.page");
  const { repoId } = useParams<{ repoId: string }>();
  const { repos } = useActiveRepo();
  const repo = repos.find((r) => r.id === repoId) ?? null;
  const repoNotFound = useRepoNotFound(repoId);
  const crumb = [{ label: t("crumbLab") }, { label: t("crumbConventions") }];

  return (
    <AppShell crumb={crumb}>
      {repoNotFound ? (
        <RepoNotFound />
      ) : (
        <ConventionsWorkspace repoId={repoId} repo={repo} />
      )}
    </AppShell>
  );
}
