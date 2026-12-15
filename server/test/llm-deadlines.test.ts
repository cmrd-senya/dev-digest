import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import type { LLMProvider } from '@devdigest/shared';
import { isLlmTimeout, LlmTimeoutError } from '@devdigest/reviewer-core';
import { fakeLlmFetch, type FakeFetchStep } from '../src/adapters/mocks.js';
import { OpenAIProvider } from '../src/adapters/llm/openai.js';
import { AnthropicProvider } from '../src/adapters/llm/anthropic.js';

/**
 * SPEC-05: OpenAI and Anthropic per-attempt deadlines over a fake `fetch` (AC-36).
 * The real SDKs run; the network is `fakeLlmFetch`. Real timers, ms-scale limits.
 */

const Schema = z.object({ ok: z.boolean() });

type Opts = { defaultTimeoutMs?: number; listModelsTimeoutMs?: number };

interface Case {
  name: 'OpenAIProvider' | 'AnthropicProvider';
  make: (steps: FakeFetchStep[], opts?: Opts) => { p: LLMProvider; calls: ReturnType<typeof fakeLlmFetch>['calls'] };
  defaultTimeout: number;
  /** A 200 body whose structured output fails the schema, cut by the token limit. */
  truncatedBody: unknown;
}

function openaiCompletion(content: string, finish: string) {
  return {
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 0,
    model: 'gpt-4.1',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
    usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
  };
}

function anthropicMessage(input: unknown, stop: string) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-x',
    content: [{ type: 'tool_use', id: 'tu_1', name: 'Probe', input }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 5, output_tokens: 5 },
  };
}

const CASES: Case[] = [
  {
    name: 'OpenAIProvider',
    make: (steps, opts = {}) => {
      const f = fakeLlmFetch(steps);
      return { p: new OpenAIProvider('k', { fetch: f.fetch, ...opts }), calls: f.calls };
    },
    defaultTimeout: OpenAIProvider.DEFAULT_TIMEOUT_MS,
    truncatedBody: openaiCompletion('{"ok":', 'length'),
  },
  {
    name: 'AnthropicProvider',
    make: (steps, opts = {}) => {
      const f = fakeLlmFetch(steps);
      return { p: new AnthropicProvider('k', { fetch: f.fetch, ...opts }), calls: f.calls };
    },
    defaultTimeout: AnthropicProvider.DEFAULT_TIMEOUT_MS,
    truncatedBody: anthropicMessage({ nope: 1 }, 'max_tokens'),
  },
];

const structuredReq = (extra: Record<string, unknown> = {}) => ({
  model: 'm',
  schema: Schema,
  schemaName: 'Probe',
  messages: [{ role: 'user' as const, content: 'hi' }],
  ...extra,
});

async function rejection(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
}

for (const c of CASES) {
  describe(`${c.name} deadlines (SPEC-05)`, () => {
    it('a body that never ends is aborted at the attempt deadline, no retry (AC-5, AC-6, AC-7)', async () => {
      const { p, calls } = c.make([{ kind: 'stall-body' }]);
      const t0 = Date.now();
      const err = await rejection(p.completeStructured(structuredReq({ timeoutMs: 200 })));
      expect(Date.now() - t0).toBeLessThan(200 + 1_000);
      expect(isLlmTimeout(err)).toBe(true);
      expect((err as LlmTimeoutError).kind).toBe('attempt');
      expect((err as Error).message).toBe('Model call timed out after 1 s');
      expect(calls[0]?.signal?.aborted).toBe(true);
      expect(calls).toHaveLength(1);
    });

    it('headers that never come: complete() times out too (AC-2)', async () => {
      const { p, calls } = c.make([{ kind: 'stall-headers' }]);
      const err = await rejection(
        p.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 200 }),
      );
      expect(err).toBeInstanceOf(LlmTimeoutError);
      expect(calls[0]?.signal?.aborted).toBe(true);
      expect(calls).toHaveLength(1);
    });

    it('uses the provider default without req.timeoutMs (AC-3)', async () => {
      expect(c.defaultTimeout).toBe(60_000);
      const { p } = c.make([{ kind: 'stall-body' }], { defaultTimeoutMs: 150 });
      const t0 = Date.now();
      const err = await rejection(p.completeStructured(structuredReq()));
      const elapsed = Date.now() - t0;
      expect((err as LlmTimeoutError).timeoutMs).toBe(150);
      expect(elapsed).toBeGreaterThanOrEqual(140);
      expect(elapsed).toBeLessThan(1_150);
    });

    if (c.name === 'OpenAIProvider') {
      it('embed has the attempt deadline (AC-2)', async () => {
        const { p, calls } = c.make([{ kind: 'stall-body' }], { defaultTimeoutMs: 150 });
        const err = await rejection(p.embed(['a']));
        expect(err).toBeInstanceOf(LlmTimeoutError);
        expect(calls[0]?.signal?.aborted).toBe(true);
      });
    }

    it('one retry layer: 500 three times → 3 requests (AC-8)', async () => {
      const { p, calls } = c.make([{ kind: 'status', status: 500 }]);
      const err = await rejection(p.completeStructured(structuredReq({ timeoutMs: 1_000 })));
      expect((err as { status?: number }).status).toBe(500);
      expect(calls).toHaveLength(3);
    });

    it('caller abort rejects with the reason (AC-10); pre-aborted sends nothing (AC-11)', async () => {
      const { p, calls } = c.make([{ kind: 'stall-body' }]);
      const ctl = new AbortController();
      const reason = new Error('cancelled');
      const pending = rejection(p.completeStructured(structuredReq({ timeoutMs: 5_000, signal: ctl.signal })));
      while (calls.length === 0) await new Promise((r) => setTimeout(r, 5));
      ctl.abort(reason);
      expect(await pending).toBe(reason);
      expect(calls[0]?.signal?.aborted).toBe(true);
      expect(calls).toHaveLength(1);

      const pre = c.make([{ kind: 'stall-body' }]);
      expect(await rejection(pre.p.completeStructured(structuredReq({ signal: AbortSignal.abort(reason) })))).toBe(
        reason,
      );
      expect(pre.calls).toHaveLength(0);
    });

    it('listModels has its own deadline (AC-12, AC-13)', async () => {
      const { p, calls } = c.make([{ kind: 'stall-body' }], { listModelsTimeoutMs: 150 });
      const err = await rejection(p.listModels());
      expect(err).toBeInstanceOf(LlmTimeoutError);
      expect(calls[0]?.url).toContain('/models');
      expect(calls[0]?.signal?.aborted).toBe(true);
    });

    it('names truncation in the final schema error (AC-16)', async () => {
      const { p, calls } = c.make([{ kind: 'json', body: c.truncatedBody }]);
      const extra = c.name === 'OpenAIProvider' ? { maxTokens: 50 } : {};
      const err = await rejection(p.completeStructured(structuredReq(extra)));
      expect((err as Error).message).toContain('failed schema validation');
      expect((err as Error).message).toContain(
        c.name === 'OpenAIProvider' ? 'output truncated at max_tokens=50' : 'output truncated at max_tokens=4096',
      );
      expect(calls).toHaveLength(3);
    });
  });
}
