"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, ErrorState, Icon, MonoLink, SectionLabel, Skeleton, type IconName } from "@devdigest/ui";
import type { BlastRadiusReport, DownstreamImpact } from "@devdigest/shared";
import { usePrBlast } from "@/lib/hooks/blast";
import { callerHref, initiallyExpanded, symbolLabel, symbolsWithoutCallers, unattributedEndpoints } from "./helpers";
import { ResyncButton } from "./ResyncButton";
import { RESYNCABLE_REASONS } from "./constants";
import { s } from "./styles";

interface BlastRadiusProps {
  prId: string;
  repoId: string;
  /** "owner/repo"; null until the repo is loaded (links are then plain text). */
  repoFullName: string | null;
  /** Fallback link ref when the server does not know the indexed commit. */
  headSha: string;
}

/** Blast radius block on the PR Overview tab (docs/features/blast-radius/spec.md R4). */
export function BlastRadius({ prId, repoId, repoFullName, headSha }: BlastRadiusProps) {
  const t = useTranslations("blast");
  const { data, isLoading, isError, refetch } = usePrBlast(prId);

  return (
    <section aria-label={t("title")}>
      <SectionLabel icon="Target">{t("title")}</SectionLabel>
      <div style={s.card}>
        {isLoading && (
          <>
            <Skeleton height={18} width={360} />
            <Skeleton height={80} />
          </>
        )}
        {isError && <ErrorState title={t("error")} onRetry={() => refetch()} />}
        {data && (
          <BlastBody
            // Remount after a refetch at a new commit so the default expansion is recomputed.
            key={data.source_ref ?? ""}
            report={data}
            prId={prId}
            repoId={repoId}
            repoFullName={repoFullName}
            linkRef={data.source_ref ?? headSha}
          />
        )}
      </div>
    </section>
  );
}

interface BodyProps {
  report: BlastRadiusReport;
  prId: string;
  repoId: string;
  repoFullName: string | null;
  linkRef: string;
}

function BlastBody({ report, prId, repoId, repoFullName, linkRef }: BodyProps) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(() => initiallyExpanded(report));
  const toggle = (symbol: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  const other = unattributedEndpoints(report);
  const uncalled = symbolsWithoutCallers(report);

  return (
    <>
      <div style={s.stats} aria-label={report.summary}>
        <Stat icon="Code" value={report.stats.symbols} label={t("stat.symbols")} />
        <Stat icon="CornerDownRight" value={report.stats.callers} label={t("stat.callers")} />
        <Stat icon="Globe" value={report.stats.endpoints} label={t("stat.endpoints")} />
        <Stat icon="Clock" value={report.stats.crons} label={t("stat.crons")} />
      </div>

      {report.degraded && report.reason && (
        <div style={s.degraded} role="status">
          <Badge icon="AlertTriangle" color="var(--warn)" bg="transparent" style={{ padding: 0 }}>
            {t("degraded.badge")}
          </Badge>
          <span style={s.degradedText}>{t(`degraded.reason.${report.reason}`)}</span>
          {RESYNCABLE_REASONS.has(report.reason) && <ResyncButton repoId={repoId} prId={prId} />}
        </div>
      )}

      {report.downstream.length > 0 && (
        <div style={s.list}>
          {report.downstream.map((d) => (
            <SymbolRow
              key={d.symbol}
              impact={d}
              label={symbolLabel(report, d.symbol)}
              open={open.has(d.symbol)}
              onToggle={() => toggle(d.symbol)}
              repoFullName={repoFullName}
              linkRef={linkRef}
            />
          ))}
        </div>
      )}

      {other.length > 0 && (
        <div>
          <div style={s.otherLabel}>{t("otherEndpoints")}</div>
          <ChipList items={other} kind="endpoint" label={t("otherEndpoints")} />
        </div>
      )}

      {report.stats.symbols === 0 ? (
        <div style={s.muted}>{report.changed_files === 0 ? t("noFiles") : t("noSymbols")}</div>
      ) : (
        uncalled > 0 && <div style={s.muted}>{t("noDownstream", { count: uncalled })}</div>
      )}
    </>
  );
}

function Stat({ icon, value, label }: { icon: IconName; value: number; label: string }) {
  const I = Icon[icon];
  return (
    <span style={s.stat}>
      <I size={14} style={s.statIcon} />
      <span className="tnum" style={s.statNum}>
        {value}
      </span>
      {label}
    </span>
  );
}

interface SymbolRowProps {
  impact: DownstreamImpact;
  label: string;
  open: boolean;
  onToggle: () => void;
  repoFullName: string | null;
  linkRef: string;
}

function SymbolRow({ impact, label, open, onToggle, repoFullName, linkRef }: SymbolRowProps) {
  const t = useTranslations("blast");
  const Chevron = open ? Icon.ChevronDown : Icon.ChevronRight;
  const bodyId = `blast-${impact.symbol}`;
  return (
    <div>
      <button
        type="button"
        style={s.symbolHeader}
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={t("toggle", { symbol: impact.symbol })}
        onClick={onToggle}
      >
        <Chevron size={14} style={s.chevron} />
        <Icon.Code size={14} style={s.symbolIcon} />
        <span className="mono" style={s.symbolName}>
          {label}
        </span>
        <span style={s.callerCount}>{t("callerCount", { count: impact.callers.length })}</span>
      </button>
      {open && (
        <div id={bodyId} style={s.body}>
          <ul style={s.callers}>
            {impact.callers.map((c) => (
              <li key={`${c.file}:${c.line}`} style={s.caller}>
                <Icon.CornerDownRight size={13} style={s.callerIcon} />
                <span aria-label={t("openCaller", { file: c.file, line: c.line })}>
                  <MonoLink href={callerHref(repoFullName, linkRef, c)}>
                    {c.file}:{c.line}
                  </MonoLink>
                </span>
                <span style={s.callerName}>{c.name}</span>
              </li>
            ))}
          </ul>
          {impact.endpoints_affected.length > 0 && (
            <ChipList
              items={impact.endpoints_affected}
              kind="endpoint"
              label={t("endpointsLabel", { symbol: impact.symbol })}
            />
          )}
          {impact.crons_affected.length > 0 && (
            <ChipList items={impact.crons_affected} kind="cron" label={t("cronsLabel", { symbol: impact.symbol })} />
          )}
        </div>
      )}
    </div>
  );
}

function ChipList({ items, kind, label }: { items: string[]; kind: "endpoint" | "cron"; label: string }) {
  const tone =
    kind === "endpoint"
      ? { icon: "Globe" as const, color: "var(--accent-text)", bg: "var(--accent-bg)" }
      : { icon: "Clock" as const, color: "var(--warn)", bg: "var(--warn-bg)" };
  return (
    <ul style={s.chips} aria-label={label}>
      {items.map((item) => (
        <li key={item}>
          <Badge mono icon={tone.icon} color={tone.color} bg={tone.bg}>
            {item}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
