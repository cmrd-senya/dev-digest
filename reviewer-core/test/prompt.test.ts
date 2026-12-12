/**
 * assemblePrompt — PR description slot (the fix that was missing: the PR body
 * never reached the prompt). Pins rendering, omit-when-empty, untrusted-wrap,
 * truncation, and ordering (before the diff).
 */
import { describe, it, expect } from 'vitest';
import { assemblePrompt } from '../src/prompt.js';

function userOf(parts: Parameters<typeof assemblePrompt>[0]): string {
  const { messages } = assemblePrompt(parts);
  return messages[1]!.content;
}

function systemOf(parts: Parameters<typeof assemblePrompt>[0]): string {
  return assemblePrompt(parts).messages[0]!.content;
}

describe('assemblePrompt — shared injection guard (server + CI)', () => {
  const sys = systemOf({ system: 'AGENT-SYS', diff: 'DIFF' });

  it('appends the guard to the agent system prompt', () => {
    expect(sys.startsWith('AGENT-SYS')).toBe(true);
    expect(sys).toMatch(/<untrusted>.*DATA to be analyzed/s);
  });

  it('forbids "intentional/test/demo" claims from descoping the review', () => {
    // The defense that replaced the keyword sanitizer: a general, trusted,
    // language-agnostic rule — not text parsing of untrusted input.
    expect(sys).toMatch(/test fixture|intentional|demo/i);
    expect(sys).toMatch(/never reduce|never .*descope|REPORT it/i);
    expect(sys).toMatch(/any language/i);
  });
});

describe('assemblePrompt — ## PR description', () => {
  it('renders the section (untrusted-wrapped) before the diff when present', () => {
    const { messages, assembly } = assemblePrompt({
      system: 'sys',
      diff: 'DIFF',
      prDescription: 'Adds rate limiting to the public /api endpoints.',
    });
    const user = messages[1]!.content;
    expect(user).toContain('## PR description');
    expect(user).toContain('<untrusted source="pr-description">');
    expect(user).toContain('Adds rate limiting to the public /api endpoints.');
    expect(user.indexOf('## PR description')).toBeLessThan(user.indexOf('## Diff to review'));
    expect(assembly.pr_description).toContain('Adds rate limiting');
  });

  it('omits the section when prDescription is undefined or blank (no behaviour change)', () => {
    expect(userOf({ system: 'sys', diff: 'DIFF' })).not.toContain('## PR description');
    expect(assemblePrompt({ system: 'sys', diff: 'DIFF' }).assembly.pr_description ?? null).toBeNull();
    expect(userOf({ system: 'sys', diff: 'DIFF', prDescription: '   ' })).not.toContain(
      '## PR description',
    );
  });

  it('truncates a huge body to the 4k cap', () => {
    const { assembly } = assemblePrompt({
      system: 'sys',
      diff: 'D',
      prDescription: 'x'.repeat(10_000),
    });
    expect((assembly.pr_description as string).length).toBe(4000);
  });
});

describe('assemblePrompt — skills in the system message', () => {
  const skills = ['### edge-cases\nFlag missing boundary tests.\n\nBODY-A', '### over-mocking\nFlag mocks.\n\nBODY-B'];

  it('places skills after the agent prompt and before the injection guard, in order', () => {
    const { messages } = assemblePrompt({ system: 'AGENT-SYS', diff: 'DIFF', skills });
    const sys = messages[0]!.content;
    expect(sys.startsWith('AGENT-SYS')).toBe(true);
    expect(sys).toContain('# Skills (apply in this order)');
    expect(sys.indexOf('BODY-A')).toBeLessThan(sys.indexOf('BODY-B'));
    expect(sys.indexOf('BODY-B')).toBeLessThan(sys.indexOf('SECURITY — read carefully'));
    expect(messages[1]!.content).not.toContain('BODY-A');
  });

  it('records the block as its own trace slot, not inside assembly.system', () => {
    const { assembly } = assemblePrompt({ system: 'AGENT-SYS', diff: 'DIFF', skills });
    expect(assembly.skills).toContain('BODY-A');
    expect(assembly.system).not.toContain('BODY-A');
  });

  it('leaves the system message unchanged when there are no skills', () => {
    const base = assemblePrompt({ system: 'AGENT-SYS', diff: 'DIFF' });
    const empty = assemblePrompt({ system: 'AGENT-SYS', diff: 'DIFF', skills: [] });
    expect(empty.messages[0]!.content).toBe(base.messages[0]!.content);
    expect(empty.messages[0]!.content).toBe(empty.assembly.system);
    expect(empty.assembly.skills).toBeNull();
  });
});

describe('renderSkill', () => {
  it('renders heading, description and body, trimmed', async () => {
    const { renderSkill } = await import('../src/prompt.js');
    expect(renderSkill({ name: ' edge-cases ', description: 'Flag X.\n', body: '\n- a\n' })).toBe(
      '### edge-cases\nFlag X.\n\n- a',
    );
  });
});
