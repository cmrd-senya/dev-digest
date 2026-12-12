/** How many of the top-ranked symbols start expanded. A display choice, not a data limit:
    the per-symbol caller cap lives in server/src/modules/repo-intel/constants.ts. */
export const DEFAULT_EXPANDED = 3;

/** How long the Resync button waits for a new index row before refetching anyway. */
export const RESYNC_WAIT_MS = 90_000;

/** Degraded reasons a resync can fix (not a disabled flag or an oversized repo). */
export const RESYNCABLE_REASONS = new Set(["index_failed", "index_partial", "no_data"]);
