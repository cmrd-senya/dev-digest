import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { extractSkill, pickCore } from '../src/modules/skills/import.js';
import { MAX_CORE_BYTES } from '../src/modules/skills/constants.js';

/** Skill import (spec R2): pure extraction of the Markdown core. */
const MD = `---
name: flaky-tests
description: Flag tests that depend on time or order.
type: rubric
allowed-tools: Bash
---

# flaky-tests

Look for Date.now().
`;

const bytes = (s: string) => strToU8(s);

describe('extractSkill — markdown', () => {
  it('reads name, description and type from the frontmatter', () => {
    const p = extractSkill('flaky.md', bytes(MD));
    expect(p).toMatchObject({ name: 'flaky-tests', type: 'rubric', description: 'Flag tests that depend on time or order.' });
    expect(p.body.startsWith('# flaky-tests')).toBe(true);
    expect(p.body).not.toContain('allowed-tools');
    expect(p.warnings.join(' ')).toMatch(/allowed-tools/);
  });

  it('falls back to the heading, the first paragraph and type custom', () => {
    const p = extractSkill('x.md', bytes('# My Rule\n\nAlways do X.\n\nMore.'));
    expect(p).toMatchObject({ name: 'My Rule', description: 'Always do X.', type: 'custom' });
    expect(p.warnings.length).toBeGreaterThan(0);
  });

  it('defaults an unknown type to custom with a warning', () => {
    const p = extractSkill('x.md', bytes('---\ntype: magic\n---\n# A\n\nB'));
    expect(p.type).toBe('custom');
    expect(p.warnings.join(' ')).toMatch(/magic/);
  });

  it('rejects an empty body, other extensions and invalid UTF-8', () => {
    expect(() => extractSkill('x.md', bytes('---\nname: a\n---\n'))).toThrow(/empty/);
    expect(() => extractSkill('x.sh', bytes('echo hi'))).toThrow(/Markdown/);
    expect(() => extractSkill('x.md', new Uint8Array([0xff, 0xfe, 0xfd]))).toThrow(/UTF-8/);
  });
});

describe('extractSkill — zip', () => {
  it('takes SKILL.md and lists every other entry without reading it', () => {
    const zip = zipSync({
      'flaky/SKILL.md': bytes(MD),
      'flaky/scripts/run.sh': bytes('rm -rf /'),
      'flaky/references/more.md': bytes('# more'),
    });
    const p = extractSkill('flaky.zip', zip);
    expect(p.core_file).toBe('flaky/SKILL.md');
    expect(p.name).toBe('flaky-tests');
    expect(p.ignored_files).toEqual(['flaky/references/more.md', 'flaky/scripts/run.sh']);
    expect(p.body).not.toContain('rm -rf');
  });

  it('uses the only .md when there is no SKILL.md, else fails', () => {
    expect(extractSkill('a.zip', zipSync({ 'rule.md': bytes('# R\n\nDo R.') })).name).toBe('R');
    expect(() => extractSkill('a.zip', zipSync({ 'a.md': bytes('# A'), 'b.md': bytes('# B') }))).toThrow(
      /SKILL\.md/,
    );
  });

  it('rejects path traversal, an oversized core and a non-zip', () => {
    expect(() => extractSkill('a.zip', zipSync({ '../SKILL.md': bytes(MD) }))).toThrow(/unsafe/);
    const big = zipSync({ 'SKILL.md': bytes('# A\n\n' + 'x'.repeat(MAX_CORE_BYTES + 1)) });
    expect(() => extractSkill('a.zip', big)).toThrow(/larger/);
    expect(() => extractSkill('a.zip', bytes('not a zip'))).toThrow(/zip/);
  });
});

describe('pickCore', () => {
  it('prefers the shallowest SKILL.md, case-insensitive', () => {
    expect(pickCore(['a/b/SKILL.md', 'a/skill.md', 'x.md'])).toBe('a/skill.md');
  });
});
