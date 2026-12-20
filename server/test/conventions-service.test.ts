import { describe, it, expect } from 'vitest';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { ConventionsService } from '../src/modules/conventions/service.js';
import { FakeConventionsStore } from './helpers/fake-conventions-store.js';
import type { StructuredRequest } from '@devdigest/shared';
import { LlmTimeoutError } from '@devdigest/reviewer-core';
import { EXTRACT_TIMEOUT_MS } from '../src/modules/conventions/constants.js';

/** Conventions use cases against in-memory ports (no Postgres, no filesystem). */

const WS = 'ws';
const USERS = [
  "import { NotFoundError } from '../errors.js';",
  '',
  'export async function getUser(id: string) {',
  "  if (!row) throw new NotFoundError('User not found');",
  '}',
].join('\n');

const GOOD = {
  rule: 'Throw NotFoundError when a row is missing',
  category: 'Error Handling',
  evidence_path: 'src/users.ts',
  evidence_snippet: "if (!row) throw new NotFoundError('User not found');",
  confidence: 0.9,
};

function setup(
  opts: { samples?: string[]; candidates?: object[]; clonePath?: string | null; structuredError?: Error } = {},
) {
  const store = new FakeConventionsStore();
  store.repos.set('r1', { fullName: 'acme/app', clonePath: opts.clonePath === undefined ? '/clone' : opts.clonePath });
  const llm = new MockLLMProvider('openai', {
    structuredBySchema: { ConventionExtraction: { candidates: opts.candidates ?? [GOOD] } },
    ...(opts.structuredError ? { structuredError: opts.structuredError } : {}),
  });
  const files: Record<string, string> = { 'src/users.ts': USERS, 'tsconfig.json': '{ "strict": true }' };
  const reads: string[] = [];
  const service = new ConventionsService({
    store,
    samples: { getConventionSamples: async () => opts.samples ?? ['src/users.ts'] },
    readFile: async (_clone, rel) => {
      reads.push(rel);
      return files[rel] ?? null;
    },
    resolveModel: async () => ({ provider: 'openai', model: 'gpt-test' }),
    llm: async () => llm,
  });
  return { service, store, llm, reads };
}

describe('ConventionsService.extract', () => {
  it('reads code-chosen files, calls the model once and stores only grounded candidates', async () => {
    const { service, llm, reads } = setup({
      candidates: [
        GOOD,
        { ...GOOD, rule: 'Fake snippet', evidence_snippet: 'throw new Error("never written")' },
        { ...GOOD, rule: 'Fragment', evidence_snippet: "throw new NotFoundError('User not found');" },
        { ...GOOD, rule: 'Unsent file', evidence_path: 'src/secret.ts' },
      ],
    });
    const { list, stats } = await service.extract(WS, 'r1');
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(1);
    expect(reads).toContain('tsconfig.json');
    expect(reads).not.toContain('src/secret.ts');
    expect(list.candidates.map((c) => c.rule)).toEqual([GOOD.rule]);
    expect(list.candidates[0]).toMatchObject({ evidence_start_line: 4, evidence_end_line: 4, status: 'pending' });
    expect(stats).toMatchObject({
      sent_files: 2,
      returned: 4,
      grounded: 1,
      added: 1,
      dropped: { snippet_not_found: 2, path_not_sampled: 1 },
      model: 'openai/gpt-test',
    });
    expect(list.run).toEqual({ sent_files: 2, returned: 4, grounded: 1, added: 1 });
    expect(list.sample_count).toBe(2);
  });

  it('does not propose a kept convention again on re-scan', async () => {
    const { service } = setup();
    const first = await service.extract(WS, 'r1');
    await service.update(WS, first.list.candidates[0]!.id, { status: 'rejected' });
    const again = await service.extract(WS, 'r1');
    expect(again.stats.added).toBe(0);
    expect(again.list.candidates.map((c) => c.status)).toEqual(['rejected']);
  });

  it('refuses without a clone or without samples, before any model call', async () => {
    const noClone = setup({ clonePath: null });
    await expect(noClone.service.extract(WS, 'r1')).rejects.toMatchObject({ code: 'conflict' });
    const noSamples = setup({ samples: [] });
    await expect(noSamples.service.extract(WS, 'r1')).rejects.toMatchObject({ code: 'conflict' });
    expect(noClone.llm.calls.length + noSamples.llm.calls.length).toBe(0);
    await expect(noClone.service.extract(WS, 'nope')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('a model timeout fails the extraction with the timeout message (SPEC-05 AC-34)', async () => {
    const { service, llm } = setup({ structuredError: new LlmTimeoutError(EXTRACT_TIMEOUT_MS) });
    await expect(service.extract(WS, 'r1')).rejects.toThrow(/Model call timed out after 120 s/);
    const req = llm.calls.find((c) => c.method === 'completeStructured')!.req as StructuredRequest<unknown>;
    expect(req.timeoutMs).toBe(120_000);
  });
});
