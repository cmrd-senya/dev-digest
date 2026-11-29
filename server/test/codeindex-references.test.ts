import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RipgrepCodeIndex } from '../src/adapters/codeindex/ripgrep.js';

/**
 * RipgrepCodeIndex.references — the ripgrep pre-filter must select the same
 * files the full walk would (code extensions only, ignored dirs excluded,
 * .gitignore NOT honoured), and return a stable order. Local fs + the bundled
 * rg binary only; no network.
 */
describe('RipgrepCodeIndex.references', () => {
  let root: string;
  const index = () => new RipgrepCodeIndex({ clonePathFor: () => root });
  const repo = { owner: 'acme', name: 'app' };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'dd-refs-'));
    await mkdir(join(root, 'src/b'), { recursive: true });
    await mkdir(join(root, 'node_modules/lib'), { recursive: true });
    await mkdir(join(root, 'generated'), { recursive: true });
    await writeFile(join(root, 'src/a.ts'), 'export function flush() {}\n');
    await writeFile(join(root, 'src/b/caller.ts'), 'import { flush } from "../a";\nflush();\n');
    await writeFile(join(root, 'src/z.js'), 'queue.flush();\n');
    await writeFile(join(root, 'src/notes.md'), 'call flush() here\n'); // not code
    await writeFile(join(root, 'src/other.ts'), 'noop();\n'); // no mention
    await writeFile(join(root, 'node_modules/lib/x.js'), 'flush();\n'); // ignored dir
    // .gitignore'd but still scanned, same as the walk fallback
    await writeFile(join(root, '.gitignore'), 'generated/\n');
    await writeFile(join(root, 'generated/g.ts'), 'flush();\n');
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds call sites only in code files outside ignored dirs, in path order', async () => {
    const refs = await index().references(repo, 'flush');
    expect(refs.map((r) => `${r.fromPath}:${r.line}`)).toEqual([
      'generated/g.ts:1',
      'src/b/caller.ts:2',
      'src/z.js:1',
    ]);
  });

  it('matches a qualified symbol on its member name', async () => {
    const refs = await index().references(repo, 'Queue.flush');
    expect(refs.map((r) => r.fromPath)).toContain('src/z.js');
  });

  it('returns [] when nothing mentions the symbol', async () => {
    expect(await index().references(repo, 'neverCalledAnywhere')).toEqual([]);
  });
});
