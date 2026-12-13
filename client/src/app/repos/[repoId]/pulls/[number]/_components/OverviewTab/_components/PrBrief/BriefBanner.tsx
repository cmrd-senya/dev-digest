"use client";

import React from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge, Button } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { VerdictBanner } from "../../../VerdictBanner/VerdictBanner";
import { formatTokenPair, formatUsd } from "@/app/repos/[repoId]/pulls/_components/RunCostBadge/helpers";
import { missingLabelKeys, type ReviewHeadline } from "./helpers";
import { s } from "./styles";

interface BriefBannerProps {
  brief: PrBriefRecord;
  /** The PR has commits newer than `brief.head_sha` (AC-65). */
  stale: boolean;
  pending: boolean;
  onRefresh: () => void;
  /** Verdict / score of the PR's latest reviews; null when there are none (AC-68). */
  headline: ReviewHeadline | null;
}

/**
 * Summary, refresh, "generated <time> · <model>", missing sources (AC-55, AC-56),
 * stale badge + Regenerate (AC-65), dropped note (AC-66), cost and tokens (AC-67).
 */
export function BriefBanner({ brief, stale, pending, onRefresh, headline }: BriefBannerProps) {
  const t = useTranslations("brief");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const missing = missingLabelKeys(brief.missing_sources).map((k) => t(k));
  const dropped = brief.dropped ? brief.dropped.risks + brief.dropped.review_focus : 0;

  return (
    <div style={s.banner}>
      <div style={s.bannerTop}>
        {/* Model text is rendered as a plain React text node (AC-70). */}
        {headline ? (
          <div style={s.verdict}>
            <VerdictBanner
              verdict={headline.verdict}
              score={headline.score}
              findingsCount={headline.findingsCount}
              blockers={headline.blockers}
              summary={brief.summary}
            />
          </div>
        ) : (
          <p style={s.summary}>{brief.summary}</p>
        )}
        <Button size="sm" kind="ghost" icon="RefreshCw" loading={pending} disabled={pending} onClick={onRefresh}>
          {t("refresh")}
        </Button>
      </div>
      <div style={s.meta}>
        <span>{t("generated", { time: format.relativeTime(new Date(brief.generated_at), now), model: brief.model })}</span>
        {brief.usage && (
          <span className="tnum">
            {t("usage", {
              cost: formatUsd(brief.usage.cost_usd),
              tokens: formatTokenPair(brief.usage.tokens_in, brief.usage.tokens_out),
            })}
          </span>
        )}
      </div>
      {stale && (
        <div style={s.stale}>
          <Badge icon="GitCommit" color="var(--warn)" bg="var(--warn-bg)">
            {t("stale.badge", { sha: brief.head_sha.slice(0, 7) })}
          </Badge>
          <Button size="sm" kind="secondary" icon="RefreshCw" loading={pending} disabled={pending} onClick={onRefresh}>
            {t("stale.regenerate")}
          </Button>
        </div>
      )}
      {missing.length > 0 && <div style={s.missing}>{t("missing.label", { sources: missing.join(", ") })}</div>}
      {dropped > 0 && <div style={s.muted}>{t("dropped", { count: dropped })}</div>}
    </div>
  );
}
