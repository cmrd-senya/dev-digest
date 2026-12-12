import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BlastPull, BlastStore } from './service.js';

/** Workspace-scoped read of a PR, its repo's default branch and its changed files. */
export class DrizzleBlastRepository implements BlastStore {
  constructor(private readonly db: Db) {}

  async findPull(workspaceId: string, prId: string): Promise<BlastPull | undefined> {
    const [pr] = await this.db
      .select({ id: t.pullRequests.id, repoId: t.pullRequests.repoId, defaultBranch: t.repos.defaultBranch })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    if (!pr) return undefined;

    const files = await this.db
      .select({ path: t.prFiles.path })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, pr.id));
    return {
      repoId: pr.repoId,
      defaultBranch: pr.defaultBranch,
      changedFiles: [...new Set(files.map((f) => f.path))],
    };
  }
}
