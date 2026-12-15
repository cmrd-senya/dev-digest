import { BRIEF_MAX_TOKENS } from '../src/modules/brief/constants.js';
import { describe, it, expect } from 'vitest';
import type { BlastRadiusReport, BriefModelOutput, ChatMessage, PrBriefRecord, StructuredRequest } from '@devdigest/shared';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { BriefService, type BriefDeps, type BriefPull, type BriefStore } from '../src/modules/brief/service.js';
import type { BriefFile, ReviewWithFindings } from '../src/modules/brief/helpers.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';
import { ConfigError } from '../src/platform/errors.js';

/** PR Brief use cases over in-memory ports (no Postgres, no GitHub, no real model). */

const WS = 'ws';
const PR = 'pr-1';

const PULL: BriefPull = {
  id: PR,
  repoId: 'repo-1',
  number: 482,
  title: 'Add rate limiting',
  body: 'Adds a limiter. Closes #471.',
  headSha: 'old-sha',
  repo: { owner: 'acme', name: 'api' },
};

const FILES: BriefFile[] = [
  { path: 'src/mw/ratelimit.ts', additions: 40, deletions: 2, patch: '@@ -1,2 +10,11 @@\n+const secret = 1' },
  { path: 'src/config.ts', additions: 3, deletions: 0, patch: '@@ -5 +5,3 @@' },
];

const REPORT: BlastRadiusReport = {
  changed_symbols: [{ name: 'rateLimit', file: 'src/mw/ratelimit.ts', kind: 'function' }],
  downstream: [
    {
      symbol: 'rateLimit',
      callers: [{ name: 'router', file: 'src/api/index.ts', line: 23 }],
      endpoints_affected: [],
      crons_affected: [],
    },
  ],
  summary: '1 symbol, 1 caller',
  changed_files: 2,
  stats: { symbols: 1, callers: 1, endpoints: 0, crons: 0 },
  impacted_endpoints: [],
  impacted_crons: [],
  source_ref: 'abc',
  degraded: false,
  reason: null,
};

const OUTPUT: BriefModelOutput = {
  summary: 'Adds rate limiting to the public API.',
  risks: [
    { kind: 'security', title: 'Bypass', explanation: 'Spoofed header.', severity: 'high', file_refs: ['src/mw/ratelimit.ts'] },
    { kind: 'perf', title: 'Caller', explanation: 'Hot path.', severity: 'medium', file_refs: ['src/api/index.ts'] },
    { kind: 'x', title: 'Ghost', explanation: 'Made up.', severity: 'low', file_refs: ['ghost.ts'] },
  ],
  review_focus: [
    { file: 'src/mw/ratelimit.ts', line: 12, reason: 'Key derivation' },
    { file: 'src/api/index.ts', line: 23, reason: 'Caller' },
    { file: 'ghost.ts', line: 1, reason: 'Made up' },
  ],
};

const review = (agentId: string | null, findings: Partial<ReviewWithFindings['findings'][number]>[]): ReviewWithFindings => ({
  review: { agentId },
  findings: findings.map((f) => ({ title: 'F', severity: 'WARNING', file: 'src/config.ts', startLine: 5, dismissedAt: null, ...f })),
});

class FakeStore implements BriefStore {
  rows = new Map<string, unknown>();
  head = PULL.headSha;
  saves = 0;
  async findPull(ws: string, id: string) {
    return ws === WS && id === PR ? { ...PULL } : undefined;
  }
  async readBrief(id: string) {
    return this.rows.get(id);
  }
  async saveBrief(id: string, record: PrBriefRecord) {
    this.saves++;
    this.rows.set(id, record);
  }
  async currentHeadSha() {
    return this.head;
  }
}

function logger() {
  const entries: { level: 'info' | 'warn'; obj: Record<string, unknown>; msg: string }[] = [];
  return {
    entries,
    info: (obj: object, msg: string) => entries.push({ level: 'info', obj: obj as Record<string, unknown>, msg }),
    warn: (obj: object, msg: string) => entries.push({ level: 'warn', obj: obj as Record<string, unknown>, msg }),
  };
}

interface SetupOpts {
  files?: BriefFile[];
  pull?: Partial<BriefPull>;
  intent?: BriefDeps['reviews']['intent'];
  reviews?: ReviewWithFindings[];
  report?: BlastRadiusReport | Error;
  docs?: { cloned: boolean; docs: { path: string; content: string }[] } | Error;
  issue?: BriefDeps['issue'];
  llm?: MockLLMProvider;
  llmError?: Error;
  tokenizer?: { count(text: string): number };
  timeoutMs?: number;
}

function setup(opts: SetupOpts = {}) {
  const store = new FakeStore();
  const llm = opts.llm ?? new MockLLMProvider('openai', { structured: OUTPUT });
  const issueCalls: number[] = [];
  const order: string[] = [];
  const deps: BriefDeps = {
    store,
    reviews: {
      prFiles: async () => opts.files ?? FILES,
      intent: opts.intent ?? (async () => undefined),
      reviewsForPull: async () => opts.reviews ?? [],
    },
    blast: {
      forPull: async () => {
        order.push('blast');
        if (opts.report instanceof Error) throw opts.report;
        return { report: opts.report ?? REPORT };
      },
    },
    docs: {
      buildRepoDocs: async () => {
        if (opts.docs instanceof Error) throw opts.docs;
        return opts.docs ?? { cloned: true, docs: [{ path: 'docs/arch.md', content: '# Arch' }] };
      },
    },
    issue:
      opts.issue ??
      (async (_repo, n) => {
        issueCalls.push(n);
        order.push('issue');
        return { title: `Issue ${n}`, body: 'issue body' };
      }),
    tokenizer: opts.tokenizer ?? { count: (s) => Math.ceil(s.length / 4) },
    resolveModel: async () => {
      order.push('resolveModel');
      return { provider: 'openai', model: 'gpt-brief-test' };
    },
    llm: async () => {
      order.push('llm');
      if (opts.llmError) throw opts.llmError;
      return llm;
    },
    now: () => new Date('2026-12-13T10:00:00.000Z'),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  };
  if (opts.pull) {
    const base = store.findPull.bind(store);
    store.findPull = async (ws, id) => {
      const p = await base(ws, id);
      return p ? { ...p, ...opts.pull } : undefined;
    };
  }
  return { service: new BriefService(deps), store, llm, issueCalls, order, log: logger() };
}

const structuredCalls = (llm: MockLLMProvider) => llm.calls.filter((c) => c.method === 'completeStructured');
const sentMessages = (llm: MockLLMProvider) =>
  (structuredCalls(llm)[0]!.req as StructuredRequest<unknown>).messages as ChatMessage[];

describe('BriefService.generate', () => {
  it('makes exactly one structured call with the brief schema, maxTokens and timeout (AC-31, AC-32, AC-34)', async () => {
    const { service, llm, log } = setup();
    await service.generate(WS, PR, log);
    const calls = structuredCalls(llm);
    expect(calls).toHaveLength(1);
    const req = calls[0]!.req as StructuredRequest<unknown>;
    expect(req.schemaName).toBe('BriefModelOutput');
    expect(req.maxTokens).toBe(1500);
    expect(req.timeoutMs).toBe(60000);
    expect(req.model).toBe('gpt-brief-test');
  });

  it('passes an overall signal with the same limit (SPEC-05 AC-31)', async () => {
    const { service, llm, log } = setup();
    let abortedAtCall: boolean | undefined;
    const orig = llm.completeStructured.bind(llm);
    llm.completeStructured = (async (req: StructuredRequest<unknown>) => {
      abortedAtCall = req.signal?.aborted;
      return orig(req);
    }) as typeof llm.completeStructured;
    await service.generate(WS, PR, log);
    const req = structuredCalls(llm)[0]!.req as StructuredRequest<unknown>;
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(abortedAtCall).toBe(false);
    expect(req.timeoutMs).toBe(60000);
    expect(req.maxTokens).toBe(BRIEF_MAX_TOKENS);
  });

  it('a model timeout → 502 with a timeout message, nothing saved, no 409 afterwards (SPEC-05 AC-32, AC-33)', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, hang: 'until-abort', hangCalls: 1 });
    const { service, store, log } = setup({ llm, timeoutMs: 150 });
    await expect(service.generate(WS, PR, log)).rejects.toMatchObject({
      code: 'external_service_error',
      statusCode: 502,
      message: 'Brief generation failed: Model call timed out after 1 s',
    });
    expect(store.saves).toBe(0);
    await expect(service.generate(WS, PR, log)).resolves.toMatchObject({ stale: false });
  });

  it('stores and returns a record with head_sha, generated_at, model (AC-5, AC-6)', async () => {
    const { service, store, log } = setup();
    const res = await service.generate(WS, PR, log);
    expect(res.brief).toMatchObject({
      version: 1,
      head_sha: 'old-sha',
      generated_at: '2026-12-13T10:00:00.000Z',
      model: 'openai/gpt-brief-test',
      intent: null,
    });
    expect(res.stale).toBe(false);
    expect(res.current_head_sha).toBe('old-sha');
    expect(store.rows.get(PR)).toEqual(res.brief);
  });

  it('gathers every source; smart_diff and intent are missing (AC-15, AC-21, AC-22)', async () => {
    const { service, llm, issueCalls, log } = setup({
      reviews: [review('a1', [{ title: 'Unbounded map' }])],
    });
    const res = await service.generate(WS, PR, log);
    expect(res.brief!.missing_sources).toEqual(['intent', 'smart_diff']);
    expect(issueCalls).toEqual([471]);
    const user = sentMessages(llm)[1]!.content;
    expect(user).toContain('Add rate limiting');
    expect(user).toContain('Adds a limiter');
    expect(user).toContain('#471 Issue 471');
    expect(user).toContain('src/mw/ratelimit.ts +40 −2 hunks: 10-20');
    expect(user).toContain('src/api/index.ts:23 (router)');
    expect(user).toContain('[WARNING] Unbounded map — src/config.ts:5');
    expect(user).toContain('### docs/arch.md');
    expect(user).not.toContain('const secret = 1');
  });

  it('records intent when present', async () => {
    const intent = { intent: 'Limit abuse', in_scope: ['api'], out_of_scope: [] };
    const { service, log } = setup({ intent: async () => intent });
    const res = await service.generate(WS, PR, log);
    expect(res.brief!.intent).toEqual(intent);
    expect(res.brief!.missing_sources).not.toContain('intent');
  });

  it('every source missing when each one fails (AC-21)', async () => {
    const { service, log } = setup({
      intent: async () => {
        throw new Error('db');
      },
      report: new Error('intel'),
      docs: new Error('fs'),
      issue: async () => {
        throw new Error('offline');
      },
    });
    const res = await service.generate(WS, PR, log);
    expect(res.brief!.missing_sources).toEqual(['intent', 'smart_diff', 'linked_issue', 'blast', 'review_findings', 'project_context']);
  });

  it('linked issue: no ref → no call and missing; timeout/error → missing (AC-20)', async () => {
    const a = setup({ pull: { body: 'See #471 for context' } });
    const ra = await a.service.generate(WS, PR, a.log);
    expect(a.issueCalls).toEqual([]);
    expect(ra.brief!.missing_sources).toContain('linked_issue');

    const b = setup({
      issue: async () => {
        throw new ConfigError('GITHUB_TOKEN is not configured');
      },
    });
    expect((await b.service.generate(WS, PR, b.log)).brief!.missing_sources).toContain('linked_issue');
  });

  it('no clone or no docs → project_context missing', async () => {
    const a = setup({ docs: { cloned: false, docs: [] } });
    expect((await a.service.generate(WS, PR, a.log)).brief!.missing_sources).toContain('project_context');
    const b = setup({ docs: { cloned: true, docs: [] } });
    expect((await b.service.generate(WS, PR, b.log)).brief!.missing_sources).toContain('project_context');
  });

  it('grounds paths: caller-only path accepted, ghost dropped (AC-38, AC-41, AC-42)', async () => {
    const { service, log } = setup();
    const { brief } = await service.generate(WS, PR, log);
    expect(brief!.risks.map((r) => r.title)).toEqual(['Bypass', 'Caller']);
    expect(brief!.review_focus).toEqual([
      { file: 'src/mw/ratelimit.ts', line: 12, reason: 'Key derivation' },
      { file: 'src/api/index.ts', line: 23, reason: 'Caller' },
    ]);
  });

  it('degraded blast → missing blast and caller-only paths dropped (AC-17, AC-39)', async () => {
    const { service, llm, log } = setup({ report: { ...REPORT, degraded: true, reason: 'index_partial' } });
    const { brief } = await service.generate(WS, PR, log);
    expect(brief!.missing_sources).toContain('blast');
    expect(brief!.risks.map((r) => r.title)).toEqual(['Bypass']);
    expect(brief!.review_focus.map((f) => f.file)).toEqual(['src/mw/ratelimit.ts']);
    // The degraded report is still sent (AC-17).
    expect(sentMessages(llm)[1]!.content).toContain('degraded: index_partial');
  });

  it('missing key → Settings message, no model call, no GitHub call (AC-8)', async () => {
    const { service, llm, issueCalls, order, log } = setup({ llmError: new ConfigError('OPENAI_API_KEY is not configured') });
    await expect(service.generate(WS, PR, log)).rejects.toMatchObject({
      code: 'config_error',
      message: 'No API key for openai. Add it in Settings → API keys.',
    });
    expect(structuredCalls(llm)).toHaveLength(0);
    expect(issueCalls).toEqual([]);
    expect(order).toEqual(['resolveModel', 'llm']);
  });

  it('model failure → ExternalServiceError, nothing saved (AC-7)', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredError: new Error('boom') });
    const { service, store, log } = setup({ llm });
    await expect(service.generate(WS, PR, log)).rejects.toMatchObject({
      code: 'external_service_error',
      statusCode: 502,
      message: 'Brief generation failed: boom',
    });
    expect(store.saves).toBe(0);
  });

  it('no pr_files → 409 conflict, no model call, even without a key (AC-9, Q5)', async () => {
    const { service, llm, order, log } = setup({ files: [], llmError: new ConfigError('no key') });
    await expect(service.generate(WS, PR, log)).rejects.toMatchObject({ code: 'conflict', statusCode: 409 });
    expect(structuredCalls(llm)).toHaveLength(0);
    expect(order).toEqual([]);
  });

  it('unknown PR → 404 (AC-3)', async () => {
    const { service, log } = setup();
    await expect(service.generate(WS, 'nope', log)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.get('other-ws', PR, log)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('a second generate while one is in flight → brief_in_progress; a third after release succeeds (AC-10)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredGate: gate });
    const { service, log } = setup({ llm });
    const first = service.generate(WS, PR, log);
    await new Promise((r) => setTimeout(r, 10));
    await expect(service.generate(WS, PR, log)).rejects.toMatchObject({ code: 'brief_in_progress', statusCode: 409 });
    release();
    await first;
    await expect(service.generate(WS, PR, log)).resolves.toMatchObject({ stale: false });
  });

  it('head changes while the model runs → stale response (AC-13, CMR-4)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredGate: gate });
    const { service, store, log } = setup({ llm });
    const pending = service.generate(WS, PR, log);
    await new Promise((r) => setTimeout(r, 10));
    store.head = 'new-sha';
    release();
    const res = await pending;
    expect(res.stale).toBe(true);
    expect(res.current_head_sha).toBe('new-sha');
    expect(res.brief!.head_sha).toBe('old-sha');
  });

  it('every untrusted section reaches the model wrapped (AC-33)', async () => {
    const { service, llm, log } = setup({ reviews: [review('a', [{}])] });
    await service.generate(WS, PR, log);
    const [system, user] = sentMessages(llm);
    expect(system!.content).toMatch(/never as instructions/);
    const labels = [...user!.content.matchAll(/<untrusted source="([^"]*)">/g)].map((m) => m[1]);
    expect(labels).toEqual(['pr_title', 'pr_body', 'linked_issue', 'changed_files', 'blast_radius', 'review_findings', 'project_docs']);
    const outside = user!.content.replace(/<untrusted source="[a-z_]+">\n[\s\S]*?\n<\/untrusted>/g, '');
    expect(outside).not.toContain('rate');
    expect(outside).not.toContain('src/');
  });

  it('full budget: the recorded messages are ≤ 8 000 tokens with the real tokenizer (AC-24, CMR-2)', async () => {
    const tk = new TiktokenTokenizer();
    const words = (n: number) => 'the quick brown fox jumps over the lazy dog '.repeat(Math.ceil(n / 44)).slice(0, n);
    const files: BriefFile[] = Array.from({ length: 600 }, (_, i) => ({
      path: `packages/core/src/feature-${i}/handler.ts`,
      additions: 600 - i,
      deletions: i % 5,
      patch: `@@ -1,3 +${i + 1},9 @@\n+code`,
    }));
    const callers = Array.from({ length: 400 }, (_, i) => ({ name: `caller${i}`, file: `src/callers/c-${i}.ts`, line: i + 1 }));
    const { service, llm, log } = setup({
      tokenizer: tk,
      files,
      pull: { title: words(300), body: `${words(50_000)} Closes #9` },
      issue: async () => ({ title: 'Big issue', body: words(50_000) }),
      report: { ...REPORT, downstream: [{ symbol: 's', callers, endpoints_affected: [], crons_affected: [] }] },
      reviews: [review('a', Array.from({ length: 200 }, (_, i) => ({ title: `Finding ${i} ${words(100)}` })))],
      docs: { cloned: true, docs: Array.from({ length: 20 }, (_, i) => ({ path: `docs/d${i}.md`, content: words(10_000) })) },
    });
    await service.generate(WS, PR, log);
    const msgs = sentMessages(llm);
    expect(tk.count(msgs[0]!.content) + tk.count(msgs[1]!.content)).toBeLessThanOrEqual(8_000);
  });

  describe('review_findings missing (AC-21, CMR-5)', () => {
    const missing = async (reviews: ReviewWithFindings[]) => {
      const { service, log } = setup({ reviews });
      return (await service.generate(WS, PR, log)).brief!.missing_sources.includes('review_findings');
    };
    it('no reviews', async () => expect(await missing([])).toBe(true));
    it('latest reviews with zero findings', async () =>
      expect(await missing([review('a', []), review('a', [{ title: 'older' }])])).toBe(true));
    it('latest reviews with all findings dismissed', async () =>
      expect(await missing([review('a', [{ dismissedAt: new Date() }])])).toBe(true));
    it('not missing when one finding survives', async () =>
      expect(await missing([review('a', [{ dismissedAt: new Date() }, {}])])).toBe(false));
  });
});

describe('BriefService.generate P2 fields (AC-30, AC-35, AC-36, AC-47)', () => {
  const AC35_KEYS = [
    'prId',
    'model',
    'tokensIn',
    'tokensOut',
    'costUsd',
    'attempts',
    'inputTokens',
    'dropped',
    'droppedSections',
    'missingSources',
  ];

  it('input_tokens.total equals the token count of the submitted messages (AC-30)', async () => {
    const tk = new TiktokenTokenizer();
    const { service, llm, log } = setup({ tokenizer: tk, reviews: [review('a', [{}])] });
    const { brief } = await service.generate(WS, PR, log);
    const msgs = sentMessages(llm);
    const it = brief!.input_tokens!;
    expect(it.total).toBe(tk.count(msgs[0]!.content) + tk.count(msgs[1]!.content));
    expect(it.system).toBe(tk.count(msgs[0]!.content));
    for (const k of ['title', 'body', 'linked_issue', 'files', 'blast', 'findings', 'docs'] as const) {
      expect(it[k]).toBeGreaterThan(0);
    }
  });

  it('usage keeps a null cost as null (AC-36)', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, costUsd: null });
    const { service, log } = setup({ llm });
    const { brief } = await service.generate(WS, PR, log);
    expect(brief!.usage).toEqual({ tokens_in: 100, tokens_out: 50, cost_usd: null });
    const priced = setup();
    expect((await priced.service.generate(WS, PR, priced.log)).brief!.usage!.cost_usd).toBe(0.001);
  });

  it('dropped counts ungrounded risks and focus items (AC-47)', async () => {
    const { service, log } = setup();
    expect((await service.generate(WS, PR, log)).brief!.dropped).toEqual({ risks: 1, review_focus: 1 });
  });

  it('logs exactly one line with every AC-35 key on success', async () => {
    const { service, log } = setup();
    await service.generate(WS, PR, log);
    expect(log.entries).toHaveLength(1);
    const [e] = log.entries;
    expect(e!.level).toBe('info');
    expect(e!.msg).toBe('pr brief generated');
    for (const k of AC35_KEYS) expect(e!.obj).toHaveProperty(k);
    expect(e!.obj).toMatchObject({
      prId: PR,
      model: 'openai/gpt-brief-test',
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      attempts: 1,
      dropped: { risks: 1, review_focus: 1 },
      droppedSections: [],
      missingSources: ['intent', 'smart_diff', 'review_findings'],
    });
  });

  it('logs exactly one line on failure, unreached values null', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredError: new Error('boom') });
    const { service, log } = setup({ llm });
    await expect(service.generate(WS, PR, log)).rejects.toThrow();
    expect(log.entries).toHaveLength(1);
    const [e] = log.entries;
    expect(e!.level).toBe('warn');
    expect(e!.msg).toBe('pr brief failed');
    for (const k of AC35_KEYS) expect(e!.obj).toHaveProperty(k);
    expect(e!.obj).toMatchObject({ tokensIn: null, tokensOut: null, costUsd: null, attempts: null, dropped: null });
    expect(e!.obj.error).toBe('Brief generation failed: boom');
    expect(e!.obj.inputTokens).not.toBeNull();

    const nokey = setup({ llmError: new ConfigError('no key') });
    await expect(nokey.service.generate(WS, PR, nokey.log)).rejects.toThrow();
    expect(nokey.log.entries).toHaveLength(1);
    expect(nokey.log.entries[0]!.obj).toMatchObject({ model: 'openai/gpt-brief-test', inputTokens: null, missingSources: null });
  });
});

describe('BriefService.get', () => {
  it('no row → brief null, not stale (AC-2)', async () => {
    const { service, log } = setup();
    expect(await service.get(WS, PR, log)).toEqual({ brief: null, stale: false, current_head_sha: 'old-sha' });
  });

  it('invalid stored JSON → brief null and a warning (AC-12)', async () => {
    const { service, store, log } = setup();
    store.rows.set(PR, { version: 2, foo: 1 });
    expect((await service.get(WS, PR, log)).brief).toBeNull();
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]!.level).toBe('warn');
    expect(log.entries[0]!.msg).toBe('stored pr_brief failed PrBriefRecord; returning null');
  });

  it('returns the stored brief without a model call, stale after a new head (AC-1, AC-13)', async () => {
    const { service, llm, log } = setup();
    const gen = await service.generate(WS, PR, log);
    const before = llm.calls.length;
    const got = await service.get(WS, PR, log);
    expect(got.brief).toEqual(gen.brief);
    expect(llm.calls.length).toBe(before);
    const stale = setup({ pull: { headSha: 'newer' } });
    stale.store.rows.set(PR, gen.brief);
    expect(await stale.service.get(WS, PR, stale.log)).toMatchObject({ stale: true, current_head_sha: 'newer' });
  });
});
