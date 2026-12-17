import type { IconName } from "@devdigest/ui";
import type { BriefSource, ReviewRecord, Verdict } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { DEFAULT_RISK_ICON, RISK_ICONS } from "./constants";

/** AC-59: icon for a risk kind (server sends it trimmed and lowercased). */
export function riskIcon(kind: string): IconName {
  return RISK_ICONS[kind.trim().toLowerCase()] ?? DEFAULT_RISK_ICON;
}

export interface FocusContext {
  /** Paths of this PR's changed files (`pr.files`). */
  prFilePaths: Set<string>;
  /** Current page path, e.g. `/repos/r1/pulls/482`. */
  pathname: string;
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
  /** Ref for GitHub links of blast-only files (Blast `source_ref`, else head sha). */
  blastRef: string;
}

export type FocusTarget = { kind: "diff"; href: string } | { kind: "github"; url: string } | { kind: "text" };

/**
 * Where a Review focus item (or a risk file) leads: a PR file opens in Files
 * changed (AC-71); a file only in the Blast radius opens on GitHub (AC-74);
 * plain text while the repo name is unknown.
 */
export function focusTarget(file: string, line: number | null, ctx: FocusContext): FocusTarget {
  if (ctx.prFilePaths.has(file)) {
    const href = `${ctx.pathname}?tab=diff&file=${encodeURIComponent(file)}${line != null ? `&line=${line}` : ""}`;
    return { kind: "diff", href };
  }
  if (!ctx.repoFullName) return { kind: "text" };
  return { kind: "github", url: githubBlobUrl(ctx.repoFullName, ctx.blastRef, file, line ?? undefined) };
}

/** Message keys of the "Generated without" sources (AC-56). */
export function missingLabelKeys(sources: BriefSource[]): string[] {
  return sources.map((src) => `missing.${src}`);
}

export interface ReviewHeadline {
  verdict: Verdict;
  score: number | null;
  findingsCount: number;
  blockers: number;
}

/**
 * AC-68: over the latest review of each agent (input newest first; a null agent
 * is its own agent), the verdict and score of the one with the lowest score,
 * plus findings and blockers summed over all of them (blockers = undismissed
 * CRITICAL, as in `ReviewRunAccordion`). Null when there are no reviews.
 */
export function reviewHeadline(reviews: ReviewRecord[]): ReviewHeadline | null {
  const seen = new Set<string>();
  const latest: ReviewRecord[] = [];
  for (const r of reviews) {
    const key = r.agent_id ?? "\u0000null";
    if (seen.has(key)) continue;
    seen.add(key);
    latest.push(r);
  }
  if (latest.length === 0) return null;
  const scored = latest.filter((r) => r.score != null);
  const pick = scored.length > 0 ? scored.reduce((a, b) => (b.score! < a.score! ? b : a)) : latest[0]!;
  return {
    verdict: pick.verdict ?? "comment",
    score: pick.score,
    findingsCount: latest.reduce((n, r) => n + r.findings.length, 0),
    blockers: latest.reduce(
      (n, r) => n + r.findings.filter((f) => f.severity === "CRITICAL" && !f.dismissed_at).length,
      0,
    ),
  };
}
