import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { IntentPull, IntentStore } from './service.js';

/**
 * Workspace-scoped read of `pull_requests` ⋈ `repos` for the Intent Layer.
 * `pr_intent` itself is persisted by the reviews repository (plan OQ2) and
 * reached through the container.
 */
export class DrizzleIntentRepository implements IntentStore {
  constructor(private readonly db: Db) {}

  async findPull(workspaceId: string, prId: string): Promise<IntentPull | undefined> {
    const [row] = await this.db
      .select({
        id: t.pullRequests.id,
        repoId: t.pullRequests.repoId,
        number: t.pullRequests.number,
        title: t.pullRequests.title,
        body: t.pullRequests.body,
        headSha: t.pullRequests.headSha,
        owner: t.repos.owner,
        name: t.repos.name,
        clonePath: t.repos.clonePath,
      })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    if (!row) return undefined;
    const { owner, name, clonePath, ...pull } = row;
    return { ...pull, repo: { owner, name }, cloned: clonePath != null };
  }

  async currentHeadSha(prId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ headSha: t.pullRequests.headSha })
      .from(t.pullRequests)
      .where(eq(t.pullRequests.id, prId));
    return row?.headSha;
  }
}
