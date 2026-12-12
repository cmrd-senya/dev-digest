/* ConventionsWorkspace — /repos/:repoId/conventions
   (docs/features/conventions-extractor/spec.md). Runs an extraction, lists the
   grounded candidates for accept / reject / edit, and opens the Create skill modal
   with the accepted ones. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { Repo } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useConventions, useExtractConventions, useUpdateConvention } from "@/lib/hooks/conventions";
import { ConventionCard } from "../ConventionCard/ConventionCard";
import { CreateSkillModal } from "../CreateSkillModal/CreateSkillModal";
import { s } from "./styles";

const SKELETON_CARDS = 3;

export function ConventionsWorkspace({ repoId, repo }: { repoId: string; repo: Repo | null }) {
  const t = useTranslations("conventions.page");
  const format = useFormatter();
  const router = useRouter();
  const { data, isLoading, isError, error, refetch } = useConventions(repoId);
  const extract = useExtractConventions(repoId);
  const update = useUpdateConvention(repoId);
  const [modalOpen, setModalOpen] = React.useState(false);

  const candidates = data?.candidates ?? [];
  const acceptedCount = candidates.filter((c) => c.status === "accepted").length;
  const repoName = repo?.full_name ?? t("repoFallback");
  const scanning = extract.isPending;
  const runExtraction = () => extract.mutate();

  const header = (
    <div style={s.header}>
      <div style={s.titleCol}>
        <h1 style={s.h1}>
          {t("headingPrefix")}
          <span style={s.repo}>{repoName}</span>
        </h1>
        <p style={s.subtitle}>
          {data?.last_scan_at
            ? t("scannedSubtitle", {
                count: data.sample_count,
                when: format.relativeTime(new Date(data.last_scan_at)),
              })
            : t("subtitle")}
        </p>
      </div>
      {candidates.length > 0 && (
        <div style={s.actions}>
          <span style={s.count}>{t("acceptedCount", { accepted: acceptedCount, total: candidates.length })}</span>
          <Button kind="secondary" icon="RefreshCw" loading={scanning} disabled={scanning} onClick={runExtraction}>
            {scanning ? t("scanning") : t("rescan")}
          </Button>
          <Button kind="primary" icon="Sparkles" disabled={acceptedCount === 0} onClick={() => setModalOpen(true)}>
            {t("createSkill")}
          </Button>
        </div>
      )}
    </div>
  );

  const extractError = extract.error ? (
    <div role="alert" style={s.error}>
      <div style={s.errorTitle}>{t("extractionFailed")}</div>
      <div>{extract.error instanceof ApiError ? extract.error.message : String(extract.error)}</div>
    </div>
  ) : null;

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div style={s.loading}>
        {Array.from({ length: SKELETON_CARDS }).map((_, i) => (
          <Skeleton key={i} height={140} />
        ))}
      </div>
    );
  } else if (isError) {
    body = (
      <ErrorState
        title={t("loadError")}
        body={error instanceof ApiError ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  } else if (candidates.length === 0) {
    const ran = !!data?.last_scan_at || !!extract.data;
    body = (
      <EmptyState
        icon="ListChecks"
        title={scanning ? t("scanning") : ran ? t("noneFound.title") : t("empty.title")}
        body={scanning ? t("scanningBody") : ran ? t("noneFound.body") : t("empty.body")}
        cta={ran ? t("rescan") : t("empty.cta")}
        onCta={runExtraction}
        ctaLoading={scanning}
      />
    );
  } else {
    body = (
      <div style={s.list}>
        {candidates.map((c) => (
          <ConventionCard
            key={c.id}
            convention={c}
            repo={repo}
            onChange={(patch) => update.mutate({ id: c.id, patch })}
          />
        ))}
      </div>
    );
  }

  return (
    <div style={s.wrap}>
      {header}
      {extractError}
      {extract.data?.run && candidates.length > 0 && (
        <p style={s.runResult}>{t("runResult", extract.data.run)}</p>
      )}
      {body}
      {modalOpen && (
        <CreateSkillModal
          repoName={repoName}
          conventions={candidates}
          onClose={() => setModalOpen(false)}
          onCreated={(id) => {
            setModalOpen(false);
            router.push(`/skills/${id}`);
          }}
        />
      )}
    </div>
  );
}
