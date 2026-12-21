"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { IntentSource, PrIntentRecord } from "@devdigest/shared";
import { useDeriveIntent, usePrIntent } from "@/lib/hooks/intent";
import { CONFIDENCE_TONE } from "./constants";
import { shortSha, sourceCounts, usageTooltip } from "./helpers";
import { s } from "./styles";

interface IntentCardProps {
  prId: string;
  /** Rendered under a divider in the same card (Risk areas of the brief, AC-72). */
  footer?: React.ReactNode;
}

/**
 * Intent card of the Overview tab (specs/intent-layer/spec.md, SPEC-06,
 * AC-69 … AC-89): the derived goal of the PR, in / out of scope, confidence,
 * staleness and sources, independent of PR Brief. Every text is plain React
 * text (AC-87).
 */
export function IntentCard({ prId, footer }: IntentCardProps) {
  const t = useTranslations("intent");
  const query = usePrIntent(prId);
  const derive = useDeriveIntent(prId);
  const intent = query.data?.intent ?? null;
  const pending = derive.isPending;
  const run = () => derive.mutate();

  return (
    <section aria-label={t("title")} style={s.card}>
      <div style={s.header}>
        <h3 style={s.title}>
          <Icon.Target size={14} aria-hidden />
          {t("title")}
        </h3>
        {intent && (
          <div style={s.headerRight}>
            <ConfidenceBadge intent={intent} />
            {query.data?.stale && <StaleBadge sha={intent.head_sha} />}
            <Button
              kind="ghost"
              size="sm"
              icon="RefreshCw"
              aria-label={t("rederive")}
              title={usageTooltip(intent, t)}
              loading={pending}
              disabled={pending}
              onClick={run}
            />
          </div>
        )}
      </div>

      {query.isLoading && <Skeleton height={60} />}
      {query.isError && (
        <ErrorState
          title={t("loadError")}
          body={query.error instanceof Error ? query.error.message : undefined}
          onRetry={() => query.refetch()}
        />
      )}
      {derive.isError && (
        <div role="note" aria-label={t("deriveError", { message: derive.error.message })} style={s.error}>
          <span style={s.errorText}>{t("deriveError", { message: derive.error.message })}</span>
          <Button size="sm" kind="ghost" onClick={run} disabled={pending} loading={pending}>
            {t("retry")}
          </Button>
        </div>
      )}

      {query.data && !intent && !pending && (
        <div style={s.emptyRow}>
          <p style={s.empty}>{t("empty.body")}</p>
          <Button kind="primary" size="sm" icon="Target" onClick={run}>
            {t("derive")}
          </Button>
        </div>
      )}
      {query.data && !intent && pending && (
        <div style={s.skeleton} aria-label={t("deriving")}>
          <Button kind="primary" size="sm" loading disabled>
            {t("deriving")}
          </Button>
          <Skeleton height={16} />
          <Skeleton height={48} />
        </div>
      )}

      {intent && <IntentBody intent={intent} />}

      {footer && (
        <>
          <hr style={s.divider} />
          {footer}
        </>
      )}
    </section>
  );
}

function ConfidenceBadge({ intent }: { intent: PrIntentRecord }) {
  const t = useTranslations("intent");
  const tone = CONFIDENCE_TONE[intent.confidence];
  const level = t(`confidence.${intent.confidence}`);
  return (
    <span aria-label={t("confidence.label", { level })}>
      <Badge color={tone.color} bg={tone.bg}>
        {level}
      </Badge>
    </span>
  );
}

function StaleBadge({ sha }: { sha: string | null }) {
  const t = useTranslations("intent");
  const tooltip = t("stale.tooltip", { sha: shortSha(sha) ?? t("stale.unknownSha") });
  return (
    <span title={tooltip} aria-label={tooltip}>
      <Badge color="var(--stale)" bg="var(--bg-hover)" icon="Clock">
        {t("stale.badge")}
      </Badge>
    </span>
  );
}

function IntentBody({ intent }: { intent: PrIntentRecord }) {
  const t = useTranslations("intent");
  return (
    <>
      <p style={s.summary}>{t("summary", { text: intent.summary })}</p>
      <div style={s.columns}>
        <ScopeColumn heading={t("inScope")} style={s.inHeading} items={intent.in_scope} />
        <ScopeColumn heading={t("outOfScope")} style={s.outHeading} items={intent.out_of_scope} />
      </div>
      <Sources sources={intent.sources} missing={intent.missing_context} />
    </>
  );
}

function ScopeColumn({ heading, style, items }: { heading: string; style: React.CSSProperties; items: string[] }) {
  const t = useTranslations("intent");
  return (
    <div style={s.column}>
      <div style={style}>{heading}</div>
      {items.length === 0 ? (
        <div style={s.none}>{t("none")}</div>
      ) : (
        <ul style={s.list}>
          {items.map((x, i) => (
            <li key={`${i}:${x}`}>{x}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Sources({ sources, missing }: { sources: IntentSource[]; missing: string[] }) {
  const t = useTranslations("intent");
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const counts = sourceCounts(sources);
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;
  return (
    <div>
      <button
        type="button"
        style={s.sourcesToggle}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Chevron size={13} aria-hidden />
        {t("sources.summary", counts)}
      </button>
      {open && (
        <div id={id} style={s.sourcesPanel}>
          <ul style={s.sourcesList}>
            {sources.map((src, i) => (
              <li key={`${i}:${src.kind}:${src.ref}`} style={s.sourceRow}>
                <span style={s.sourceKind}>{t(`sources.kind.${src.kind}`)}</span>
                <span className="mono" style={s.sourceRef} title={src.ref}>
                  {src.ref}
                </span>
                <span style={s.sourceStatus}>
                  {t(`sources.status.${src.status}`)}
                  {src.reason ? ` · ${src.reason}` : ""}
                </span>
              </li>
            ))}
          </ul>
          {missing.length > 0 && <p style={s.missing}>{t("sources.missing", { items: missing.join("; ") })}</p>}
        </div>
      )}
    </div>
  );
}
