import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listDocFiles } from '../src/modules/context/walk.js';
import { EXCLUDED_DIRS } from '../src/modules/repo-intel/constants.js';

/** Project Context walk (AC-1). */
describe('listDocFiles', () => {
  let root: string;
  let outside: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ctx-walk-'));
    outside = await mkdtemp(join(tmpdir(), 'ctx-out-'));
    const w = async (rel: string, body = '# x') => {
      await mkdir(join(root, rel, '..'), { recursive: true });
      await writeFile(join(root, rel), body);
    };
    await w('specs/b.md');
    await w('docs/a.mdx');
    await w('README.MD');
    await w('notes.txt');
    await w('node_modules/pkg/readme.md');
    await w('.git/info.md');
    await w('vendor/lib/x.md');
    await w('big.md', 'x'.repeat(2 * 1024 * 1024 + 1));
    await writeFile(join(outside, 'secret.md'), '# secret');
    await mkdir(join(outside, 'dir'));
    await writeFile(join(outside, 'dir', 'inner.md'), '# inner');
    await symlink(join(outside, 'secret.md'), join(root, 'link.md'));
    await symlink(join(outside, 'dir'), join(root, 'linkdir'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  it('lists Markdown files sorted, skipping excluded dirs, symlinks, non-docs and big files', async () => {
    const files = await listDocFiles(root, EXCLUDED_DIRS);
    expect(files.map((f) => f.path)).toEqual(['README.MD', 'docs/a.mdx', 'specs/b.md']);
    expect(files[0]!.size).toBe(3);
  });

  it('returns [] for a missing root', async () => {
    expect(await listDocFiles(join(root, 'nope'), EXCLUDED_DIRS)).toEqual([]);
  });
});
