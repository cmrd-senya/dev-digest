import { describe, it, expect } from 'vitest';
import { applyChunk, isContentDelta, newAccumulator, streamErrorMessage } from '../src/llm/stream.js';
import { chatChunk } from '../../server/src/adapters/mocks.js';

describe('stream helpers (SPEC-05)', () => {
  it('isContentDelta: content and reasoning count; empty, role-only and usage-only do not', () => {
    expect(isContentDelta({ content: 'a' })).toBe(true);
    expect(isContentDelta({ reasoning: 'thinking' })).toBe(true);
    expect(isContentDelta({ reasoning_details: [{ type: 'reasoning.text', text: 'x' }] })).toBe(true);
    expect(isContentDelta({ content: '' })).toBe(false);
    expect(isContentDelta({ reasoning: '' })).toBe(false);
    expect(isContentDelta({ reasoning_details: [] })).toBe(false);
    expect(isContentDelta({ role: 'assistant' })).toBe(false);
    expect(isContentDelta({})).toBe(false);
    expect(isContentDelta(undefined)).toBe(false);
  });

  it('applyChunk concatenates in order and keeps finish_reason and usage', () => {
    const acc = newAccumulator();
    expect(applyChunk(acc, chatChunk({ role: 'assistant' })).content).toBe(false);
    expect(applyChunk(acc, chatChunk({ content: '{"a"' })).content).toBe(true);
    expect(applyChunk(acc, chatChunk({ reasoning: 'hmm' })).content).toBe(true);
    expect(applyChunk(acc, chatChunk({ content: ':1}' })).content).toBe(true);
    applyChunk(acc, chatChunk({ finish: 'stop' }));
    const usage = { prompt_tokens: 3, completion_tokens: 2, cost: 0.1 };
    expect(applyChunk(acc, { ...chatChunk({}), choices: [], usage }).content).toBe(false);
    expect(acc.raw).toBe('{"a":1}');
    expect(acc.finishReason).toBe('stop');
    expect(acc.usage).toEqual(usage);
    expect(acc.sawChunk).toBe(true);
  });

  it('applyChunk throws on both in-stream error shapes', () => {
    expect(() =>
      applyChunk(newAccumulator(), chatChunk({ error: { message: 'Provider overloaded' } })),
    ).toThrow('OpenRouter stream error: Provider overloaded');
    expect(() => applyChunk(newAccumulator(), chatChunk({ finish: 'error' }))).toThrow(
      'OpenRouter stream error: unknown error',
    );
  });

  it('streamErrorMessage maps a status-less APIError with an error object only', () => {
    const inStream = Object.assign(new Error('x'), { status: undefined, error: { message: 'boom' } });
    expect(streamErrorMessage(inStream)).toBe('OpenRouter stream error: boom');
    const noMsg = Object.assign(new Error('x'), { status: undefined, error: {} });
    expect(streamErrorMessage(noMsg)).toBe('OpenRouter stream error: unknown error');
    const conn = Object.assign(new Error('Connection error.'), { status: undefined, error: undefined });
    expect(streamErrorMessage(conn)).toBeNull();
    expect(streamErrorMessage(Object.assign(new Error('x'), { status: 500, error: {} }))).toBeNull();
    expect(streamErrorMessage(new Error('plain'))).toBeNull();
  });
});
