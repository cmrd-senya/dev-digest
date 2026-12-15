/**
 * Review module constants.
 */

/**
 * Studio review strategy. 'single-pass' = send the WHOLE diff in ONE LLM call.
 * We deliberately do NOT use 'auto'/map-reduce by default: map-reduce makes one
 * call PER FILE, which is slow and fragile (any single file's transient 5xx
 * fails the entire run) and unnecessary — the whole diff already fits the
 * model's context.
 */
export const REVIEW_STRATEGY = 'single-pass' as const;

/**
 * Time budget for EACH best-effort repo-intel enrichment step (callers digest,
 * repo map, file rank). Past it the step is dropped from the prompt and the run
 * continues, so a slow or pathological repo degrades to "no context" instead
 * of hanging the review.
 */
export const ENRICHMENT_TIMEOUT_MS = 20_000;

/** SPEC-05: bound of ONE review attempt for `openrouter` (whole stream; idle limits apply inside). */
export const REVIEW_STREAM_TIMEOUT_MS = 900_000;

/** SPEC-05: bound of ONE review attempt for `openai` / `anthropic` (no streaming). */
export const REVIEW_LLM_TIMEOUT_MS = 180_000;

/** SPEC-05: overall bound of an agent's model step (all attempts, all map-reduce files). */
export const AGENT_MODEL_DEADLINE_MS = 1_800_000;

/** SPEC-05: `max_tokens` of every review call made by the run executor. */
export const REVIEW_MAX_TOKENS = 8_192;
