import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type {
  ContextRepoRef,
  ContextStore,
  DocUsage,
  InheritedDoc,
  RepoAttachment,
} from './service.js';

/**
 * Project Context attachments (`agent_context_docs`, `skill_context_docs`)
 * plus workspace-scoped reads of `repos`, `agents`, `skills` and `agent_skills`.
 * Skill attachments never touch `skills` / `skill_versions` (AC-28).
 */
export class DrizzleContextRepository implements ContextStore {
  constructor(private readonly db: Db) {}

  async findRepo(workspaceId: string, repoId: string): Promise<ContextRepoRef | undefined> {
    const [row] = await this.db
      .select({ clonePath: t.repos.clonePath })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }

  async findAgent(workspaceId: string, agentId: string): Promise<{ id: string } | undefined> {
    const [row] = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    return row;
  }

  async findSkill(workspaceId: string, skillId: string): Promise<{ id: string } | undefined> {
    const [row] = await this.db
      .select({ id: t.skills.id })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)));
    return row;
  }

  async agentDocs(agentId: string, repoId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.agentContextDocs.path })
      .from(t.agentContextDocs)
      .where(and(eq(t.agentContextDocs.agentId, agentId), eq(t.agentContextDocs.repoId, repoId)))
      .orderBy(asc(t.agentContextDocs.position));
    return rows.map((r) => r.path);
  }

  async skillDocs(skillId: string, repoId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .where(and(eq(t.skillContextDocs.skillId, skillId), eq(t.skillContextDocs.repoId, repoId)))
      .orderBy(asc(t.skillContextDocs.position));
    return rows.map((r) => r.path);
  }

  async inheritedDocs(agentId: string, repoId: string): Promise<InheritedDoc[]> {
    return this.db
      .select({ path: t.skillContextDocs.path, skillId: t.skills.id, skillName: t.skills.name })
      .from(t.agentSkills)
      .innerJoin(t.skills, eq(t.skills.id, t.agentSkills.skillId))
      .innerJoin(t.skillContextDocs, eq(t.skillContextDocs.skillId, t.skills.id))
      .where(
        and(
          eq(t.agentSkills.agentId, agentId),
          eq(t.skills.enabled, true),
          eq(t.skillContextDocs.repoId, repoId),
        ),
      )
      .orderBy(asc(t.agentSkills.order), asc(t.skills.name), asc(t.skillContextDocs.position));
  }

  async replaceAgentDocs(agentId: string, repoId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(t.agentContextDocs)
        .where(and(eq(t.agentContextDocs.agentId, agentId), eq(t.agentContextDocs.repoId, repoId)));
      if (paths.length === 0) return;
      await tx
        .insert(t.agentContextDocs)
        .values(paths.map((path, position) => ({ agentId, repoId, path, position })));
    });
  }

  async replaceSkillDocs(skillId: string, repoId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(t.skillContextDocs)
        .where(and(eq(t.skillContextDocs.skillId, skillId), eq(t.skillContextDocs.repoId, repoId)));
      if (paths.length === 0) return;
      await tx
        .insert(t.skillContextDocs)
        .values(paths.map((path, position) => ({ skillId, repoId, path, position })));
    });
  }

  /** Direct agent rows plus rows inherited through linked, enabled skills (AC-5). */
  async repoUsage(workspaceId: string, repoId: string): Promise<DocUsage[]> {
    const direct = await this.db
      .select({ path: t.agentContextDocs.path, agentId: t.agents.id, agentName: t.agents.name })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agents.id, t.agentContextDocs.agentId))
      .where(and(eq(t.agentContextDocs.repoId, repoId), eq(t.agents.workspaceId, workspaceId)));
    const viaSkills = await this.db
      .select({ path: t.skillContextDocs.path, agentId: t.agents.id, agentName: t.agents.name })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skills.id, t.skillContextDocs.skillId))
      .innerJoin(t.agentSkills, eq(t.agentSkills.skillId, t.skills.id))
      .innerJoin(t.agents, eq(t.agents.id, t.agentSkills.agentId))
      .where(
        and(
          eq(t.skillContextDocs.repoId, repoId),
          eq(t.skills.enabled, true),
          eq(t.agents.workspaceId, workspaceId),
        ),
      );
    return [...direct, ...viaSkills];
  }

  async repoAttachments(workspaceId: string, repoId: string): Promise<RepoAttachment[]> {
    const agentRows = await this.db
      .select({ path: t.agentContextDocs.path, ownerId: t.agents.id, ownerName: t.agents.name })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agents.id, t.agentContextDocs.agentId))
      .where(and(eq(t.agentContextDocs.repoId, repoId), eq(t.agents.workspaceId, workspaceId)))
      .orderBy(asc(t.agents.name), asc(t.agentContextDocs.position));
    const skillRows = await this.db
      .select({ path: t.skillContextDocs.path, ownerId: t.skills.id, ownerName: t.skills.name })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skills.id, t.skillContextDocs.skillId))
      .where(and(eq(t.skillContextDocs.repoId, repoId), eq(t.skills.workspaceId, workspaceId)))
      .orderBy(asc(t.skills.name), asc(t.skillContextDocs.position));
    return [
      ...agentRows.map((r) => ({ ...r, ownerKind: 'agent' as const })),
      ...skillRows.map((r) => ({ ...r, ownerKind: 'skill' as const })),
    ];
  }

  /** PR Brief docs (AC-19): any agent's attachments plus enabled skills' attachments, workspace-scoped. */
  async repoDocPaths(workspaceId: string, repoId: string): Promise<string[]> {
    const agentRows = await this.db
      .select({ path: t.agentContextDocs.path })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agents.id, t.agentContextDocs.agentId))
      .where(and(eq(t.agentContextDocs.repoId, repoId), eq(t.agents.workspaceId, workspaceId)));
    const skillRows = await this.db
      .select({ path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skills.id, t.skillContextDocs.skillId))
      .where(
        and(
          eq(t.skillContextDocs.repoId, repoId),
          eq(t.skills.enabled, true),
          eq(t.skills.workspaceId, workspaceId),
        ),
      );
    return [...agentRows, ...skillRows].map((r) => r.path);
  }
}
