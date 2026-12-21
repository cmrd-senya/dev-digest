"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrFile, ReviewRecord } from "@devdigest/shared";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { usePrBlast } from "@/lib/hooks/blast";
import { BlastRadius } from "../BlastRadius/BlastRadius";
import { BriefBanner } from "./BriefBanner";
import { BriefSkeleton } from "./BriefSkeleton";
import { IntentCard } from "../IntentCard/IntentCard";
import { RiskAreas } from "./RiskAreas";
import { ReviewFocus } from "./ReviewFocus";
import { reviewHeadline, type FocusContext } from "./helpers";
import { s } from "./styles";

interface PrBriefProps {
  prId: string;
  repoId: string;
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
  headSha: string;
  /** This PR's changed files: decides diff link vs GitHub link (Q12). */
  files: PrFile[];
  /** The PR's reviews, newest first (verdict headline, AC-68). */
  reviews?: ReviewRecord[];
}

/**
 * PR Brief section of the Overview tab (specs/pr-brief/spec.md): banner, then a
 * grid with the Intent card (SPEC-06, its own data) and, when a brief exists,
 * the brief's Risk areas under it, next to the unchanged Blast radius; then
 * Review focus. The brief's own intent snapshot is not rendered (AC-73).
 */
export function PrBrief({ prId, repoId, repoFullName, headSha, files, reviews = [] }: PrBriefProps) {
  const t = useTranslations("brief");
  const query = usePrBrief(prId);
  const generate = useGenerateBrief(prId);
  // Shares its cache with <BlastRadius>; only `source_ref` is read here.
  const blast = usePrBlast(prId);
  const pathname = usePathname() ?? "";
  const brief = query.data?.brief ?? null;
  const pending = generate.isPending;
  const run = () => generate.mutate();

  const prFilePaths = React.useMemo(() => new Set(files.map((f) => f.path)), [files]);
  const ctx: FocusContext = {
    prFilePaths,
    pathname,
    repoFullName,
    blastRef: blast.data?.source_ref ?? headSha,
  };
  const headline = React.useMemo(() => reviewHeadline(reviews), [reviews]);
  const blastBlock = <BlastRadius prId={prId} repoId={repoId} repoFullName={repoFullName} headSha={headSha} />;

  return (
    <>
      <section aria-label={t("title")} style={s.section}>
        <SectionLabel icon="Sparkles">{t("title")}</SectionLabel>
        {query.isLoading && <Skeleton height={90} />}
        {query.isError && (
          <ErrorState
            title={t("loadError")}
            body={query.error instanceof Error ? query.error.message : undefined}
            onRetry={() => query.refetch()}
          />
        )}
        {generate.isError && (
          <div role="note" aria-label={t("generateError", { message: generate.error.message })} style={s.error}>
            <span style={s.errorText}>{t("generateError", { message: generate.error.message })}</span>
            <Button size="sm" kind="ghost" onClick={run} disabled={pending} loading={pending}>
              {t("retry")}
            </Button>
          </div>
        )}
        {query.data && !brief && (
          <div style={s.empty}>
            <div style={s.emptyTitle}>{t("empty.title")}</div>
            <div style={s.emptyBody}>{t("empty.body")}</div>
            <Button kind="primary" size="sm" icon="Sparkles" loading={pending} disabled={pending} onClick={run}>
              {pending ? t("generating") : t("generate")}
            </Button>
          </div>
        )}
        {pending && !brief && <BriefSkeleton />}
        {brief && (
          <BriefBanner
            brief={brief}
            stale={query.data?.stale ?? false}
            pending={pending}
            onRefresh={run}
            headline={headline}
          />
        )}
      </section>

      <div style={s.grid}>
        <div style={s.column}>
          <IntentCard prId={prId} footer={brief ? <RiskAreas risks={brief.risks} ctx={ctx} embedded /> : undefined} />
        </div>
        <div style={s.column}>{blastBlock}</div>
      </div>

      {brief && <ReviewFocus items={brief.review_focus} ctx={ctx} />}
    </>
  );
}
