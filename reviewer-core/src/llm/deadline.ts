/**
 * LLM call deadlines (SPEC-05): the per-attempt deadline, the one transport-retry
 * layer and the timeout error every provider throws.
 *
 * Pure: only timers and `AbortController`. Shared by `OpenRouterProvider` here and
 * by the server's OpenAI / Anthropic adapters (imported from `@devdigest/reviewer-core`).
 */

/** Deadline of a `listModels` request (AC-12). */
export const LIST_MODELS_TIMEOUT_MS = 15_000;
/** Transport retries after the first HTTP request (so at most 3 requests, AC-8). */
export const DEFAULT_TRANSPORT_RETRIES = 2;

const BACKOFF_BASE_MS = 250;
const BACKOFF_MAX_MS = 8_000;

/** Milliseconds → whole seconds for messages (`Math.ceil`, so 150 ms → 1 s). */
export function wholeSeconds(ms: number): number {
  return Math.ceil(ms / 1000);
}

/**
 * Which limit fired: the attempt's overall deadline, the silence between two
 * content chunks, or the wait for the first content chunk (OpenRouter streaming).
 */
export type LlmTimeoutKind = 'attempt' | 'idle' | 'first-token';

/** A model call that hit one of its limits. Never retried (AC-7). */
export class LlmTimeoutError extends Error {
  override readonly name = 'LlmTimeoutError';

  constructor(
    readonly timeoutMs: number,
    readonly kind: LlmTimeoutKind = 'attempt',
  ) {
    super(
      kind === 'attempt'
        ? `Model call timed out after ${wholeSeconds(timeoutMs)} s`
        : `Model stopped responding (no tokens for ${wholeSeconds(timeoutMs)} s)`,
    );
  }
}

/** True for any `LlmTimeoutError`, checked by name so it works across module copies and mocks. */
export function isLlmTimeout(err: unknown): err is LlmTimeoutError {
  return err instanceof Error && err.name === 'LlmTimeoutError';
}

/**
 * Suffix for the "failed schema validation" error when the output was cut by the
 * token limit (AC-16). `maxTokens` is the limit actually sent, if any.
 */
export function truncationSuffix(truncated: boolean, maxTokens: number | undefined): string {
  if (!truncated) return '';
  return maxTokens != null
    ? `: output truncated at max_tokens=${maxTokens}`
    : `: output truncated by the model's output limit`;
}

const RETRYABLE_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND']);

/** 429, 5xx and connection errors are worth another HTTP request; nothing else is. */
export function isTransportRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; name?: unknown; code?: unknown };
  if (typeof e.status === 'number') return e.status === 429 || e.status >= 500;
  // The SDKs do not set `name` on their error classes, so match the class name too.
  // Exact match: the subclasses APIConnectionTimeoutError / APIUserAbortError are excluded.
  const ctor = (err as { constructor?: { name?: unknown } }).constructor?.name;
  if (e.name === 'APIConnectionError' || ctor === 'APIConnectionError') return true;
  if (typeof e.code === 'string' && RETRYABLE_CODES.has(e.code)) return true;
  return false;
}

/**
 * SDK request options for one attempt: our signal does the real work, the SDK's own
 * timeout is only a backstop, and the SDK never retries (we do, in `callWithDeadline`).
 */
export function sdkRequestOptions(
  signal: AbortSignal,
  timeoutMs: number,
): { signal: AbortSignal; timeout: number; maxRetries: 0 } {
  return { signal, timeout: timeoutMs + 1_000, maxRetries: 0 };
}

export interface CallWithDeadlineOptions {
  /** Deadline of ONE HTTP attempt, from its own start. */
  timeoutMs: number;
  /** Caller's overall bound; abort rejects with its reason and stops all attempts. */
  signal?: AbortSignal;
  /** Transport retries after the first request (default 2). */
  retries?: number;
  /** Backoff base (default 250 ms). */
  baseDelayMs?: number;
  /** Which errors get another request (default `isTransportRetryable`). */
  isRetryable?: (err: unknown) => boolean;
}

function backoff(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Run `fn` (one HTTP request) with a fresh attempt deadline per request and at most
 * `1 + retries` requests. The signal handed to `fn` aborts on the deadline (reason:
 * `LlmTimeoutError`) or when the caller's signal aborts (reason: the caller's reason).
 * Whichever limit fires first decides the error (AC-50). A timed-out attempt and a
 * caller abort are never retried (AC-7, AC-10).
 */
export async function callWithDeadline<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: CallWithDeadlineOptions,
): Promise<T> {
  const retries = opts.retries ?? DEFAULT_TRANSPORT_RETRIES;
  const base = opts.baseDelayMs ?? BACKOFF_BASE_MS;
  const isRetryable = opts.isRetryable ?? isTransportRetryable;
  const outer = opts.signal;

  for (let i = 0; ; i++) {
    if (outer?.aborted) throw outer.reason;
    const ctl = new AbortController();
    const timer = setTimeout(
      () => ctl.abort(new LlmTimeoutError(opts.timeoutMs, 'attempt')),
      opts.timeoutMs,
    );
    const onAbort = () => ctl.abort(outer?.reason);
    outer?.addEventListener('abort', onAbort, { once: true });
    try {
      return await fn(ctl.signal);
    } catch (err) {
      if (isLlmTimeout(err) || (outer && err === outer.reason)) throw err;
      if (ctl.signal.aborted) throw ctl.signal.reason;
      if (i < retries && isRetryable(err)) {
        const delay = Math.min(BACKOFF_MAX_MS, base * 2 ** i) + Math.random() * base;
        await backoff(delay, outer);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    }
  }
}
