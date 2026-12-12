import type {
  ConventionCandidate,
  ConventionList,
  ConventionPatch,
  FeatureModelChoice,
  LLMProvider,
} from '@devdigest/shared';
import { ConflictError, NotFoundError } from '../../platform/errors.js';
import {
  configCandidates,
  dedupeCandidates,
  groundCandidate,
  normalizePath,
  truncateForPrompt,
  type DropReason,
  type GroundedCandidate,
  type KeptConvention,
} from './helpers.js';
import { buildExtractionMessages, ConventionExtraction } from './prompt.js';
import {
  CONFIG_DIRS,
  CONFIG_FILES,
  MAX_CONFIG_FILES,
  EXTRACT_MAX_TOKENS,
  EXTRACT_SCHEMA_NAME,
  EXTRACT_TIMEOUT_MS,
  FILE_MAX_CHARS,
  FILE_MAX_LINES,
  MAX_CANDIDATES,
  SAMPLE_FILES,
} from './constants.js';

// ---- Ports (implemented in infrastructure, wired in platform/container.ts) ----

/** The repo fields extraction needs. */
export interface RepoRef {
  fullName: string;
  clonePath: string | null;
}

/** A stored candidate plus the size of the run that produced it (spec D3). */
export interface StoredConvention {
  candidate: ConventionCandidate;
  sampleCount: number;
}

/** Persistence of candidates; every method is workspace-scoped. */
export interface ConventionsStore {
  findRepo(workspaceId: string, repoId: string): Promise<RepoRef | undefined>;
  /** Newest run first, then by confidence. */
  listByRepo(workspaceId: string, repoId: string): Promise<StoredConvention[]>;
  update(workspaceId: string, id: string, patch: ConventionPatch): Promise<ConventionCandidate | undefined>;
  /**
   * Atomically and serialized per repo: read the kept rows, insert
   * `select(kept)` in place of the pending ones. Returns the number inserted.
   */
  replacePending(
    workspaceId: string,
    repoId: string,
    select: (kept: KeptConvention[]) => GroundedCandidate[],
    sampleCount: number,
  ): Promise<number>;
}

export interface ConventionsDeps {
  store: ConventionsStore;
  /** Ranked source paths without tests / configs / migrations; `[]` when not indexed. */
  samples: { getConventionSamples(repoId: string, limit: number): Promise<string[]> };
  /** Symlink-safe read of a clone-relative file; null when missing or outside the clone. */
  readFile: (clonePath: string, relPath: string) => Promise<string | null>;
  /** The workspace's model for the conventions feature (Settings → Feature models). */
  resolveModel: (workspaceId: string) => Promise<FeatureModelChoice>;
  llm: (provider: FeatureModelChoice['provider']) => Promise<LLMProvider>;
}

/** Counts of one extraction run, for the log line and the response. */
export interface ExtractStats {
  sent_files: number;
  returned: number;
  grounded: number;
  added: number;
  dropped: Partial<Record<DropReason, number>>;
  model: string;
}

/**
 * Conventions Extractor (docs/features/conventions-extractor/spec.md).
 * Files are chosen by code (repo-intel rank + configs), the model is called
 * once, and every candidate passes a code-only grounding gate before it is stored.
 */
export class ConventionsService {
  constructor(private readonly deps: ConventionsDeps) {}

  async list(workspaceId: string, repoId: string): Promise<ConventionList> {
    await this.requireRepo(workspaceId, repoId);
    return toList(await this.deps.store.listByRepo(workspaceId, repoId));
  }

  async update(workspaceId: string, id: string, patch: ConventionPatch): Promise<ConventionCandidate> {
    const updated = await this.deps.store.update(workspaceId, id, patch);
    if (!updated) throw new NotFoundError('Convention not found');
    return updated;
  }

  async extract(workspaceId: string, repoId: string): Promise<{ list: ConventionList; stats: ExtractStats }> {
    const { store, samples: sampler, readFile } = this.deps;
    const repo = await this.requireRepo(workspaceId, repoId);
    const clonePath = repo.clonePath;
    if (!clonePath) {
      throw new ConflictError('The repo has no local clone yet. Import or refresh it first.');
    }

    // 1. Sample selection: code, not the model (spec R2).
    const sourcePaths = (await sampler.getConventionSamples(repoId, SAMPLE_FILES)).map(normalizePath);
    if (sourcePaths.length === 0) {
      throw new ConflictError(
        'No sample files: the repo is not indexed yet (or repo-intel is off). Index the repo, then run the extraction again.',
      );
    }
    const files = new Map<string, string | null>();
    const samples: { path: string; content: string; kind: 'config' | 'source' }[] = [];
    let configs = 0;
    for (const path of configCandidates(sourcePaths, CONFIG_FILES, CONFIG_DIRS)) {
      if (configs >= MAX_CONFIG_FILES) break;
      const content = await readFile(clonePath, path);
      if (content == null) continue;
      configs++;
      files.set(path, content);
      samples.push({ path, kind: 'config', content: truncateForPrompt(content, FILE_MAX_LINES, FILE_MAX_CHARS) });
    }
    for (const path of sourcePaths) {
      const content = await readFile(clonePath, path);
      files.set(path, content);
      if (content == null) continue;
      samples.push({ path, kind: 'source', content: truncateForPrompt(content, FILE_MAX_LINES, FILE_MAX_CHARS) });
    }
    if (!samples.some((s) => s.kind === 'source')) {
      throw new ConflictError('None of the sampled files could be read from the clone. Refresh the repo.');
    }

    // 2. Exactly one structured model call (spec R3).
    const choice = await this.deps.resolveModel(workspaceId);
    const llm = await this.deps.llm(choice.provider);
    const res = await llm.completeStructured({
      model: choice.model,
      schema: ConventionExtraction,
      schemaName: EXTRACT_SCHEMA_NAME,
      messages: buildExtractionMessages(repo.fullName, samples),
      temperature: 0.2,
      maxTokens: EXTRACT_MAX_TOKENS,
      timeoutMs: EXTRACT_TIMEOUT_MS,
    });
    const raw = res.data.candidates.slice(0, MAX_CANDIDATES);

    // 3. Grounding gate: code only, no model (spec R4).
    const dropped: Partial<Record<DropReason, number>> = {};
    const grounded: GroundedCandidate[] = [];
    for (const c of raw) {
      const r = groundCandidate(c, files);
      if (r.ok) grounded.push(r.value);
      else dropped[r.reason] = (dropped[r.reason] ?? 0) + 1;
    }

    // 4. Re-scan: dedupe against kept rows and replace pending, atomically (spec R5).
    const added = await store.replacePending(
      workspaceId,
      repoId,
      (kept) => dedupeCandidates(grounded, kept),
      samples.length,
    );

    const stats: ExtractStats = {
      sent_files: samples.length,
      returned: raw.length,
      grounded: grounded.length,
      added,
      dropped,
      model: `${choice.provider}/${choice.model}`,
    };
    const list = toList(await store.listByRepo(workspaceId, repoId));
    list.run = { sent_files: stats.sent_files, returned: stats.returned, grounded: stats.grounded, added };
    return { list, stats };
  }

  private async requireRepo(workspaceId: string, repoId: string): Promise<RepoRef> {
    const repo = await this.deps.store.findRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }
}

/** last_scan_at / sample_count come from the newest stored candidate (spec R5.3). */
function toList(stored: StoredConvention[]): ConventionList {
  const newest = stored.reduce<StoredConvention | undefined>(
    (a, s) => (!a || s.candidate.created_at > a.candidate.created_at ? s : a),
    undefined,
  );
  return {
    candidates: stored.map((s) => s.candidate),
    last_scan_at: newest ? newest.candidate.created_at : null,
    sample_count: newest?.sampleCount ?? 0,
  };
}
