import type { BlastCaller, BlastRadiusReport } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { DEFAULT_EXPANDED } from "./constants";

/** GitHub link to a caller line, pinned to the commit the index line numbers refer to. */
export function callerHref(
  repoFullName: string | null,
  ref: string | null,
  caller: Pick<BlastCaller, "file" | "line">,
): string | undefined {
  if (!repoFullName || !ref) return undefined;
  return githubBlobUrl(repoFullName, ref, caller.file, caller.line);
}

/** Symbols open on first render: the most important few (the list is rank-sorted). */
export function initiallyExpanded(report: BlastRadiusReport): Set<string> {
  return new Set(report.downstream.slice(0, DEFAULT_EXPANDED).map((d) => d.symbol));
}

/** Endpoints the server could not attribute to a symbol (fallback path). */
export function unattributedEndpoints(report: BlastRadiusReport): string[] {
  const attributed = new Set(report.downstream.flatMap((d) => d.endpoints_affected));
  return report.impacted_endpoints.filter((e) => !attributed.has(e));
}

/** Distinct changed symbol names that nothing calls. */
export function symbolsWithoutCallers(report: BlastRadiusReport): number {
  const called = new Set(report.downstream.map((d) => d.symbol));
  return new Set(report.changed_symbols.map((s) => s.name).filter((n) => !called.has(n))).size;
}

const CALLABLE_KINDS = new Set(["function", "method"]);

/** "name()" for functions and methods, the bare name for classes, types, consts. */
export function symbolLabel(report: BlastRadiusReport, symbol: string): string {
  const kind = report.changed_symbols.find((s) => s.name === symbol)?.kind;
  return kind && CALLABLE_KINDS.has(kind) ? `${symbol}()` : symbol;
}
