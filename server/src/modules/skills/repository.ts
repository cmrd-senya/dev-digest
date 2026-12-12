import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { SkillSource, SkillType, SkillVersion } from '@devdigest/shared';
import type { SkillRow } from '../../db/rows.js';
import { INITIAL_SKILL_VERSION } from './constants.js';

export type { SkillRow };

/** Drizzle row type stays in this file (onion rule 5). */
type SkillVersionRow = typeof t.skillVersions.$inferSelect;

/** `skill_versions` row → public DTO. */
function toSkillVersionDto(row: SkillVersionRow): SkillVersion {
  return {
    version: row.version,
    body: row.body,
    note: row.note,
    restored_from: row.restoredFrom,
    created_at: row.createdAt.toISOString(),
  };
}

export interface InsertSkill {
  workspaceId: string;
  name: string;
  description: string;
  type: SkillType;
  source: SkillSource;
  body: string;
  enabled: boolean;
}

export interface UpdateSkill {
  name?: string;
  description?: string;
  type?: SkillType;
  body?: string;
  enabled?: boolean;
}

/** Stored on the snapshot a body change creates (docs/features/skill-versions/spec.md). */
export interface VersionMeta {
  note?: string | null;
  restoredFrom?: number | null;
}

/**
 * Skills data access: `skills`, `skill_versions`, and the skill side of
 * `agent_skills` (linked-agent counts). Workspace-scoped throughout.
 */
export class SkillsRepository {
  constructor(private db: Db) {}

  async list(workspaceId: string): Promise<SkillRow[]> {
    return this.db
      .select()
      .from(t.skills)
      .where(eq(t.skills.workspaceId, workspaceId))
      .orderBy(asc(t.skills.name));
  }

  async getById(workspaceId: string, id: string): Promise<SkillRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, id)));
    return row;
  }

  /** Linked-agent count per skill id, one grouped query. Missing id ⇒ 0. */
  async linkedAgentCounts(skillIds: string[]): Promise<Map<string, number>> {
    if (skillIds.length === 0) return new Map();
    const rows = await this.db
      .select({ skillId: t.agentSkills.skillId, n: count() })
      .from(t.agentSkills)
      .where(inArray(t.agentSkills.skillId, skillIds))
      .groupBy(t.agentSkills.skillId);
    return new Map(rows.map((r) => [r.skillId, Number(r.n)]));
  }

  /** Insert a skill and its version-1 body snapshot, atomically. */
  async insert(values: InsertSkill): Promise<SkillRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(t.skills)
        .values({ ...values, version: INITIAL_SKILL_VERSION })
        .returning();
      await tx
        .insert(t.skillVersions)
        .values({ skillId: row!.id, version: INITIAL_SKILL_VERSION, body: row!.body });
      return row!;
    });
  }

  /**
   * All body snapshots of a workspace's skill, newest first, in one scoped
   * join. Every skill has at least version 1 (written by `insert`), so no rows
   * means the skill does not exist in this workspace ⇒ undefined.
   */
  async listVersions(workspaceId: string, skillId: string): Promise<SkillVersion[] | undefined> {
    const rows = await this.db
      .select({ v: t.skillVersions })
      .from(t.skillVersions)
      .innerJoin(t.skills, eq(t.skills.id, t.skillVersions.skillId))
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skillVersions.skillId, skillId)))
      .orderBy(desc(t.skillVersions.version));
    return rows.length > 0 ? rows.map((r) => toSkillVersionDto(r.v)) : undefined;
  }

  /** One snapshot, workspace-scoped through the parent skill. */
  async getVersion(workspaceId: string, skillId: string, version: number): Promise<SkillVersion | undefined> {
    const [row] = await this.db
      .select({ v: t.skillVersions })
      .from(t.skillVersions)
      .innerJoin(t.skills, eq(t.skills.id, t.skillVersions.skillId))
      .where(
        and(
          eq(t.skills.workspaceId, workspaceId),
          eq(t.skillVersions.skillId, skillId),
          eq(t.skillVersions.version, version),
        ),
      );
    return row ? toSkillVersionDto(row.v) : undefined;
  }

  /**
   * Update a skill. A changed body bumps `version` and snapshots it into
   * `skill_versions` with `meta` (change note, restored-from); other fields
   * update in place and `meta` is ignored.
   */
  async update(
    workspaceId: string,
    id: string,
    patch: UpdateSkill,
    meta: VersionMeta = {},
  ): Promise<SkillRow | undefined> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(t.skills)
        .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, id)))
        .for('update');
      if (!existing) return undefined;
      const bodyChanged = patch.body !== undefined && patch.body !== existing.body;
      const version = bodyChanged ? existing.version + 1 : existing.version;
      const [row] = await tx
        .update(t.skills)
        .set({ ...patch, version })
        .where(eq(t.skills.id, id))
        .returning();
      if (bodyChanged) {
        await tx.insert(t.skillVersions).values({
          skillId: id,
          version,
          body: row!.body,
          note: meta.note ?? null,
          restoredFrom: meta.restoredFrom ?? null,
        });
      }
      return row;
    });
  }

  /** Delete a skill; versions and agent links cascade. */
  async deleteById(workspaceId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, id)))
      .returning({ id: t.skills.id });
    return rows.length > 0;
  }
}
