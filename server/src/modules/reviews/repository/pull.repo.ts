import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { Intent, PrIntentRecord } from '@devdigest/shared';
import type { PullRow } from '../../../db/rows.js';

// ---- PR lookup (workspace-scoped) -----------------------------------------

export async function getPull(
  db: Db,
  workspaceId: string,
  prId: string,
): Promise<PullRow | undefined> {
  const [row] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
  return row;
}

export async function getRepo(
  db: Db,
  repoId: string,
): Promise<typeof t.repos.$inferSelect | undefined> {
  const [row] = await db.select().from(t.repos).where(eq(t.repos.id, repoId));
  return row;
}

export async function getPrFiles(
  db: Db,
  prId: string,
): Promise<(typeof t.prFiles.$inferSelect)[]> {
  return db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
}

/**
 * Record the commit a review just ran against, so the PR list can derive
 * `reviewed` vs `needs_review` (head moved since the last review) vs `stale`.
 */
export async function markReviewed(db: Db, prId: string, sha: string): Promise<void> {
  await db
    .update(t.pullRequests)
    .set({ lastReviewedSha: sha })
    .where(eq(t.pullRequests.id, prId));
}

// ---- intent ---------------------------------------------------------------

/** What `upsertIntent` writes: the full record minus the key, with a timestamp. */
export type IntentWrite = Omit<PrIntentRecord, 'pr_id' | 'created_at'> & { created_at: string };

/**
 * Save the derived intent for a PR, replacing every column of a previous row
 * (SPEC-06 AC-6). The API field `summary` maps onto the `intent` column, which
 * keeps its name because PR Brief reads it as `Intent.intent` (plan OQ2).
 */
export async function upsertIntent(db: Db, prId: string, rec: IntentWrite): Promise<void> {
  const values = {
    intent: rec.summary,
    inScope: rec.in_scope,
    outOfScope: rec.out_of_scope,
    headSha: rec.head_sha,
    confidence: rec.confidence,
    sources: rec.sources,
    missingContext: rec.missing_context,
    provider: rec.provider,
    model: rec.model,
    tokensIn: rec.usage?.tokens_in ?? null,
    tokensOut: rec.usage?.tokens_out ?? null,
    costUsd: rec.usage?.cost_usd ?? null,
    createdAt: new Date(rec.created_at),
  };
  await db
    .insert(t.prIntent)
    .values({ prId, ...values })
    .onConflictDoUpdate({ target: t.prIntent.prId, set: values });
}

/**
 * The persisted intent in API form. A row written before SPEC-06 has no
 * `head_sha`: it is returned with `confidence: 'low'`, no sources and no
 * usage, and callers treat it as stale (plan D2, AC-7).
 */
export async function getIntentRecord(db: Db, prId: string): Promise<PrIntentRecord | undefined> {
  const [row] = await db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
  if (!row) return undefined;
  const legacy = row.headSha == null;
  return {
    pr_id: row.prId,
    summary: row.intent,
    in_scope: row.inScope,
    out_of_scope: row.outOfScope,
    confidence: legacy ? 'low' : (row.confidence ?? 'low'),
    sources: legacy ? [] : (row.sources ?? []),
    missing_context: legacy ? [] : (row.missingContext ?? []),
    head_sha: row.headSha,
    provider: row.provider,
    model: row.model,
    usage:
      row.tokensIn == null || row.tokensOut == null
        ? null
        : { tokens_in: row.tokensIn, tokens_out: row.tokensOut, cost_usd: row.costUsd ?? null },
    created_at: row.createdAt?.toISOString() ?? null,
  };
}

/** The pre-SPEC-06 `Intent` shape PR Brief reads (unchanged). */
export async function getIntent(db: Db, prId: string): Promise<Intent | undefined> {
  const [row] = await db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
  if (!row) return undefined;
  return { intent: row.intent, in_scope: row.inScope, out_of_scope: row.outOfScope };
}
