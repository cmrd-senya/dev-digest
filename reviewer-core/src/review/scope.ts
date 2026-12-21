import type { Finding, IntentConfidence } from '@devdigest/shared';

/**
 * Scope filter (SPEC-06 AC-61…AC-66). Pure: no I/O, the input array is not
 * mutated. Runs AFTER the grounding gate on findings that already survived it,
 * so it can only shrink the grounded set.
 *
 * Rules, when the intent confidence is `high` or `medium`:
 *  - a finding without `scope` or with `scope: 'in'` is kept (absent = in);
 *  - an out-of-scope `security` finding is always kept and does not count
 *    against the one-signal limit;
 *  - the FIRST out-of-scope non-security `CRITICAL` finding is kept as the one
 *    out-of-scope signal;
 *  - every other out-of-scope finding is dropped with reason `out of scope`.
 * With `low`, `null` or `undefined` confidence the filter is inactive.
 */
export interface ScopeFilterResult {
  kept: Finding[];
  dropped: { finding: Finding; reason: 'out of scope' }[];
  /** Out-of-scope findings that were kept (security + the one CRITICAL signal). */
  keptOutOfScope: number;
  /** False when the confidence did not allow filtering. */
  active: boolean;
}

export function applyScopeFilter(
  findings: Finding[],
  opts: { confidence: IntentConfidence | null | undefined },
): ScopeFilterResult {
  const active = opts.confidence === 'high' || opts.confidence === 'medium';
  if (!active) return { kept: [...findings], dropped: [], keptOutOfScope: 0, active: false };

  const kept: Finding[] = [];
  const dropped: ScopeFilterResult['dropped'] = [];
  let keptOutOfScope = 0;
  let signalUsed = false;
  for (const f of findings) {
    if (f.scope !== 'out') {
      kept.push(f);
    } else if (f.category === 'security') {
      kept.push(f);
      keptOutOfScope++;
    } else if (!signalUsed && f.severity === 'CRITICAL') {
      kept.push(f);
      keptOutOfScope++;
      signalUsed = true;
    } else {
      dropped.push({ finding: f, reason: 'out of scope' });
    }
  }
  return { kept, dropped, keptOutOfScope, active: true };
}
