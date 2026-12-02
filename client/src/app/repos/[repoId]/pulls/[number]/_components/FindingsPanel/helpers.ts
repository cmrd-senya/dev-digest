import type { FindingRecord, Severity } from "@devdigest/shared";
import { LOW_CONFIDENCE_THRESHOLD, SEVERITY_ORDER } from "./constants";

/** Number of findings per severity level; every level is present (0 if none). */
export function countBySeverity(findings: FindingRecord[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };
  for (const f of findings) {
    if (f.severity in counts) counts[f.severity] += 1;
  }
  return counts;
}

/** Element tags whose keystrokes belong to the user's typing, never to shortcuts. */
const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Whether a keydown is a bare panel shortcut (j/k/a/d). Chords (Ctrl/Cmd+A is
 * "select all"), IME composition and keystrokes typed into a field must never
 * accept or dismiss a finding.
 */
export function shouldHandleShortcut(
  e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "target">,
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
  const target = e.target as HTMLElement | null;
  if (!target) return true;
  if (TEXT_ENTRY_TAGS.has(target.tagName)) return false;
  return !target.isContentEditable;
}

/** Optionally drop low-confidence findings, keep only one severity, and sort by severity. */
export function visibleFindings(
  findings: FindingRecord[],
  hideLow: boolean,
  severity: Severity | null = null,
): FindingRecord[] {
  let shown = findings;
  if (hideLow) shown = shown.filter((f) => f.confidence >= LOW_CONFIDENCE_THRESHOLD);
  if (severity) shown = shown.filter((f) => f.severity === severity);
  return [...shown].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
  );
}
