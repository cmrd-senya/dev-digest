import type { Severity } from "@devdigest/shared";

/** Levels shown in the FINDINGS column, in display order (contract enum). */
export const SEVERITY_LEVELS = ["CRITICAL", "WARNING", "SUGGESTION"] as const satisfies readonly Severity[];

/** Delay before the preview closes after the pointer leaves cell + preview. */
export const CLOSE_DELAY_MS = 120;

/** Preview card geometry (px). */
export const PREVIEW_WIDTH = 360;
export const PREVIEW_MAX_HEIGHT = 340;
export const PREVIEW_GAP = 8;
/** Minimum distance from the viewport edge. */
export const VIEWPORT_MARGIN = 8;
