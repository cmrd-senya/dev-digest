/** Pure formatters for run cost / token usage (Run Cost Badge spec, R3). */

/** Placeholder for "no data". Missing cost is never rendered as "$0.00". */
export const NO_DATA = "—";

/**
 * USD cost, with precision that scales down for the sub-cent costs typical of
 * a single review run: `$0.0013`, `$0.014`, `$1.27`. `null`/`undefined` → "—";
 * a real 0 (free model) → "$0.00".
 */
export function formatUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return NO_DATA;
  if (v === 0) return "$0.00";
  if (v < 0.0001) return "<$0.0001";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function trimZero(s: string): string {
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Compact token count: `812`, `8.2K`, `15K`, `1.2M`. */
export function formatTokenCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const k = Number((n / 1000).toFixed(1));
  if (k < 1000) return `${trimZero(k.toFixed(1))}K`;
  return `${trimZero((n / 1_000_000).toFixed(1))}M`;
}

/** Prompt→completion token pair: `8.2K→1.3K`. */
export function formatTokenPair(tokensIn: number, tokensOut: number): string {
  return `${formatTokenCount(tokensIn)}→${formatTokenCount(tokensOut)}`;
}
