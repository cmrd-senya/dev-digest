import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import {
  fakeLlmFetch,
  chatChunk,
  type FakeFetchStep,
  type FakeSseEvent,
} from '../../server/src/adapters/mocks.js';
import {
  OpenRouterProvider,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
  LIST_MODELS_TIMEOUT_MS,
  LlmTimeoutError,
  isLlmTimeout,
  type OpenRouterProviderOptions,
} from '../src/index.js';

/**
 * OpenRouterProvider streaming + deadlines (SPEC-05) over a fake SSE `fetch`:
 * the real OpenAI SDK stream parser runs, no network.
 */

const Schema = z.object({ ok: z.boolean() });
const VALID = '{"ok":true}';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const activeTimeouts = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

function provider(steps: FakeFetchStep[], opts: OpenRouterProviderOptions = {}) {
  const f = fakeLlmFetch(steps);
  const p = new OpenRouterProvider('test-key', {
    baseURL: 'http://fake.local/api/v1',
    fetch: f.fetch,
    idleTimeoutMs: 100,
    firstTokenTimeoutMs: 200,
    timeoutMs: 3_000,
    ...opts,
  });
  return { p, calls: f.calls };
}

function req(extra: Record<string, unknown> = {}) {
  return {
    model: 'deepseek/deepseek-v4-flash',
    schema: Schema,
    schemaName: 'Probe',
    messages: [{ role: 'user' as const, content: 'hi' }],
    ...extra,
  };
}

/** Content events: the given tokens, each `everyMs` after the previous one. */
function tokens(parts: string[], everyMs = 0): FakeSseEvent[] {
  return parts.map((content) => ({ afterMs: everyMs, data: chatChunk({ content }) }));
}

/** A full successful stream of `text`, split in `n` tokens. */
function okStream(text = VALID, extra: FakeSseEvent[] = []): FakeFetchStep {
  return {
    kind: 'sse',
    events: [
      { data: chatChunk({ role: 'assistant', content: '' }) },
      ...tokens([text]),
      { data: chatChunk({ finish: 'stop' }) },
      ...extra,
    ],
    end: 'done',
  };
}

/** VALID padded with whitespace tokens so it takes `count * everyMs` ms. */
function slowValid(count: number, everyMs: number): FakeSseEvent[] {
  const parts = ['{"ok":true', ...Array.from({ length: count - 2 }, () => ' '), '}'];
  return tokens(parts, everyMs);
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
}

describe('OpenRouterProvider streaming (SPEC-05)', () => {
  it('sends stream + strict json_schema + usage options (AC-40)', async () => {
    const { p, calls } = provider([okStream()]);
    await p.completeStructured(req({ sessionId: 's1', maxTokens: 99 }));
    const body = calls[0]?.body as Record<string, any>;
    expect(calls[0]?.url).toBe('http://fake.local/api/v1/chat/completions');
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.response_format.type).toBe('json_schema');
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.usage).toEqual({ include: true });
    expect(body.session_id).toBe('s1');
    expect(body.max_tokens).toBe(99);
  });

  it('a live slow stream succeeds and joins the deltas (AC-35, AC-41, AC-49)', async () => {
    const { p, calls } = provider(
      [{ kind: 'sse', events: [...slowValid(15, 20), { data: chatChunk({ finish: 'stop' }) }], end: 'done' }],
      { idleTimeoutMs: 50 },
    );
    const t0 = Date.now();
    const res = await p.completeStructured(req());
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(res.data).toEqual({ ok: true });
    expect(res.raw).toBe('{"ok":true' + ' '.repeat(13) + '}');
    expect(res).toMatchObject({ model: 'deepseek/deepseek-v4-flash', attempts: 1, tokensIn: 0, tokensOut: 0 });
    expect(Object.keys(res).sort()).toEqual(
      ['attempts', 'costUsd', 'data', 'model', 'raw', 'tokensIn', 'tokensOut'].sort(),
    );
    expect(calls).toHaveLength(1);
  });

  it('reasoning deltas keep the stream alive (AC-45)', async () => {
    const reasoning: FakeSseEvent[] = Array.from({ length: 8 }, () => ({
      afterMs: 30,
      data: chatChunk({ reasoning: 'thinking' }),
    }));
    const { p } = provider([
      {
        kind: 'sse',
        events: [...reasoning, ...tokens([VALID], 30), { data: chatChunk({ finish: 'stop' }) }],
        end: 'done',
      },
    ]);
    const res = await p.completeStructured(req());
    expect(res.data).toEqual({ ok: true });
    expect(res.raw).toBe(VALID);
  });

  it('silence after tokens → idle timeout, request aborted, no retry (AC-46, AC-54, AC-7)', async () => {
    const { p, calls } = provider([{ kind: 'sse', events: tokens(['{"ok"', ':', 'tr'], 10), end: 'stall' }]);
    const err = await rejection(p.completeStructured(req()));
    expect(isLlmTimeout(err)).toBe(true);
    expect((err as LlmTimeoutError).kind).toBe('idle');
    expect((err as LlmTimeoutError).timeoutMs).toBe(100);
    expect((err as Error).message).toMatch(/^Model stopped responding \(no tokens for \d+ s\)$/);
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('keep-alive comments and empty chunks do not reset the first-token timer (AC-47, AC-48, AC-55)', async () => {
    const noise: FakeSseEvent[] = [];
    for (let i = 0; i < 4; i++) {
      noise.push({ afterMs: 30, comment: 'OPENROUTER PROCESSING' });
      noise.push({ afterMs: 0, data: chatChunk({ role: 'assistant' }) });
      noise.push({ afterMs: 0, data: chatChunk({ content: '' }) });
      noise.push({ afterMs: 0, data: { ...chatChunk({}), choices: [], usage: { prompt_tokens: 1 } } });
    }
    const { p, calls } = provider([{ kind: 'sse', events: noise, end: 'stall' }]);
    const t0 = Date.now();
    const err = await rejection(p.completeStructured(req()));
    const elapsed = Date.now() - t0;
    expect((err as LlmTimeoutError).kind).toBe('first-token');
    expect((err as LlmTimeoutError).timeoutMs).toBe(200);
    expect((err as Error).message).toMatch(/^Model stopped responding \(no tokens for \d+ s\)$/);
    expect(elapsed).toBeGreaterThanOrEqual(190);
    expect(elapsed).toBeLessThan(1_200);
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('headers that never come → first-token timeout (AC-47, AC-2)', async () => {
    const { p, calls } = provider([{ kind: 'stall-headers' }]);
    const err = await rejection(p.completeStructured(req()));
    expect((err as LlmTimeoutError).kind).toBe('first-token');
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('a live stream is cut at the attempt limit (AC-2, AC-6, AC-50)', async () => {
    const endless = tokens(Array.from({ length: 200 }, () => ' '), 20);
    const { p, calls } = provider([{ kind: 'sse', events: endless, end: 'stall' }]);
    const err = await rejection(p.completeStructured(req({ timeoutMs: 300 })));
    expect((err as LlmTimeoutError).kind).toBe('attempt');
    expect((err as LlmTimeoutError).timeoutMs).toBe(300);
    expect((err as Error).message).toBe('Model call timed out after 1 s');
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('req.timeoutMs wins over the constructor timeout (AC-4)', async () => {
    const endless = tokens(Array.from({ length: 200 }, () => ' '), 20);
    const { p } = provider([{ kind: 'sse', events: endless, end: 'stall' }], { timeoutMs: 60_000 });
    const t0 = Date.now();
    const err = await rejection(p.completeStructured(req({ timeoutMs: 300 })));
    expect((err as LlmTimeoutError).kind).toBe('attempt');
    expect(Date.now() - t0).toBeLessThan(1_300);
  });

  it('defaults: 900 s attempt, 60 s idle, 120 s first token (AC-3)', async () => {
    expect(OpenRouterProvider.DEFAULT_TIMEOUT_MS).toBe(900_000);
    expect(DEFAULT_IDLE_TIMEOUT_MS).toBe(60_000);
    expect(DEFAULT_FIRST_TOKEN_TIMEOUT_MS).toBe(120_000);
    const f = fakeLlmFetch([
      { kind: 'sse', events: [...slowValid(15, 20), { data: chatChunk({ finish: 'stop' }) }], end: 'done' },
    ]);
    const p = new OpenRouterProvider('k', { baseURL: 'http://fake.local/api/v1', fetch: f.fetch, idleTimeoutMs: 50 });
    const res = await p.completeStructured(req());
    expect(res.data).toEqual({ ok: true });
  });

  it('usage from the last chunk: tokens and usage.cost; estimateCost without cost (AC-42, AC-56)', async () => {
    const estimateCost = vi.fn(() => 0.5);
    const withCost = provider(
      [okStream(VALID, [{ data: { ...chatChunk({}), choices: [], usage: { prompt_tokens: 11, completion_tokens: 7, cost: 0.0003 } } }])],
      { estimateCost },
    );
    const a = await withCost.p.completeStructured(req());
    expect(a).toMatchObject({ tokensIn: 11, tokensOut: 7, costUsd: 0.0003 });
    expect(estimateCost).not.toHaveBeenCalled();

    const noCost = provider(
      [okStream(VALID, [{ data: { ...chatChunk({}), choices: [], usage: { prompt_tokens: 11, completion_tokens: 7 } } }])],
      { estimateCost },
    );
    const b = await noCost.p.completeStructured(req());
    expect(b).toMatchObject({ tokensIn: 11, tokensOut: 7, costUsd: 0.5 });
    expect(estimateCost).toHaveBeenCalledWith('deepseek/deepseek-v4-flash', 11, 7);
  });

  it('no usage → tokens 0 and costUsd null, estimateCost not called (AC-43, AC-56)', async () => {
    const estimateCost = vi.fn(() => 0.5);
    const { p } = provider([okStream()], { estimateCost });
    const res = await p.completeStructured(req());
    expect(res).toMatchObject({ tokensIn: 0, tokensOut: 0, costUsd: null });
    expect(estimateCost).not.toHaveBeenCalled();
  });

  it('schema repair runs on the streamed text (AC-44)', async () => {
    const { p, calls } = provider([okStream('not json at all'), okStream()]);
    const res = await p.completeStructured(req());
    expect(res.attempts).toBe(2);
    expect(res.data).toEqual({ ok: true });
    const msgs = (calls[1]?.body as { messages: { role: string; content: string }[] }).messages;
    expect(msgs.at(-2)).toEqual({ role: 'assistant', content: 'not json at all' });
    expect(msgs.at(-1)?.role).toBe('user');
    expect(msgs).toHaveLength(3);
  });

  it('names truncation in the final error (AC-16)', async () => {
    const truncated: FakeFetchStep = {
      kind: 'sse',
      events: [...tokens(['{"ok":']), { data: chatChunk({ finish: 'length' }) }],
      end: 'done',
    };
    const { p, calls } = provider([truncated]);
    const err = await rejection(p.completeStructured(req({ maxTokens: 50 })));
    expect((err as Error).message).toContain('failed schema validation for Probe');
    expect((err as Error).message).toContain('output truncated at max_tokens=50');
    expect(calls).toHaveLength(3);
  });

  it('an in-stream error rejects without retry and aborts the request (AC-51, AC-57)', async () => {
    const { p, calls } = provider([
      {
        kind: 'sse',
        events: [...tokens(['{"ok"', ':']), { data: chatChunk({ error: { message: 'Provider overloaded' } }) }, ...tokens(['true}'], 50)],
        end: 'done',
      },
    ]);
    const err = await rejection(p.completeStructured(req()));
    expect((err as Error).message).toBe('OpenRouter stream error: Provider overloaded');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(true);

    const b = provider([
      { kind: 'sse', events: [...tokens(['{"ok"']), { data: chatChunk({ finish: 'error' }) }, ...tokens(['x'], 50)], end: 'done' },
    ]);
    const err2 = await rejection(b.p.completeStructured(req()));
    expect((err2 as Error).message).toBe('OpenRouter stream error: unknown error');
    expect(b.calls).toHaveLength(1);
    expect(b.calls[0]?.signal?.aborted).toBe(true);
  });

  it('a stream without finish_reason fails without retry or repair (AC-52)', async () => {
    for (const end of ['done', 'close'] as const) {
      const { p, calls } = provider([{ kind: 'sse', events: tokens([VALID]), end }]);
      const err = await rejection(p.completeStructured(req()));
      expect((err as Error).message).toBe('OpenRouter stream ended without a finish reason');
      expect(calls).toHaveLength(1);
    }
  });

  it('retries transport errors only before the first chunk (AC-8, AC-53)', async () => {
    const all500 = provider([{ kind: 'status', status: 500 }]);
    const err = await rejection(all500.p.completeStructured(req()));
    expect((err as { status?: number }).status).toBe(500);
    expect(all500.calls).toHaveLength(3);

    const thenOk = provider([{ kind: 'status', status: 500 }, okStream()]);
    const res = await thenOk.p.completeStructured(req());
    expect(res.data).toEqual({ ok: true });
    expect(thenOk.calls).toHaveLength(2);

    const dropped = provider([{ kind: 'sse', events: tokens(['{"ok"', ':']), end: 'drop' }, okStream()]);
    await rejection(dropped.p.completeStructured(req()));
    expect(dropped.calls).toHaveLength(1);
  });

  it('caller abort mid-stream rejects with the reason at once (AC-10); pre-aborted sends nothing (AC-11)', async () => {
    const endless = tokens(Array.from({ length: 200 }, () => ' '), 20);
    const { p, calls } = provider([{ kind: 'sse', events: endless, end: 'stall' }]);
    const ctl = new AbortController();
    const reason = new Error('cancelled by test');
    const pending = rejection(p.completeStructured(req({ signal: ctl.signal })));
    await sleep(80);
    const t0 = Date.now();
    ctl.abort(reason);
    expect(await pending).toBe(reason);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(true);

    const pre = provider([okStream()]);
    expect(await rejection(pre.p.completeStructured(req({ signal: AbortSignal.abort(reason) })))).toBe(reason);
    expect(pre.calls).toHaveLength(0);
  });

  it('the caller signal reaches the schema-repair attempt (AC-9)', async () => {
    const endless = tokens(Array.from({ length: 200 }, () => ' '), 20);
    const { p, calls } = provider([okStream('nope'), { kind: 'sse', events: endless, end: 'stall' }]);
    const ctl = new AbortController();
    const reason = new Error('stop');
    const pending = rejection(p.completeStructured(req({ signal: ctl.signal })));
    while (calls.length < 2) await sleep(5);
    await sleep(30);
    ctl.abort(reason);
    expect(await pending).toBe(reason);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.signal?.aborted).toBe(true);
  });

  it('listModels has a deadline and uses the injected fetch (AC-12, AC-13)', async () => {
    expect(LIST_MODELS_TIMEOUT_MS).toBe(15_000);
    const { p, calls } = provider([{ kind: 'stall-body' }], { listModelsTimeoutMs: 150 });
    const err = await rejection(p.listModels());
    expect(err).toBeInstanceOf(LlmTimeoutError);
    expect(calls[0]?.url).toBe('http://fake.local/api/v1/models');
    expect(calls[0]?.signal?.aborted).toBe(true);

    const ok = provider([
      { kind: 'json', body: { data: [{ id: 'm1', pricing: { prompt: '0.000001', completion: '0.000002' } }] } },
    ]);
    const models = await ok.p.listModels();
    expect(models[0]).toMatchObject({ id: 'm1', provider: 'openrouter' });
  });

  it('leaves no timers behind after idle and success cases', async () => {
    await sleep(0);
    const before = activeTimeouts();
    const idle = provider([{ kind: 'sse', events: tokens(['{"ok"'], 5), end: 'stall' }]);
    await rejection(idle.p.completeStructured(req()));
    const ok = provider([okStream()]);
    await ok.p.completeStructured(req());
    await sleep(0);
    expect(activeTimeouts()).toBeLessThanOrEqual(before);
  });
});
