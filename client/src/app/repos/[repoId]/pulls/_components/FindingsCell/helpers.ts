import type { PrFindingPreview, PrFindingsSummary, Severity } from "@devdigest/shared";
import {
  PREVIEW_GAP,
  PREVIEW_MAX_HEIGHT,
  PREVIEW_WIDTH,
  SEVERITY_LEVELS,
  VIEWPORT_MARGIN,
} from "./constants";

/** Levels with at least one finding, in display order, with their counts. */
export function severityEntries(summary: PrFindingsSummary | null | undefined): [Severity, number][] {
  if (!summary) return [];
  return SEVERITY_LEVELS.map((sev): [Severity, number] => [sev, summary[sev]]).filter(([, n]) => n > 0);
}

/** Preview items of one level (the API keeps the severity-then-confidence order). */
export function previewFor(summary: PrFindingsSummary, severity: Severity): PrFindingPreview[] {
  return summary.preview.filter((f) => f.severity === severity);
}

/** `12` for a single line, `12-18` for a range. */
export function lineRange(start: number, end: number): string {
  return start === end ? String(start) : `${start}-${end}`;
}

export type PreviewPosition = { left: number; top?: number; bottom?: number };

/**
 * Fixed-position placement for the preview: below the cell, or above it when
 * there is not enough room below and more room above. Clamped horizontally.
 */
export function placePreview(
  rect: { top: number; bottom: number; left: number },
  viewport: { width: number; height: number },
): PreviewPosition {
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - PREVIEW_WIDTH - VIEWPORT_MARGIN);
  const left = Math.min(Math.max(rect.left, VIEWPORT_MARGIN), maxLeft);
  const roomBelow = viewport.height - rect.bottom;
  const fitsBelow = roomBelow >= PREVIEW_MAX_HEIGHT + PREVIEW_GAP;
  if (fitsBelow || roomBelow >= rect.top) return { left, top: rect.bottom + PREVIEW_GAP };
  return { left, bottom: viewport.height - rect.top + PREVIEW_GAP };
}
