import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ConventionCandidate, ConventionStatus } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { GroundedCandidate, KeptConvention } from './helpers.js';
import type { ConventionsStore, RepoRef, StoredConvention } from './service.js';

/** Drizzle row types stay in this file (onion rule 5). */
type ConventionRow = typeof t.conventions.$inferSelect;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Row → public DTO. */
function toConventionDto(row: ConventionRow): ConventionCandidate {
  return {
    id: row.id,
    rule: row.rule,
    category: row.category,
    evidence_path: row.evidencePath ?? '',
    evidence_snippet: row.evidenceSnippet ?? '',
    evidence_start_line: row.evidenceStartLine,
    evidence_end_line: row.evidenceEndLine,
    confidence: clamp01(row.confidence ?? 0),
    accepted: row.status === 'accepted',
    status: row.status as ConventionStatus,
    created_at: row.createdAt.toISOString(),
  };
}

/**
 * Conventions data access (`conventions`, plus a workspace-scoped read of
 * `repos`). Every query is scoped by workspace; every result is mapped.
 */
export class DrizzleConventionsRepository implements ConventionsStore {
  constructor(private readonly db: Db) {}

  async findRepo(workspaceId: string, repoId: string): Promise<RepoRef | undefined> {
    const [row] = await this.db
      .select({ fullName: t.repos.fullName, clonePath: t.repos.clonePath })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }

  /** All candidates of a repo: newest run first, then by confidence. */
  async listByRepo(workspaceId: string, repoId: string): Promise<StoredConvention[]> {
    const rows = await this.db
      .select()
      .from(t.conventions)
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId)))
      .orderBy(desc(t.conventions.createdAt), desc(t.conventions.confidence));
    return rows.map((r) => ({ candidate: toConventionDto(r), sampleCount: r.sampleCount }));
  }

  /**
   * One re-scan write (spec R5), atomic and serialized per repo: lock the repo,
   * read the kept (accepted / rejected) rows, let `select` choose the fresh
   * candidates against them, delete pending rows and insert the choice. Two
   * concurrent runs therefore never leave two pending sets. Returns the number inserted.
   */
  async replacePending(
    workspaceId: string,
    repoId: string,
    select: (kept: KeptConvention[]) => GroundedCandidate[],
    sampleCount: number,
  ): Promise<number> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`conventions:${repoId}`}))`);
      const kept = await tx
        .select({
          rule: t.conventions.rule,
          evidencePath: t.conventions.evidencePath,
          evidenceSnippet: t.conventions.evidenceSnippet,
        })
        .from(t.conventions)
        .where(
          and(
            eq(t.conventions.workspaceId, workspaceId),
            eq(t.conventions.repoId, repoId),
            inArray(t.conventions.status, ['accepted', 'rejected']),
          ),
        );
      const fresh = select(kept);
      await tx
        .delete(t.conventions)
        .where(
          and(
            eq(t.conventions.workspaceId, workspaceId),
            eq(t.conventions.repoId, repoId),
            eq(t.conventions.status, 'pending'),
          ),
        );
      if (fresh.length === 0) return 0;
      const createdAt = new Date();
      await tx.insert(t.conventions).values(
        fresh.map((c) => ({
          workspaceId,
          repoId,
          rule: c.rule,
          category: c.category,
          evidencePath: c.evidencePath,
          evidenceSnippet: c.evidenceSnippet,
          evidenceStartLine: c.evidenceStartLine,
          evidenceEndLine: c.evidenceEndLine,
          confidence: c.confidence,
          status: 'pending' as const,
          accepted: false,
          sampleCount,
          createdAt,
        })),
      );
      return fresh.length;
    });
  }

  async update(
    workspaceId: string,
    id: string,
    patch: { rule?: string; status?: ConventionStatus },
  ): Promise<ConventionCandidate | undefined> {
    const set: Partial<typeof t.conventions.$inferInsert> = {};
    if (patch.rule !== undefined) set.rule = patch.rule;
    if (patch.status !== undefined) {
      set.status = patch.status;
      set.accepted = patch.status === 'accepted';
    }
    const [row] = await this.db
      .update(t.conventions)
      .set(set)
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.id, id)))
      .returning();
    return row ? toConventionDto(row) : undefined;
  }
}
