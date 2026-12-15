import { describe, it, expect } from 'vitest';
import { IdleWatch } from '../src/llm/idle-watch.js';
import type { LlmTimeoutError } from '../src/index.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const activeTimeouts = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

describe('IdleWatch (SPEC-05)', () => {
  it('fires first-token when no content arrives', async () => {
    const fired: LlmTimeoutError[] = [];
    const w = new IdleWatch({ idleMs: 30, firstTokenMs: 60, onTimeout: (e) => fired.push(e) });
    w.start();
    await sleep(100);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.kind).toBe('first-token');
    expect(fired[0]?.timeoutMs).toBe(60);
    w.stop();
  });

  it('content() drops the first-token timer and re-arms idle', async () => {
    const fired: LlmTimeoutError[] = [];
    const w = new IdleWatch({ idleMs: 50, firstTokenMs: 80, onTimeout: (e) => fired.push(e) });
    w.start();
    for (let i = 0; i < 6; i++) {
      await sleep(20);
      w.content();
    }
    // 120 ms elapsed: past firstTokenMs, but content kept it alive.
    expect(fired).toHaveLength(0);
    await sleep(90);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.kind).toBe('idle');
    expect(fired[0]?.timeoutMs).toBe(50);
    w.stop();
  });

  it('stop() leaves no timers and is idempotent', async () => {
    const before = activeTimeouts();
    const fired: LlmTimeoutError[] = [];
    const w = new IdleWatch({ idleMs: 30, firstTokenMs: 30, onTimeout: (e) => fired.push(e) });
    w.start();
    w.content();
    w.stop();
    w.stop();
    expect(activeTimeouts()).toBe(before);
    await sleep(60);
    expect(fired).toHaveLength(0);
  });
});
