import { describe, it, expect, vi } from 'vitest';
import { taskLine, withTimeout } from '../src/modules/reviews/helpers.js';

describe('withTimeout (enrichment budget)', () => {
  it('returns the work result when it settles in time', async () => {
    const onTimeout = vi.fn();
    await expect(withTimeout(Promise.resolve('ctx'), 50, 'none', onTimeout)).resolves.toBe('ctx');
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('returns the fallback and reports when the budget is exceeded', async () => {
    const onTimeout = vi.fn();
    const never = new Promise<string>(() => {});
    await expect(withTimeout(never, 10, 'none', onTimeout)).resolves.toBe('none');
    expect(onTimeout).toHaveBeenCalledOnce();
  });

  it('a rejection after the timeout is swallowed (no unhandled rejection)', async () => {
    const late = new Promise<string>((_, reject) => setTimeout(() => reject(new Error('late')), 30));
    await expect(withTimeout(late, 5, 'none')).resolves.toBe('none');
    await new Promise((r) => setTimeout(r, 50)); // let the late rejection fire
  });
});

/**
 * Unit coverage for the review task-line. The key invariant: our trusted
 * instruction always tells the model to review the whole diff and never
 * withhold a security/correctness finding — no matter what the PR text claims.
 */

describe('taskLine', () => {
  const pull = { number: 3, title: 'test: vulnerable fixture', author: 'burnjohn' } as never;

  it('names the PR being reviewed', () => {
    const line = taskLine(pull);
    expect(line).toContain('#3');
    expect(line).toContain('test: vulnerable fixture');
  });

  it('keeps the non-negotiable "never withhold security" rule', () => {
    const line = taskLine(pull);
    expect(line).toMatch(/never .*withhold .*(or downgrade )?.*security/i);
    expect(line).toMatch(/review the entire diff/i);
  });
});
