import { describe, it, expect } from 'vitest';
import {
  callWithDeadline,
  isLlmTimeout,
  isTransportRetryable,
  LIST_MODELS_TIMEOUT_MS,
  LlmTimeoutError,
  sdkRequestOptions,
  truncationSuffix,
  wholeSeconds,
} from '../src/index.js';

const activeTimeouts = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
const tick = () => new Promise((r) => setImmediate(r));

function statusError(status: number): Error {
  return Object.assign(new Error(`${status}`), { status });
}

describe('deadline helpers (SPEC-05)', () => {
  it('wholeSeconds rounds up', () => {
    expect(wholeSeconds(60_000)).toBe(60);
    expect(wholeSeconds(120_000)).toBe(120);
    expect(wholeSeconds(180_000)).toBe(180);
    expect(wholeSeconds(900_000)).toBe(900);
    expect(wholeSeconds(1_800_000)).toBe(1800);
    expect(wholeSeconds(150)).toBe(1);
  });

  it('LlmTimeoutError messages per kind, isLlmTimeout by name', () => {
    const a = new LlmTimeoutError(180_000);
    expect(a.name).toBe('LlmTimeoutError');
    expect(a.kind).toBe('attempt');
    expect(a.timeoutMs).toBe(180_000);
    expect(a.message).toBe('Model call timed out after 180 s');
    expect(new LlmTimeoutError(60_000, 'idle').message).toBe(
      'Model stopped responding (no tokens for 60 s)',
    );
    expect(new LlmTimeoutError(120_000, 'first-token').message).toBe(
      'Model stopped responding (no tokens for 120 s)',
    );
    expect(isLlmTimeout(a)).toBe(true);
    expect(isLlmTimeout(Object.assign(new Error('x'), { name: 'LlmTimeoutError' }))).toBe(true);
    expect(isLlmTimeout(new Error('x'))).toBe(false);
    expect(isLlmTimeout('LlmTimeoutError')).toBe(false);
  });

  it('truncationSuffix', () => {
    expect(truncationSuffix(false, 50)).toBe('');
    expect(truncationSuffix(true, 50)).toBe(': output truncated at max_tokens=50');
    expect(truncationSuffix(true, undefined)).toBe(": output truncated by the model's output limit");
  });

  it('isTransportRetryable and sdkRequestOptions', () => {
    expect(isTransportRetryable(statusError(429))).toBe(true);
    expect(isTransportRetryable(statusError(503))).toBe(true);
    expect(isTransportRetryable(statusError(400))).toBe(false);
    expect(isTransportRetryable(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    class APIConnectionError extends Error {}
    class APIConnectionTimeoutError extends APIConnectionError {}
    expect(isTransportRetryable(new APIConnectionError('c'))).toBe(true);
    expect(isTransportRetryable(new APIConnectionTimeoutError('t'))).toBe(false);
    // An in-stream APIError has status undefined: not retryable.
    expect(isTransportRetryable(Object.assign(new Error('x'), { status: undefined }))).toBe(false);
    const s = new AbortController().signal;
    expect(sdkRequestOptions(s, 500)).toEqual({ signal: s, timeout: 1_500, maxRetries: 0 });
    expect(LIST_MODELS_TIMEOUT_MS).toBe(15_000);
  });

  it('retries only retryable errors, at most 1 + retries requests', async () => {
    let n = 0;
    await expect(
      callWithDeadline(
        async () => {
          n++;
          throw statusError(500);
        },
        { timeoutMs: 1_000, baseDelayMs: 1 },
      ),
    ).rejects.toThrow('500');
    expect(n).toBe(3);

    n = 0;
    await expect(
      callWithDeadline(
        async () => {
          n++;
          throw statusError(400);
        },
        { timeoutMs: 1_000, baseDelayMs: 1 },
      ),
    ).rejects.toThrow('400');
    expect(n).toBe(1);

    n = 0;
    const ok = await callWithDeadline(
      async () => {
        n++;
        if (n === 1) throw statusError(429);
        return 'ok';
      },
      { timeoutMs: 1_000, baseDelayMs: 1 },
    );
    expect(ok).toBe('ok');
    expect(n).toBe(2);
  });

  it('honours a custom isRetryable', async () => {
    let n = 0;
    await expect(
      callWithDeadline(
        async () => {
          n++;
          throw statusError(500);
        },
        { timeoutMs: 1_000, baseDelayMs: 1, isRetryable: () => false },
      ),
    ).rejects.toThrow('500');
    expect(n).toBe(1);
  });

  it('never retries after its own timeout; the attempt signal aborts with LlmTimeoutError', async () => {
    let n = 0;
    let seen: AbortSignal | undefined;
    const err = await callWithDeadline(
      (signal) => {
        n++;
        seen = signal;
        return new Promise((_r, reject) =>
          // A transport-looking error after abort: still must not be retried.
          signal.addEventListener('abort', () => reject(statusError(503))),
        );
      },
      { timeoutMs: 50, baseDelayMs: 1 },
    ).catch((e: unknown) => e);
    expect(isLlmTimeout(err)).toBe(true);
    expect((err as LlmTimeoutError).kind).toBe('attempt');
    expect((err as LlmTimeoutError).timeoutMs).toBe(50);
    expect(seen?.aborted).toBe(true);
    expect(n).toBe(1);
  });

  it('caller abort rejects with the reason and is not retried; pre-aborted calls nothing', async () => {
    const ctl = new AbortController();
    const reason = new Error('stop');
    let n = 0;
    const p = callWithDeadline(
      (signal) => {
        n++;
        return new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      },
      { timeoutMs: 5_000, signal: ctl.signal },
    );
    setTimeout(() => ctl.abort(reason), 20);
    await expect(p).rejects.toBe(reason);
    expect(n).toBe(1);

    let called = false;
    await expect(
      callWithDeadline(
        async () => {
          called = true;
        },
        { timeoutMs: 1_000, signal: AbortSignal.abort(reason) },
      ),
    ).rejects.toBe(reason);
    expect(called).toBe(false);
  });

  it('leaves no timers behind after success, timeout and caller abort', async () => {
    await tick();
    const before = activeTimeouts();
    await callWithDeadline(async () => 1, { timeoutMs: 1_000 });
    await callWithDeadline(
      (s) => new Promise((_r, rej) => s.addEventListener('abort', () => rej(s.reason))),
      { timeoutMs: 20 },
    ).catch(() => undefined);
    const ctl = new AbortController();
    const p = callWithDeadline(
      (s) => new Promise((_r, rej) => s.addEventListener('abort', () => rej(s.reason))),
      { timeoutMs: 5_000, signal: ctl.signal },
    ).catch(() => undefined);
    ctl.abort(new Error('x'));
    await p;
    await tick();
    expect(activeTimeouts()).toBeLessThanOrEqual(before);
  });
});
