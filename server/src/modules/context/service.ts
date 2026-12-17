import type {
  ContextAttachments,
  ContextDocList,
  ContextMissingAttachment,
  SpecFile,
} from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { MAX_BLOCK_TOKENS, MAX_DOC_TOKENS, MAX_LISTED_DOCS } from './constants.js';
import { applyBudget, categoryOf, resolveDocList, specEntry, truncateToTokens } from './helpers.js';

// ---- Ports (implemented in infrastructure, wired in platform/container.ts) ----

export interface ContextRepoRef {
  clonePath: string | null;
}

/** A doc an agent inherits from a linked, enabled skill. */
export interface InheritedDoc {
  path: string;
  skillId: string;
  skillName: string;
}

/** One agent that gets `path` in a repo (directly or through an enabled skill). */
export interface DocUsage {
  path: string;
  agentId: string;
  agentName: string;
}

/** One stored attachment of a repo, any owner. */
export interface RepoAttachment {
  path: string;
  ownerKind: 'agent' | 'skill';
  ownerId: string;
  ownerName: string;
}

/** Attachment persistence. Lookups by owner/repo id are workspace-scoped. */
export interface ContextStore {
  findRepo(workspaceId: string, repoId: string): Promise<ContextRepoRef | undefined>;
  findAgent(workspaceId: string, agentId: string): Promise<{ id: string } | undefined>;
  findSkill(workspaceId: string, skillId: string): Promise<{ id: string } | undefined>;
  /** Paths by position. */
  agentDocs(agentId: string, repoId: string): Promise<string[]>;
  skillDocs(skillId: string, repoId: string): Promise<string[]>;
  /** Linked, enabled skills' docs: skill link order, then each skill's position. */
  inheritedDocs(agentId: string, repoId: string): Promise<InheritedDoc[]>;
  /** Replace the whole ordered list in one transaction. */
  replaceAgentDocs(agentId: string, repoId: string, paths: string[]): Promise<void>;
  replaceSkillDocs(skillId: string, repoId: string, paths: string[]): Promise<void>;
  repoUsage(workspaceId: string, repoId: string): Promise<DocUsage[]>;
  repoAttachments(workspaceId: string, repoId: string): Promise<RepoAttachment[]>;
  /** Paths attached in this repo to any agent or to an enabled skill (may repeat). */
  repoDocPaths(workspaceId: string, repoId: string): Promise<string[]>;
}

export interface ContextDeps {
  store: ContextStore;
  /** Symlink-safe read of a clone-relative file; null when it can't be read safely. */
  readFile: (clonePath: string, relPath: string) => Promise<string | null>;
  /** Sorted Markdown files of a clone. */
  listFiles: (root: string, excludedDirs: readonly string[]) => Promise<{ path: string; size: number }[]>;
  excludedDirs: readonly string[];
  tokenizer: { count(text: string): number };
}

/** What one run sends as Project context (AC-35 … AC-43). */
export interface RunSpecs {
  /** `specs` entries for `reviewPullRequest`, in order. */
  specs: string[];
  /** Paths sent, in order. */
  read: string[];
  /** Attached paths that could not be read. */
  missing: string[];
  /** Sum of the entry token counts. */
  tokens: number;
  /** Run-log lines for truncated or budget-skipped docs (AC-41). */
  notes: string[];
}

const EMPTY_RUN_SPECS: RunSpecs = { specs: [], read: [], missing: [], tokens: 0, notes: [] };

/**
 * Project Context (specs/project-context/spec.md): lists a clone's Markdown
 * docs, stores per-repo attachments for agents and skills, and builds the
 * `specs` entries a run sends.
 */
export class ContextService {
  constructor(private readonly deps: ContextDeps) {}

  async listDocs(workspaceId: string, repoId: string): Promise<ContextDocList> {
    const { store, readFile, listFiles, excludedDirs, tokenizer } = this.deps;
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!repo.clonePath) return { cloned: false, docs: [], truncated: false, total_tokens: 0, missing: [] };

    const all = await listFiles(repo.clonePath, excludedDirs);
    const truncated = all.length > MAX_LISTED_DOCS;
    const listed = all.slice(0, MAX_LISTED_DOCS);

    const usage = new Map<string, Map<string, string>>();
    for (const u of await store.repoUsage(workspaceId, repoId)) {
      let agents = usage.get(u.path);
      if (!agents) usage.set(u.path, (agents = new Map()));
      agents.set(u.agentId, u.agentName);
    }

    const docs: SpecFile[] = [];
    let total = 0;
    for (const f of listed) {
      const content = await readFile(repo.clonePath, f.path);
      if (content == null) continue;
      const tokens = tokenizer.count(content);
      total += tokens;
      const names = [...(usage.get(f.path)?.values() ?? [])].sort((a, b) => a.localeCompare(b));
      docs.push({
        path: f.path,
        size: f.size,
        tokens,
        category: categoryOf(f.path),
        used_by_agents: names.length,
        used_by_agent_names: names,
      });
    }

    const present = new Set(docs.map((d) => d.path));
    const missing: ContextMissingAttachment[] = (await store.repoAttachments(workspaceId, repoId))
      .filter((a) => !present.has(a.path))
      .map((a) => ({ path: a.path, owner_kind: a.ownerKind, owner_id: a.ownerId, owner_name: a.ownerName }));

    return { cloned: true, docs, truncated, total_tokens: total, missing };
  }

  async readDoc(workspaceId: string, repoId: string, path: string): Promise<SpecFile> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!repo.clonePath) throw new NotFoundError('Document not found');
    const content = await this.deps.readFile(repo.clonePath, path);
    if (content == null) throw new NotFoundError('Document not found');
    return {
      path,
      content,
      size: Buffer.byteLength(content, 'utf8'),
      tokens: this.deps.tokenizer.count(content),
      category: categoryOf(path),
    };
  }

  async getAgentContext(workspaceId: string, agentId: string, repoId: string): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    await this.requireRepo(workspaceId, repoId);
    return this.agentAttachments(agentId, repoId);
  }

  async setAgentContext(
    workspaceId: string,
    agentId: string,
    repoId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    await this.requireRepo(workspaceId, repoId);
    await this.deps.store.replaceAgentDocs(agentId, repoId, paths);
    return this.agentAttachments(agentId, repoId);
  }

  async getSkillContext(workspaceId: string, skillId: string, repoId: string): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    await this.requireRepo(workspaceId, repoId);
    return this.skillAttachments(skillId, repoId);
  }

  async setSkillContext(
    workspaceId: string,
    skillId: string,
    repoId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    await this.requireRepo(workspaceId, repoId);
    await this.deps.store.replaceSkillDocs(skillId, repoId, paths);
    return this.skillAttachments(skillId, repoId);
  }

  /**
   * The Project context of one run. The caller has already loaded the agent and
   * the repo, so no workspace check here. No clone or nothing attached → empty,
   * and the executor omits `specs` (AC-42).
   */
  async buildRunSpecs(agentId: string, repo: { id: string; clonePath: string | null }): Promise<RunSpecs> {
    const { store, readFile, tokenizer } = this.deps;
    if (!repo.clonePath) return { ...EMPTY_RUN_SPECS };
    const [own, inherited] = await Promise.all([
      store.agentDocs(agentId, repo.id),
      store.inheritedDocs(agentId, repo.id),
    ]);
    const paths = resolveDocList(own, inherited);
    if (paths.length === 0) return { ...EMPTY_RUN_SPECS };

    const count = (text: string) => tokenizer.count(text);
    const notes: string[] = [];
    const missing: string[] = [];
    const entries: { path: string; text: string }[] = [];
    for (const path of paths) {
      const content = await readFile(repo.clonePath, path);
      if (content == null) {
        missing.push(path);
        continue;
      }
      const cut = truncateToTokens(specEntry(path, content), MAX_DOC_TOKENS, count);
      if (cut.truncated) notes.push(`Project context: ${path} truncated to ${MAX_DOC_TOKENS} tokens`);
      entries.push({ path, text: cut.text });
    }

    const { sent, skipped, tokens } = applyBudget(entries, MAX_BLOCK_TOKENS, count);
    for (const s of skipped) {
      notes.push(`Project context: ${s.path} skipped — ${MAX_BLOCK_TOKENS}-token block budget exceeded`);
    }
    return {
      specs: sent.map((e) => e.text),
      read: sent.map((e) => e.path),
      missing,
      tokens,
      notes,
    };
  }

  /**
   * PR Brief docs (specs/pr-brief, AC-19): the union of paths attached in this
   * repo to any agent or enabled skill, de-duplicated, sorted by code point and
   * read through the contained reader. Unreadable files are skipped.
   */
  async buildRepoDocs(
    workspaceId: string,
    repoId: string,
  ): Promise<{ cloned: boolean; docs: { path: string; content: string }[] }> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!repo.clonePath) return { cloned: false, docs: [] };
    const paths = [...new Set(await this.deps.store.repoDocPaths(workspaceId, repoId))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const docs: { path: string; content: string }[] = [];
    for (const path of paths) {
      const content = await this.deps.readFile(repo.clonePath, path);
      if (content != null) docs.push({ path, content });
    }
    return { cloned: true, docs };
  }

  private async agentAttachments(agentId: string, repoId: string): Promise<ContextAttachments> {
    const [attached, inherited] = await Promise.all([
      this.deps.store.agentDocs(agentId, repoId),
      this.deps.store.inheritedDocs(agentId, repoId),
    ]);
    return {
      repo_id: repoId,
      attached,
      inherited: inherited.map((i) => ({ path: i.path, skill_id: i.skillId, skill_name: i.skillName })),
      effective: resolveDocList(attached, inherited),
    };
  }

  private async skillAttachments(skillId: string, repoId: string): Promise<ContextAttachments> {
    const attached = await this.deps.store.skillDocs(skillId, repoId);
    return { repo_id: repoId, attached, inherited: [], effective: attached };
  }

  private async requireRepo(workspaceId: string, repoId: string): Promise<ContextRepoRef> {
    const repo = await this.deps.store.findRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<void> {
    if (!(await this.deps.store.findAgent(workspaceId, agentId))) throw new NotFoundError('Agent not found');
  }

  private async requireSkill(workspaceId: string, skillId: string): Promise<void> {
    if (!(await this.deps.store.findSkill(workspaceId, skillId))) throw new NotFoundError('Skill not found');
  }
}
