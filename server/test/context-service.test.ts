import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ContextService, type ContextStore, type InheritedDoc } from '../src/modules/context/service.js';
import { listDocFiles } from '../src/modules/context/walk.js';
import { readContainedFile } from '../src/platform/contained-read.js';
import { EXCLUDED_DIRS } from '../src/modules/repo-intel/constants.js';
import { TRUNCATION_MARKER } from '../src/modules/context/constants.js';

/** Project Context service over an in-memory store and a temp clone. */
const WS = 'ws';
const REPO = 'repo';
const AGENT = 'agent';

class FakeStore implements ContextStore {
  clonePath: string | null = null;
  own: string[] = [];
  inherited: InheritedDoc[] = [];
  usage: { path: string; agentId: string; agentName: string }[] = [];
  attachments: { path: string; ownerKind: 'agent' | 'skill'; ownerId: string; ownerName: string }[] = [];
  docPaths: string[] = [];

  async findRepo(ws: string, id: string) {
    return ws === WS && id === REPO ? { clonePath: this.clonePath } : undefined;
  }
  async findAgent(ws: string, id: string) {
    return ws === WS && id === AGENT ? { id } : undefined;
  }
  async findSkill() {
    return undefined;
  }
  async agentDocs() {
    return this.own;
  }
  async skillDocs() {
    return [];
  }
  async inheritedDocs() {
    return this.inherited;
  }
  async replaceAgentDocs(_a: string, _r: string, paths: string[]) {
    this.own = paths;
  }
  async replaceSkillDocs() {}
  async repoUsage() {
    return this.usage;
  }
  async repoAttachments() {
    return this.attachments;
  }
  async repoDocPaths() {
    return this.docPaths;
  }
}

describe('ContextService', () => {
  let clone: string;
  let outside: string;
  let store: FakeStore;
  let service: ContextService;

  const write = async (rel: string, body: string) => {
    await mkdir(join(clone, rel, '..'), { recursive: true });
    await writeFile(join(clone, rel), body);
  };

  beforeEach(async () => {
    clone = await mkdtemp(join(tmpdir(), 'ctx-svc-'));
    outside = await mkdtemp(join(tmpdir(), 'ctx-svc-out-'));
    store = new FakeStore();
    store.clonePath = clone;
    service = new ContextService({
      store,
      readFile: readContainedFile,
      listFiles: listDocFiles,
      excludedDirs: EXCLUDED_DIRS,
      tokenizer: { count: (t) => t.length },
    });
  });

  afterEach(async () => {
    await rm(clone, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  const skillDoc = (path: string): InheritedDoc => ({ path, skillId: 's1', skillName: 'Skill' });

  describe('buildRunSpecs', () => {
    it('orders own then skill docs, dedupes, and records missing paths', async () => {
      await write('specs/a.md', 'A');
      await write('docs/b.md', 'B');
      await write('c.md', 'C');
      store.own = ['docs/b.md', 'gone.md'];
      store.inherited = [skillDoc('specs/a.md'), skillDoc('docs/b.md'), skillDoc('c.md')];
      const r = await service.buildRunSpecs(AGENT, { id: REPO, clonePath: clone });
      expect(r.read).toEqual(['docs/b.md', 'specs/a.md', 'c.md']);
      expect(r.missing).toEqual(['gone.md']);
      expect(r.specs[0]).toBe('path: docs/b.md\n\nB');
      expect(r.tokens).toBe(r.specs.reduce((n, s) => n + s.length, 0));
      expect(r.notes).toEqual([]);
    });

    it('treats a symlink escaping the clone as missing', async () => {
      await writeFile(join(outside, 'secret.md'), 'SECRET');
      await symlink(join(outside, 'secret.md'), join(clone, 'leak.md'));
      store.own = ['leak.md'];
      const r = await service.buildRunSpecs(AGENT, { id: REPO, clonePath: clone });
      expect(r.specs).toEqual([]);
      expect(r.missing).toEqual(['leak.md']);
    });

    it('truncates a doc over 20,000 tokens with the marker and a note', async () => {
      await write('big.md', 'x'.repeat(25_000));
      store.own = ['big.md'];
      const r = await service.buildRunSpecs(AGENT, { id: REPO, clonePath: clone });
      expect(r.specs[0]!.endsWith(`\n${TRUNCATION_MARKER}`)).toBe(true);
      expect(r.specs[0]!.length - `\n${TRUNCATION_MARKER}`.length).toBe(20_000);
      expect(r.notes).toEqual(['Project context: big.md truncated to 20000 tokens']);
    });

    it('skips the docs that overflow the 50,000-token block budget', async () => {
      await write('a.md', 'x'.repeat(19_000));
      await write('b.md', 'x'.repeat(19_000));
      await write('c.md', 'x'.repeat(19_000));
      await write('d.md', 'x');
      store.own = ['a.md', 'b.md', 'c.md', 'd.md'];
      const r = await service.buildRunSpecs(AGENT, { id: REPO, clonePath: clone });
      expect(r.read).toEqual(['a.md', 'b.md']);
      expect(r.notes).toEqual([
        'Project context: c.md skipped — 50000-token block budget exceeded',
        'Project context: d.md skipped — 50000-token block budget exceeded',
      ]);
      expect(r.missing).toEqual([]);
    });

    it('returns nothing without a clone or without attachments', async () => {
      store.own = ['a.md'];
      expect(await service.buildRunSpecs(AGENT, { id: REPO, clonePath: null })).toMatchObject({
        specs: [],
        read: [],
        missing: [],
      });
      store.own = [];
      expect(await service.buildRunSpecs(AGENT, { id: REPO, clonePath: clone })).toMatchObject({
        specs: [],
        read: [],
        missing: [],
      });
    });
  });

  describe('listDocs', () => {
    it('returns cloned: false without a clone', async () => {
      store.clonePath = null;
      expect(await service.listDocs(WS, REPO)).toEqual({
        cloned: false,
        docs: [],
        truncated: false,
        total_tokens: 0,
        missing: [],
      });
    });

    it('404s for a repo outside the workspace', async () => {
      await expect(service.listDocs('other', REPO)).rejects.toMatchObject({ statusCode: 404 });
    });

    it('computes tokens, categories, used-by and missing attachments', async () => {
      await write('specs/a.md', 'AAAA');
      await write('LEARNINGS.md', 'LL');
      store.usage = [
        { path: 'specs/a.md', agentId: '1', agentName: 'Zed' },
        { path: 'specs/a.md', agentId: '2', agentName: 'Amy' },
        { path: 'specs/a.md', agentId: '1', agentName: 'Zed' },
      ];
      store.attachments = [
        { path: 'specs/a.md', ownerKind: 'agent', ownerId: '1', ownerName: 'Zed' },
        { path: 'gone.md', ownerKind: 'skill', ownerId: 's', ownerName: 'Sk' },
      ];
      const list = await service.listDocs(WS, REPO);
      expect(list.cloned).toBe(true);
      expect(list.truncated).toBe(false);
      expect(list.total_tokens).toBe(6);
      expect(list.docs).toEqual([
        {
          path: 'LEARNINGS.md',
          size: 2,
          tokens: 2,
          category: 'insights',
          used_by_agents: 0,
          used_by_agent_names: [],
        },
        {
          path: 'specs/a.md',
          size: 4,
          tokens: 4,
          category: 'specs',
          used_by_agents: 2,
          used_by_agent_names: ['Amy', 'Zed'],
        },
      ]);
      expect(list.missing).toEqual([{ path: 'gone.md', owner_kind: 'skill', owner_id: 's', owner_name: 'Sk' }]);
    });

    it('caps the list at 2,000 files and sets truncated', async () => {
      await mkdir(join(clone, 'd'));
      await Promise.all(
        Array.from({ length: 2001 }, (_, i) => writeFile(join(clone, 'd', `${String(i).padStart(4, '0')}.md`), 'x')),
      );
      const list = await service.listDocs(WS, REPO);
      expect(list.truncated).toBe(true);
      expect(list.docs).toHaveLength(2000);
      expect(list.docs.at(-1)!.path).toBe('d/1999.md');
    });
  });

  describe('readDoc', () => {
    it('returns the content, or 404 when it cannot be read', async () => {
      await write('docs/x.md', '# X');
      expect(await service.readDoc(WS, REPO, 'docs/x.md')).toMatchObject({
        path: 'docs/x.md',
        content: '# X',
        tokens: 3,
        category: 'docs',
      });
      await expect(service.readDoc(WS, REPO, 'docs/none.md')).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe('buildRepoDocs (PR Brief, AC-19)', () => {
    it('no clone → cloned: false, nothing read', async () => {
      store.clonePath = null;
      store.docPaths = ['README.md'];
      expect(await service.buildRepoDocs(WS, REPO)).toEqual({ cloned: false, docs: [] });
    });

    it('de-duplicates and sorts paths by code point', async () => {
      await write('b.md', 'B');
      await write('a.md', 'A');
      await write('Z.md', 'Z');
      store.docPaths = ['b.md', 'a.md', 'b.md', 'Z.md'];
      const r = await service.buildRepoDocs(WS, REPO);
      expect(r.cloned).toBe(true);
      expect(r.docs).toEqual([
        { path: 'Z.md', content: 'Z' },
        { path: 'a.md', content: 'A' },
        { path: 'b.md', content: 'B' },
      ]);
    });

    it('skips unreadable files and paths outside the clone', async () => {
      await write('ok.md', 'ok');
      await writeFile(join(outside, 'secret.md'), 'secret');
      await symlink(join(outside, 'secret.md'), join(clone, 'link.md'));
      store.docPaths = ['gone.md', 'link.md', 'ok.md'];
      expect((await service.buildRepoDocs(WS, REPO)).docs).toEqual([{ path: 'ok.md', content: 'ok' }]);
    });

    it('404s an unknown repo', async () => {
      await expect(service.buildRepoDocs(WS, 'other')).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
