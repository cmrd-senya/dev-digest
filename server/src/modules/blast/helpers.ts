import type {
  BlastCaller,
  BlastDegradedReason,
  BlastRadiusReport,
  BlastStats,
  DownstreamImpact,
} from '@devdigest/shared';

/**
 * Pure mapping from the repo-intel facade's `BlastResult` (flat caller list)
 * to the `BlastRadiusReport` contract (callers grouped under their changed
 * symbol). Spec R2 (docs/features/blast-radius/spec.md). No I/O, no model.
 */

/** The facade output this module reads (structural port of repo-intel's `BlastResult`). */
export interface BlastFacadeResult {
  changedSymbols: { file: string; name: string; kind: string }[];
  callers: { file: string; symbol: string; viaSymbol: string; line: number; rank: number }[];
  impactedEndpoints: string[];
  /** Endpoints/crons per changed symbol name (spec R6.4); absent on the fallback. */
  factsBySymbol?: Record<string, { endpoints: string[]; crons: string[] }>;
  degraded?: boolean;
  reason?: BlastDegradedReason;
}

interface Group {
  impact: DownstreamImpact;
  topRank: number;
}

export function mapBlastResult(
  result: BlastFacadeResult,
  sourceRef: string | null,
  changedFiles: number,
): BlastRadiusReport {
  // Files each changed symbol name is declared in (R2.2: not its own caller).
  const declFiles = new Map<string, Set<string>>();
  for (const s of result.changedSymbols) {
    const files = declFiles.get(s.name) ?? new Set<string>();
    files.add(s.file);
    declFiles.set(s.name, files);
  }

  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  for (const c of result.callers) {
    // Only when the name is declared in one changed file: with two, a use in one
    // file may target the other (the facade already resolved it via decl_file).
    const decl = declFiles.get(c.viaSymbol);
    if (decl?.size === 1 && decl.has(c.file)) continue;
    const key = `${c.viaSymbol}\u0000${c.file}\u0000${c.line}`;
    if (seen.has(key)) continue; // R2.3
    seen.add(key);

    let g = groups.get(c.viaSymbol);
    if (!g) {
      g = {
        impact: { symbol: c.viaSymbol, callers: [], endpoints_affected: [], crons_affected: [] },
        topRank: c.rank,
      };
      groups.set(c.viaSymbol, g);
    }
    const caller: BlastCaller = { name: c.symbol, file: c.file, line: c.line };
    g.impact.callers.push(caller);
    g.topRank = Math.max(g.topRank, c.rank);
  }

  // R2.4: endpoints/crons per symbol, as the facade attributed them. R2.1: a
  // symbol with endpoints but no callers (a changed route handler) still gets
  // a group.
  const facts = result.factsBySymbol ?? {};
  for (const [symbol, f] of Object.entries(facts)) {
    if (f.endpoints.length === 0 && f.crons.length === 0) continue;
    let g = groups.get(symbol);
    if (!g) {
      g = { impact: { symbol, callers: [], endpoints_affected: [], crons_affected: [] }, topRank: 0 };
      groups.set(symbol, g);
    }
    g.impact.endpoints_affected = [...new Set(f.endpoints)];
    g.impact.crons_affected = [...new Set(f.crons)];
  }

  // R2.5: most important first.
  const downstream = [...groups.values()]
    .sort(
      (a, b) =>
        b.topRank - a.topRank ||
        b.impact.callers.length - a.impact.callers.length ||
        a.impact.symbol.localeCompare(b.impact.symbol),
    )
    .map((g) => g.impact);

  const impactedEndpoints = new Set<string>(result.impactedEndpoints);
  const impactedCrons = new Set<string>();
  for (const d of downstream) {
    for (const e of d.endpoints_affected) impactedEndpoints.add(e);
    for (const c of d.crons_affected) impactedCrons.add(c);
  }

  const changedSymbols = dedupeSymbols(result.changedSymbols);
  const stats: BlastStats = {
    symbols: changedSymbols.length,
    callers: downstream.reduce((n, d) => n + d.callers.length, 0),
    endpoints: impactedEndpoints.size,
    crons: impactedCrons.size,
  };
  const degraded = result.degraded === true;
  const reason = degraded ? (result.reason ?? 'no_data') : null;

  return {
    changed_symbols: changedSymbols,
    changed_files: changedFiles,
    downstream,
    summary: summarize(stats, reason),
    stats,
    impacted_endpoints: [...impactedEndpoints],
    impacted_crons: [...impactedCrons],
    source_ref: sourceRef,
    degraded,
    reason,
  };
}

/** The report for a PR with no changed files (R1.2). */
export function emptyBlastReport(sourceRef: string | null): BlastRadiusReport {
  return {
    ...mapBlastResult({ changedSymbols: [], callers: [], impactedEndpoints: [] }, sourceRef, 0),
    summary: 'No changed files.',
  };
}

/** R2.6: a plain string from the numbers, no model. */
export function summarize(stats: BlastStats, reason: BlastDegradedReason | null): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const text = [
    n(stats.symbols, 'changed symbol', 'changed symbols'),
    n(stats.callers, 'caller', 'callers'),
    n(stats.endpoints, 'endpoint', 'endpoints'),
    n(stats.crons, 'cron', 'crons'),
  ].join(' · ');
  return reason ? `${text} (${REASON_TEXT[reason]})` : text;
}

const REASON_TEXT: Record<BlastDegradedReason, string> = {
  flag_off: 'repo intel off',
  index_failed: 'index failed',
  index_partial: 'index partial',
  repo_too_large: 'repo too large to index',
  no_data: 'repo not indexed',
};

function dedupeSymbols(symbols: BlastFacadeResult['changedSymbols']): BlastRadiusReport['changed_symbols'] {
  const seen = new Set<string>();
  const out: BlastRadiusReport['changed_symbols'] = [];
  for (const s of symbols) {
    const key = `${s.name}\u0000${s.file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: s.name, file: s.file, kind: s.kind });
  }
  return out;
}
