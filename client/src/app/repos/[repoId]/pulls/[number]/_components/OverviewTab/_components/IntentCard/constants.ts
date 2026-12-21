import type { IntentConfidence } from "@devdigest/shared";

/** Confidence badge color by level (AC-76); the badge always carries text too. */
export const CONFIDENCE_TONE: Record<IntentConfidence, { color: string; bg: string }> = {
  high: { color: "var(--ok)", bg: "var(--ok-bg)" },
  medium: { color: "var(--warn)", bg: "var(--warn-bg)" },
  low: { color: "var(--text-muted)", bg: "var(--bg-hover)" },
};

/** Characters of a commit sha shown in the Stale tooltip (AC-77). */
export const SHORT_SHA = 7;
