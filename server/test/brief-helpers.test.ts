import { describe, it, expect } from 'vitest';
import type { BlastRadiusReport, BriefModelOutput, BriefSource, ChatMessage } from '@devdigest/shared';
import {
  blastCallers,
  buildBlastSection,
  buildDocsSection,
  buildFilesSection,
  buildFindingsSection,
  clip,
  enforceTotalBudget,
  fitText,
  formatRanges,
  groundBrief,
  hunkRanges,
  isStale,
  latestFindings,
  normalizePath,
  parseLinkedIssueRef,
  type BriefFile,
  type Count,
  type HunkRange,
} from '../src/modules/brief/helpers.js';
import {
  BRIEF_RATE_LIMIT,
  FILE_ENTRY_MAX_TOKENS,
  INPUT_BUDGET_TOKENS,
  MAX_RANGES_PER_FILE,
  SECTION_HEADINGS,
  SECTION_QUOTAS,
  TRUNCATION_MARKER,
  type DropKey,
} from '../src/modules/brief/constants.js';
import { buildBriefMessages } from '../src/modules/brief/prompt.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';

/** PR Brief pure helpers (SPEC-04): sections, budget, grounding. No DB, no model. */

const count: Count = (s) => Math.ceil(s.length / 4);
const tiktoken = new TiktokenTokenizer();
const real: Count = (s) => tiktoken.count(s);

const ALL_MISSING: BriefSource[] = ['intent', 'smart_diff', 'linked_issue', 'blast', 'review_findings', 'project_context'];

function report(over: Partial<BlastRadiusReport> = {}): BlastRadiusReport {
  return {
    changed_symbols: [{ name: 'rateLimit', file: 'src/mw/ratelimit.ts', kind: 'function' }],
    downstream: [
      {
        symbol: 'rateLimit',
        callers: [
          { name: 'router', file: 'src/api/index.ts', line: 23 },
          { name: 'router', file: 'src/api/index.ts', line: 23 },
          { name: 'admin', file: 'src/admin.ts', line: 7 },
        ],
        endpoints_affected: [],
        crons_affected: [],
      },
    ],
    summary: '1 symbol, 2 callers',
    changed_files: 1,
    stats: { symbols: 1, callers: 2, endpoints: 0, crons: 0 },
    impacted_endpoints: [],
    impacted_crons: [],
    source_ref: 'abc',
    degraded: false,
    reason: null,
    ...over,
  };
}

const big = (n: number, word = 'lorem ipsum dolor sit amet ') => word.repeat(Math.ceil(n / word.length)).slice(0, n);

describe('normalizePath (AC-37)', () => {
  it('trims, strips backticks, leading ./ and /', () => {
    expect(normalizePath('  `./src/a.ts`  ')).toBe('src/a.ts');
    expect(normalizePath('/src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('.//./src/a.ts')).toBe('src/a.ts');
    expect(normalizePath('``src/a.ts``')).toBe('src/a.ts');
  });
  it('keeps a/ prefixes and case', () => {
    expect(normalizePath('a/src/A.ts')).toBe('a/src/A.ts');
  });
});

describe('hunkRanges (AC-16, AC-44)', () => {
  it('parses new-side ranges from headers only', () => {
    const patch = '@@ -1,3 +10,4 @@ fn\n+code\n-old\n@@ -20 +30 @@\n x\n@@ -5,2 +40,0 @@\n-gone';
    expect(hunkRanges(patch)).toEqual([
      { start: 10, end: 13 },
      { start: 30, end: 30 },
    ]);
  });
  it('null (binary) patch → no ranges', () => {
    expect(hunkRanges(null)).toEqual([]);
  });
  it('ignores body lines that look like headers', () => {
    expect(hunkRanges('@@ -1 +1 @@\n+@@ -1 +99,5 @@')).toEqual([{ start: 1, end: 1 }]);
  });
  it('formatRanges caps the list', () => {
    const r: HunkRange[] = Array.from({ length: 14 }, (_, i) => ({ start: i * 10, end: i * 10 + 2 }));
    const s = formatRanges(r);
    expect(s.startsWith('0-2, 10-12')).toBe(true);
    expect(s.endsWith('+2 more ranges')).toBe(true);
    expect(formatRanges([{ start: 5, end: 5 }])).toBe('5');
  });
});

describe('parseLinkedIssueRef (Q2)', () => {
  it('matches closing keywords', () => {
    expect(parseLinkedIssueRef('Add rate limiting. Closes #471.')).toBe(471);
    expect(parseLinkedIssueRef('fixes: #12')).toBe(12);
    expect(parseLinkedIssueRef('Resolved #3')).toBe(3);
  });
  it('no keyword or bare #N → null', () => {
    expect(parseLinkedIssueRef('See #471')).toBeNull();
    expect(parseLinkedIssueRef(null)).toBeNull();
    expect(parseLinkedIssueRef('prefixes #4')).toBeNull();
  });
});

describe('fitText (AC-25)', () => {
  it('keeps short text untouched', () => {
    const r = fitText({ heading: '## T', label: 'pr_title', body: 'hello', quota: 100, count });
    expect(r.truncated).toBe(false);
    expect(r.text).toContain('hello');
    expect(r.tokens).toBe(count(r.text));
  });
  it('truncates with the marker inside the wrapper and fits the quota', () => {
    const r = fitText({ heading: '## B', label: 'pr_body', body: big(20_000), quota: 300, count });
    expect(r.truncated).toBe(true);
    expect(r.tokens).toBeLessThanOrEqual(300);
    expect(r.text).toMatch(new RegExp(`\\n\\[truncated by DevDigest\\]\\n</untrusted>$`));
    expect(r.tokens).toBeGreaterThan(280);
  });
  it('works with the real tokenizer', () => {
    const r = fitText({ heading: '## B', label: 'pr_body', body: big(50_000), quota: SECTION_QUOTAS.body, count: real });
    expect(r.truncated).toBe(true);
    expect(real(r.text)).toBeLessThanOrEqual(SECTION_QUOTAS.body);
    expect(r.text).toContain(TRUNCATION_MARKER);
  });
});

const file = (path: string, additions: number, deletions: number, patch: string | null = '@@ -1 +1,3 @@'): BriefFile => ({
  path,
  additions,
  deletions,
  patch,
});

describe('buildFilesSection (AC-24, AC-26)', () => {
  it('sorts by churn, ties by path, and prints hunk ranges', () => {
    const r = buildFilesSection(
      [file('b.ts', 1, 1), file('a.ts', 1, 1), file('big.ts', 50, 3, '@@ -1,2 +12,7 @@\n+x'), file('img.png', 0, 0, null)],
      SECTION_QUOTAS.files,
      count,
    );
    const lines = r.text.split('\n');
    expect(lines[0]).toBe(SECTION_HEADINGS.files);
    expect(lines[2]).toBe('big.ts +50 −3 hunks: 12-18');
    expect(lines[3]).toMatch(/^a\.ts/);
    expect(lines[4]).toMatch(/^b\.ts/);
    expect(lines[5]).toBe('img.png +0 −0 (no patch)');
    expect(r.text).not.toContain('+x');
  });

  it('replaces the tail with "+N more files, +X −Y"', () => {
    const files = Array.from({ length: 300 }, (_, i) => file(`src/module-${String(i).padStart(3, '0')}/index.ts`, 300 - i, 1));
    const r = buildFilesSection(files, 400, count);
    expect(r.tokens).toBeLessThanOrEqual(400);
    const tail = /\+(\d+) more files, \+(\d+) −(\d+)\n<\/untrusted>$/.exec(r.text);
    expect(tail).not.toBeNull();
    const omitted = Number(tail![1]);
    const shown = r.text.split('\n').filter((l) => l.startsWith('src/module-'));
    expect(shown.length + omitted).toBe(300);
    const rest = files.slice(shown.length);
    expect(Number(tail![2])).toBe(rest.reduce((s, f) => s + f.additions, 0));
    expect(Number(tail![3])).toBe(rest.length);
  });

  it('caps a pathological file line and keeps the top-churn file first (CMR-7)', () => {
    const hunks = Array.from({ length: 5_000 }, (_, i) => `@@ -${i * 10} +${i * 10},2 @@`).join('\n');
    const longPath = `src/${'segment-name/'.repeat(231)}x.ts`; // ~3 000 chars
    const files = [
      ...Array.from({ length: 298 }, (_, i) => file(`f${i}.ts`, 1, 0)),
      file('huge.ts', 10_000, 0, hunks),
      file(longPath, 5_000, 0),
    ];
    const r = buildFilesSection(files, SECTION_QUOTAS.files, real);
    expect(real(r.text)).toBeLessThanOrEqual(SECTION_QUOTAS.files);
    const lines = r.text.split('\n');
    expect(lines[2]!.startsWith('huge.ts +10000 −0 hunks: ')).toBe(true);
    expect(lines[2]).toContain(`+${5_000 - MAX_RANGES_PER_FILE} more ranges`);
    expect(real(lines[2]!)).toBeLessThanOrEqual(FILE_ENTRY_MAX_TOKENS);
    expect(lines[3]!.startsWith('src/segment-name/')).toBe(true);
    expect(lines[3]!.endsWith('…')).toBe(true);
    expect(real(lines[3]!)).toBeLessThanOrEqual(FILE_ENTRY_MAX_TOKENS);
  });
});

describe('buildBlastSection (AC-17, AC-27)', () => {
  it('includes summary, degraded, symbols and unique callers in report order', () => {
    const r = buildBlastSection(report(), SECTION_QUOTAS.blast, count, { includeCallers: true });
    expect(r.text).toContain('summary: 1 symbol, 2 callers');
    expect(r.text).toContain('degraded: no');
    expect(r.text).toContain('- rateLimit function src/mw/ratelimit.ts');
    expect(r.text.indexOf('src/api/index.ts:23')).toBeLessThan(r.text.indexOf('src/admin.ts:7'));
    expect(r.text.match(/src\/api\/index\.ts:23/g)).toHaveLength(1);
    expect(r.omittedCallers).toBe(0);
  });

  it('stops callers at the quota and reports the omitted count', () => {
    const callers = Array.from({ length: 400 }, (_, i) => ({ name: `c${i}`, file: `src/callers/file-${i}.ts`, line: i + 1 }));
    const rep = report({ downstream: [{ symbol: 's', callers, endpoints_affected: [], crons_affected: [] }] });
    const r = buildBlastSection(rep, SECTION_QUOTAS.blast, count, { includeCallers: true });
    expect(r.tokens).toBeLessThanOrEqual(SECTION_QUOTAS.blast);
    expect(r.omittedCallers).toBeGreaterThan(0);
    expect(r.text).toContain(`+${r.omittedCallers} more callers`);
    const shown = r.text.split('\n').filter((l) => l.startsWith('- src/callers/'));
    expect(shown.length + r.omittedCallers).toBe(400);
    expect(shown[0]).toBe('- src/callers/file-0.ts:1 (c0)');
  });

  it('without callers prints no caller lines; degraded reason is shown', () => {
    const r = buildBlastSection(report({ degraded: true, reason: 'no_data' }), 1_200, count, { includeCallers: false });
    expect(r.text).toContain('degraded: no_data');
    expect(r.text).not.toContain('src/api/index.ts:23');
    expect(blastCallers(report())).toHaveLength(2);
  });
});

describe('findings (AC-18, Q9)', () => {
  const d = new Date();
  const reviews = [
    {
      review: { agentId: 'a1' },
      findings: [
        { title: 'new-a1-sugg', severity: 'SUGGESTION', file: 'x.ts', startLine: 1, dismissedAt: null },
        { title: 'new-a1-dismissed', severity: 'CRITICAL', file: 'x.ts', startLine: 2, dismissedAt: d },
        { title: 'new-a1-crit', severity: 'CRITICAL', file: 'y.ts', startLine: 3, dismissedAt: null },
      ],
    },
    { review: { agentId: null }, findings: [{ title: 'null-agent', severity: 'WARNING', file: 'z.ts', startLine: 4, dismissedAt: null }] },
    { review: { agentId: 'a1' }, findings: [{ title: 'old-a1', severity: 'CRITICAL', file: 'x.ts', startLine: 9, dismissedAt: null }] },
    { review: { agentId: null }, findings: [{ title: 'old-null', severity: 'CRITICAL', file: 'x.ts', startLine: 9, dismissedAt: null }] },
  ];

  it('takes the latest review per agent and excludes dismissed findings', () => {
    const f = latestFindings(reviews);
    expect(f.map((x) => x.title)).toEqual(['new-a1-sugg', 'new-a1-crit', 'null-agent']);
    expect(f[1]).toEqual({ title: 'new-a1-crit', severity: 'CRITICAL', file: 'y.ts', line: 3 });
  });

  it('sorts by severity then input order, with a tail line', () => {
    const r = buildFindingsSection(latestFindings(reviews), 1_000, count);
    const lines = r.text.split('\n').filter((l) => l.startsWith('- ['));
    expect(lines).toEqual(['- [CRITICAL] new-a1-crit — y.ts:3', '- [WARNING] null-agent — z.ts:4', '- [SUGGESTION] new-a1-sugg — x.ts:1']);
    const many = Array.from({ length: 200 }, (_, i) => ({ title: `finding number ${i}`, severity: 'WARNING', file: 'a.ts', line: i }));
    const r2 = buildFindingsSection(many, 1_000, count);
    expect(r2.tokens).toBeLessThanOrEqual(1_000);
    expect(r2.text).toMatch(/\+\d+ more findings\n<\/untrusted>$/);
  });

  it('empty list → empty section', () => {
    expect(buildFindingsSection([], 1_000, count).text).toBe('');
  });
});

describe('buildDocsSection (AC-25, AC-28)', () => {
  it('drops docs from the end and truncates an oversized doc', () => {
    const docs = [
      { path: 'docs/a.md', content: big(1_200) },
      { path: 'docs/b.md', content: big(1_200) },
      { path: 'docs/c.md', content: big(1_200) },
      { path: 'docs/d.md', content: big(1_200) },
    ];
    const r = buildDocsSection(docs, 1_000, count);
    expect(r.tokens).toBeLessThanOrEqual(1_000);
    expect(r.sent).toEqual(['docs/a.md', 'docs/b.md', 'docs/c.md']);
    const huge = buildDocsSection([{ path: 'docs/huge.md', content: big(40_000) }, { path: 'docs/z.md', content: 'z' }], 1_000, count);
    expect(huge.sent).toEqual(['docs/huge.md']);
    expect(huge.text).toContain(TRUNCATION_MARKER);
    expect(huge.tokens).toBeLessThanOrEqual(1_000);
  });
});

describe('quotas (AC-24)', () => {
  it('sum to the 8 000 budget', () => {
    expect(Object.values(SECTION_QUOTAS).reduce((a, b) => a + b, 0)).toBe(INPUT_BUDGET_TOKENS);
  });
});

/** A service-like build over oversized inputs, used by the budget tests. */
function oversizedBuild(c: Count) {
  const title = fitText({ heading: SECTION_HEADINGS.title, label: 'pr_title', body: big(300), quota: SECTION_QUOTAS.title, count: c });
  const issue = fitText({
    heading: SECTION_HEADINGS.linked_issue,
    label: 'linked_issue',
    body: `#471 Title\n\n${big(50_000)}`,
    quota: SECTION_QUOTAS.linked_issue,
    count: c,
  });
  const files = buildFilesSection(
    Array.from({ length: 600 }, (_, i) => file(`packages/core/src/feature-${i}/handler.ts`, 600 - i, i % 7, `@@ -1,3 +${i},9 @@`)),
    SECTION_QUOTAS.files,
    c,
  );
  const callers = Array.from({ length: 400 }, (_, i) => ({ name: `caller${i}`, file: `src/callers/c-${i}.ts`, line: i + 1 }));
  const rep = report({ downstream: [{ symbol: 's', callers, endpoints_affected: [], crons_affected: [] }] });
  const blastFull = buildBlastSection(rep, SECTION_QUOTAS.blast, c, { includeCallers: true });
  const blastNoCallers = buildBlastSection(rep, SECTION_QUOTAS.blast, c, { includeCallers: false });
  const findings = buildFindingsSection(
    Array.from({ length: 200 }, (_, i) => ({ title: `Finding ${i} ${big(80)}`, severity: 'WARNING', file: 'a.ts', line: i })),
    SECTION_QUOTAS.findings,
    c,
  );
  const docs = buildDocsSection(
    Array.from({ length: 20 }, (_, i) => ({ path: `docs/d${i}.md`, content: big(10_000) })),
    SECTION_QUOTAS.docs,
    c,
  );
  const sections = { title, issue, files, blastFull, blastNoCallers, findings, docs };
  const build = (dropped: readonly DropKey[], bodyQuota: number): ChatMessage[] => {
    const body = fitText({ heading: SECTION_HEADINGS.body, label: 'pr_body', body: big(50_000), quota: bodyQuota, count: c });
    return buildBriefMessages({
      sections: [
        title.text,
        body.text,
        dropped.includes('linked_issue') ? '' : issue.text,
        files.text,
        dropped.includes('blast_callers') ? blastNoCallers.text : blastFull.text,
        dropped.includes('findings') ? '' : findings.text,
        dropped.includes('docs') ? '' : docs.text,
      ],
      missingSources: ALL_MISSING,
    });
  };
  return { build, sections };
}

describe('enforceTotalBudget (AC-24, AC-29)', () => {
  it('every section stays within its quota (real tokenizer)', () => {
    const { sections } = oversizedBuild(real);
    expect(real(sections.title.text)).toBeLessThanOrEqual(SECTION_QUOTAS.title);
    expect(real(sections.issue.text)).toBeLessThanOrEqual(SECTION_QUOTAS.linked_issue);
    expect(real(sections.files.text)).toBeLessThanOrEqual(SECTION_QUOTAS.files);
    expect(real(sections.blastFull.text)).toBeLessThanOrEqual(SECTION_QUOTAS.blast);
    expect(real(sections.findings.text)).toBeLessThanOrEqual(SECTION_QUOTAS.findings);
    expect(real(sections.docs.text)).toBeLessThanOrEqual(SECTION_QUOTAS.docs);
  });

  it('full budget: the complete submitted messages are ≤ 8 000 tokens (real tokenizer, CMR-2)', () => {
    const { build } = oversizedBuild(real);
    const r = enforceTotalBudget({ build, count: real, budget: INPUT_BUDGET_TOKENS, bodyQuota: SECTION_QUOTAS.body });
    expect(r.messages).toHaveLength(2);
    const total = real(r.messages[0]!.content) + real(r.messages[1]!.content);
    expect(total).toBe(r.total);
    expect(total).toBeLessThanOrEqual(INPUT_BUDGET_TOKENS);
  });

  it('drops docs → findings → linked_issue → blast_callers in order', () => {
    const { build } = oversizedBuild(count);
    const full = enforceTotalBudget({ build, count, budget: 1_000_000, bodyQuota: SECTION_QUOTAS.body });
    expect(full.droppedSections).toEqual([]);
    const seen: DropKey[][] = [];
    const spy = (d: readonly DropKey[], q: number) => {
      seen.push([...d]);
      return build(d, q);
    };
    const r = enforceTotalBudget({ build: spy, count, budget: full.total - 1, bodyQuota: SECTION_QUOTAS.body });
    expect(r.droppedSections).toEqual(['docs']);
    seen.length = 0;
    const r2 = enforceTotalBudget({ build: spy, count, budget: 2_000, bodyQuota: SECTION_QUOTAS.body });
    expect(r2.droppedSections).toEqual(['docs', 'findings', 'linked_issue', 'blast_callers']);
    expect(seen.slice(0, 5)).toEqual([
      [],
      ['docs'],
      ['docs', 'findings'],
      ['docs', 'findings', 'linked_issue'],
      ['docs', 'findings', 'linked_issue', 'blast_callers'],
    ]);
  });

  it('shrinks the body as a last resort', () => {
    const { build } = oversizedBuild(count);
    const r = enforceTotalBudget({ build, count, budget: 3_000, bodyQuota: SECTION_QUOTAS.body });
    expect(r.droppedSections).toHaveLength(4);
    expect(r.bodyQuota).toBeLessThan(SECTION_QUOTAS.body);
    expect(r.total).toBeLessThanOrEqual(3_000);
  });
});

describe('groundBrief (AC-38 … AC-46)', () => {
  const ctx = {
    prFiles: new Map<string, HunkRange[]>([
      ['src/Api.ts', [{ start: 10, end: 20 }]],
      ['img.png', []],
    ]),
    callers: new Map<string, Set<number>>([['src/caller.ts', new Set([42])]]),
  };
  const risk = (refs: string[], title = 'T') => ({ kind: ' Security ', title, explanation: 'E', severity: 'high' as const, file_refs: refs });

  it('matches paths exactly (case), drops a/ prefixes, accepts caller-only paths, counts drops', () => {
    const out: BriefModelOutput = {
      summary: 'S',
      risks: [
        risk(['src/api.ts']),
        risk(['a/src/Api.ts']),
        risk(['`./src/Api.ts`', 'src/Api.ts', 'nope.ts']),
        risk(['src/caller.ts']),
      ],
      review_focus: [
        { file: 'src/Api.ts', line: 15, reason: 'in hunk' },
        { file: 'src/Api.ts', line: 99, reason: 'outside hunk' },
        { file: 'src/caller.ts', line: 42, reason: 'caller line' },
        { file: 'src/caller.ts', line: 43, reason: 'not caller line' },
        { file: 'img.png', line: 1, reason: 'binary' },
        { file: 'ghost.ts', line: 1, reason: 'ungrounded' },
      ],
    };
    const g = groundBrief(out, ctx);
    expect(g.risks).toHaveLength(2);
    expect(g.risks[0]!.file_refs).toEqual(['src/Api.ts']);
    expect(g.risks[0]!.kind).toBe('security');
    expect(g.risks[1]!.file_refs).toEqual(['src/caller.ts']);
    expect(g.review_focus.map((f) => f.line)).toEqual([15, null, 42, null, null]);
    expect(g.dropped).toEqual({ risks: 2, review_focus: 1 });
  });

  it('caller-only path is ungrounded when callers are empty (AC-39)', () => {
    const g = groundBrief(
      { summary: 'S', risks: [risk(['src/caller.ts'])], review_focus: [{ file: 'src/caller.ts', line: 42, reason: 'r' }] },
      { prFiles: ctx.prFiles, callers: new Map() },
    );
    expect(g.risks).toEqual([]);
    expect(g.review_focus).toEqual([]);
    expect(g.dropped).toEqual({ risks: 1, review_focus: 1 });
  });

  it('caps at 6 risks / 8 focus in model order and clips texts', () => {
    const out: BriefModelOutput = {
      summary: 'x'.repeat(700),
      risks: Array.from({ length: 9 }, (_, i) => risk(['src/Api.ts'], `${i}${'t'.repeat(200)}`)),
      review_focus: Array.from({ length: 10 }, (_, i) => ({ file: 'src/Api.ts', line: null, reason: `${i}${'r'.repeat(300)}` })),
    };
    out.risks[0]!.explanation = 'e'.repeat(700);
    const g = groundBrief(out, ctx);
    expect(g.risks).toHaveLength(6);
    expect(g.risks[0]!.title.startsWith('0')).toBe(true);
    expect(g.risks[5]!.title.startsWith('5')).toBe(true);
    expect(g.review_focus).toHaveLength(8);
    expect(g.summary).toHaveLength(600);
    expect(g.summary.endsWith('…')).toBe(true);
    expect(g.risks[0]!.title).toHaveLength(120);
    expect(g.risks[0]!.explanation).toHaveLength(600);
    expect(g.review_focus[0]!.reason).toHaveLength(200);
    expect(g.dropped).toEqual({ risks: 0, review_focus: 0 });
  });

  it('clip trims and leaves short text alone', () => {
    expect(clip('  ab  ', 5)).toBe('ab');
    expect(clip('abcdef', 4)).toBe('abc…');
  });
});

describe('isStale (AC-13) and rate limit (AC-11)', () => {
  it('isStale', () => {
    expect(isStale(null, 'x')).toBe(false);
    expect(isStale({ head_sha: 'x' }, 'x')).toBe(false);
    expect(isStale({ head_sha: 'x' }, 'y')).toBe(true);
  });
  it('BRIEF_RATE_LIMIT is tighter than the global 120/min', () => {
    expect(BRIEF_RATE_LIMIT.max).toBeLessThan(120);
  });
});
