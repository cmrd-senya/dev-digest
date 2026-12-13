/**
 * `references.decl_file` resolution through barrel files (blast spec R6.6), and
 * the `file_facts.sites` round trip (R6.3). Real Postgres: both are SQL.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const sym = (repoId: string, path: string, name: string, exported = true) => ({
  repoId,
  path,
  name,
  kind: 'function',
  line: 1,
  endLine: 3,
  exported,
  signature: null,
  contentHash: 'h',
});
const ref = (repoId: string, fromPath: string, toSymbol: string, line: number) => ({
  repoId,
  fromPath,
  toSymbol,
  line,
  contentHash: 'h',
});

d('repo-intel repository: barrel resolution and fact sites (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repoId: string;
  let repo: RepoIntelRepository;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    const [r] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'acme', name: 'barrel', fullName: 'acme/barrel' })
      .returning();
    repoId = r!.id;
    repo = new RepoIntelRepository(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  it('resolves a reference imported through an index.ts barrel to the file behind it', async () => {
    await repo.insertSymbols([
      sym(repoId, 'ui/PRRow/PRRow.tsx', 'PRRow'),
      // Two barrels re-exporting the same name: ambiguous, stays unresolved.
      sym(repoId, 'ui/A/Widget.tsx', 'Widget'),
      sym(repoId, 'ui/B/Widget.tsx', 'Widget'),
      // A barrel that declares the name itself resolves directly, not through it.
      sym(repoId, 'ui/Own/index.ts', 'Own'),
      sym(repoId, 'ui/Own/Own.tsx', 'Own'),
    ]);
    await repo.insertReferences([
      ref(repoId, 'pages/list.tsx', 'PRRow', 10),
      ref(repoId, 'pages/list.tsx', 'Widget', 11),
      ref(repoId, 'pages/list.tsx', 'Own', 12),
      ref(repoId, 'pages/list.tsx', 'Missing', 13),
    ]);
    await repo.replaceEdges(repoId, [
      { fromFile: 'pages/list.tsx', toFile: 'ui/PRRow/index.ts' },
      { fromFile: 'ui/PRRow/index.ts', toFile: 'ui/PRRow/PRRow.tsx' },
      { fromFile: 'pages/list.tsx', toFile: 'ui/A/index.ts' },
      { fromFile: 'ui/A/index.ts', toFile: 'ui/A/Widget.tsx' },
      { fromFile: 'pages/list.tsx', toFile: 'ui/B/index.ts' },
      { fromFile: 'ui/B/index.ts', toFile: 'ui/B/Widget.tsx' },
      { fromFile: 'pages/list.tsx', toFile: 'ui/Own/index.ts' },
      { fromFile: 'ui/Own/index.ts', toFile: 'ui/Own/Own.tsx' },
    ]);

    await repo.resolveReferences(repoId, { reset: true });

    const rows = await pg.handle.db
      .select({ to: t.references.toSymbol, decl: t.references.declFile })
      .from(t.references)
      .where(eq(t.references.repoId, repoId));
    const declOf = Object.fromEntries(rows.map((r) => [r.to, r.decl]));
    expect(declOf).toEqual({
      PRRow: 'ui/PRRow/PRRow.tsx',
      Widget: null,
      Own: 'ui/Own/index.ts',
      Missing: null,
    });
  });

  it('stores and reads file_facts sites', async () => {
    const sites = [{ kind: 'endpoint' as const, value: 'GET /a', line: 3, endLine: 9 }];
    await repo.replaceFileFacts(repoId, [{ filePath: 'src/routes.ts', endpoints: ['GET /a'], crons: [], sites }]);
    expect(await repo.getFileFacts(repoId, ['src/routes.ts'])).toEqual([
      { filePath: 'src/routes.ts', endpoints: ['GET /a'], crons: [], sites },
    ]);
  });
});
