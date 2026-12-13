import { and, eq } from 'drizzle-orm';
import type { PrBriefRecord } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BriefPull, BriefStore } from './service.js';

/** `pr_brief` reads/writes plus a workspace-scoped read of `pull_requests` ⋈ `repos`. */
export class DrizzleBriefRepository implements BriefStore {
  constructor(private readonly db: Db) {}

  async findPull(workspaceId: string, prId: string): Promise<BriefPull | undefined> {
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
      })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
    if (!row) return undefined;
    const { owner, name, ...pull } = row;
    return { ...pull, repo: { owner, name } };
  }

  async readBrief(prId: string): Promise<unknown | undefined> {
    const [row] = await this.db.select({ json: t.prBrief.json }).from(t.prBrief).where(eq(t.prBrief.prId, prId));
    return row?.json;
  }

  async saveBrief(prId: string, record: PrBriefRecord): Promise<void> {
    await this.db
      .insert(t.prBrief)
      .values({ prId, json: record })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: record } });
  }

  async currentHeadSha(prId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ headSha: t.pullRequests.headSha })
      .from(t.pullRequests)
      .where(eq(t.pullRequests.id, prId));
    return row?.headSha;
  }
}
