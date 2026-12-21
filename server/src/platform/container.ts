import type {
  AuthProvider,
  SecretsProvider,
  GitHubClient,
  GitClient,
  CodeIndex,
  Embedder,
  LLMProvider,
} from '@devdigest/shared';
import type { AppConfig } from './config.js';
import type { Db } from '../db/client.js';
import { JobRunner } from './jobs.js';
import { runBus, type RunBus } from './sse.js';
import { LocalSecretsProvider } from '../adapters/secrets/local.js';
import { LocalNoAuthProvider } from '../adapters/auth/local.js';
import { OctokitGitHubClient } from '../adapters/github/octokit.js';
import { SimpleGitClient } from '../adapters/git/simple-git.js';
import { RipgrepCodeIndex } from '../adapters/codeindex/ripgrep.js';
import { OpenAIProvider } from '../adapters/llm/openai.js';
import { AnthropicProvider } from '../adapters/llm/anthropic.js';
import { OpenAIEmbedder } from '../adapters/embedder/openai.js';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
import { estimateCost } from '../adapters/llm/pricing.js';
import { PriceBook } from './price-book.js';
import { ConfigError } from './errors.js';
import { AgentsRepository } from '../modules/agents/repository.js';
import { ReviewRepository } from '../modules/reviews/repository.js';
import type { RepoIntel } from '../modules/repo-intel/types.js';
import { RepoIntelService } from '../modules/repo-intel/service.js';
import { type DepGraph, DepCruiseGraph } from '../adapters/depgraph/index.js';
import { type Tokenizer, TiktokenTokenizer } from '../adapters/tokenizer/index.js';
import { readContainedFile } from './contained-read.js';
import { resolveFeatureModel } from '../modules/settings/feature-models.js';
import { createConventionsService, type ConventionsService } from '../modules/conventions/index.js';
import { DrizzleConventionsRepository } from '../modules/conventions/repository.js';
import { createBlastService, type BlastService } from '../modules/blast/index.js';
import { DrizzleBlastRepository } from '../modules/blast/repository.js';
import { createContextService, type ContextService } from '../modules/context/index.js';
import { DrizzleContextRepository } from '../modules/context/repository.js';
import { listDocFiles } from '../modules/context/walk.js';
import { createBriefService, type BriefService } from '../modules/brief/index.js';
import { DrizzleBriefRepository } from '../modules/brief/repository.js';
import { createIntentService, type IntentService } from '../modules/intent/index.js';
import { DrizzleIntentRepository } from '../modules/intent/repository.js';
import { EXCLUDED_DIRS } from '../modules/repo-intel/constants.js';

/**
 * DI container. One per app instance. Holds config, db, the JobRunner,
 * the SSE bus, and lazily-constructed adapters resolved through SecretsProvider.
 *
 * Tests construct a container with `overrides` to inject mock adapters; the
 * Services depend on these interfaces, not the concrete classes.
 */
export interface ContainerOverrides {
  secrets?: SecretsProvider;
  auth?: AuthProvider;
  github?: GitHubClient;
  git?: GitClient;
  codeIndex?: CodeIndex;
  embedder?: Embedder;
  /** Pre-built providers by id (skip key lookup). */
  llm?: Partial<Record<'openai' | 'anthropic' | 'openrouter', LLMProvider>>;
  /** repo-intel facade (T1.1+) — tests inject mock RepoIntel implementations. */
  repoIntel?: RepoIntel;
  /** repo-intel T3 adapters — only the indexer pipeline reads these. */
  depgraph?: DepGraph;
  tokenizer?: Tokenizer;
  /** Test-only LLM deadline overrides (SPEC-05); each defaults to its module constant. */
  deadlines?: DeadlineOverrides;
}

/** Test-only LLM deadline overrides (SPEC-05). Not an env var or a UI setting. */
export interface DeadlineOverrides {
  reviewStreamTimeoutMs?: number;
  reviewLlmTimeoutMs?: number;
  agentModelDeadlineMs?: number;
  briefTimeoutMs?: number;
  /** Intent classifier call timeout (SPEC-06); defaults to 60 s. */
  intentTimeoutMs?: number;
}

export class Container {
  readonly config: AppConfig;
  readonly db: Db;
  readonly secrets: SecretsProvider;
  readonly auth: AuthProvider;
  readonly jobs: JobRunner;
  readonly runBus: RunBus;

  private _git?: GitClient;
  private _github?: GitHubClient;
  private _codeIndex?: CodeIndex;
  private _embedder?: Embedder;
  private llmCache = new Map<string, LLMProvider>();

  // Shared repositories for cross-cutting entities (agents, reviews/pulls,
  // runs). Constructed here, in the composition root, so consuming modules use
  // `container.agentsRepo` instead of reaching into another module's folder.
  private _agentsRepo?: AgentsRepository;
  private _reviewRepo?: ReviewRepository;
  private _conventions?: ConventionsService;
  private _blast?: BlastService;
  private _context?: ContextService;
  private _brief?: BriefService;
  private _intent?: IntentService;
  private _repoIntel?: RepoIntel;
  private _depgraph?: DepGraph;
  private _tokenizer?: Tokenizer;
  private _priceBook?: PriceBook;

  constructor(config: AppConfig, db: Db, private overrides: ContainerOverrides = {}) {
    this.config = config;
    this.db = db;
    this.secrets = overrides.secrets ?? new LocalSecretsProvider(config.secretsPath);
    this.auth = overrides.auth ?? new LocalNoAuthProvider(db);
    this.runBus = runBus;
    this.jobs = new JobRunner(db);
  }

  /** Test-only LLM deadline overrides (SPEC-05); `{}` in production. */
  get deadlines(): DeadlineOverrides {
    return this.overrides.deadlines ?? {};
  }

  get git(): GitClient {
    if (this.overrides.git) return this.overrides.git;
    this._git ??= new SimpleGitClient(this.config.cloneDir, {
      getToken: () => this.secrets.get('GITHUB_TOKEN'),
    });
    return this._git;
  }

  get agentsRepo(): AgentsRepository {
    return (this._agentsRepo ??= new AgentsRepository(this.db));
  }

  get reviewRepo(): ReviewRepository {
    return (this._reviewRepo ??= new ReviewRepository(this.db));
  }

  /** Conventions Extractor, built from narrow ports (onion rule 10). */
  get conventions(): ConventionsService {
    return (this._conventions ??= createConventionsService({
      store: new DrizzleConventionsRepository(this.db),
      samples: { getConventionSamples: (repoId, limit) => this.repoIntel.getConventionSamples(repoId, limit) },
      readFile: readContainedFile,
      resolveModel: (workspaceId) => resolveFeatureModel(this, workspaceId, 'conventions'),
      llm: (provider) => this.llm(provider),
    }));
  }

  /** Blast Radius: PR files + one repo-intel facade read (no parsing, no model). */
  get blast(): BlastService {
    return (this._blast ??= createBlastService({
      store: new DrizzleBlastRepository(this.db),
      intel: {
        getBlastRadius: (repoId, files, patches) => this.repoIntel.getBlastRadius(repoId, files, patches),
        getIndexState: (repoId) => this.repoIntel.getIndexState(repoId),
      },
    }));
  }

  /**
   * Project Context: clone Markdown docs + per-repo attachments (specs/project-context).
   * The tokenizer is read through the getter so `ContainerOverrides.tokenizer` applies.
   */
  get context(): ContextService {
    return (this._context ??= createContextService({
      store: new DrizzleContextRepository(this.db),
      readFile: readContainedFile,
      listFiles: listDocFiles,
      excludedDirs: EXCLUDED_DIRS,
      tokenizer: { count: (text) => this.tokenizer.count(text) },
    }));
  }

  /** PR Brief (specs/pr-brief): facts from other modules via the container, one model call. */
  get brief(): BriefService {
    return (this._brief ??= createBriefService({
      store: new DrizzleBriefRepository(this.db),
      reviews: {
        prFiles: (prId) => this.reviewRepo.getPrFiles(prId),
        intent: (prId) => this.reviewRepo.getIntent(prId),
        reviewsForPull: (prId) => this.reviewRepo.reviewsForPull(prId),
      },
      blast: { forPull: (ws, id) => this.blast.forPull(ws, id) },
      docs: { buildRepoDocs: (ws, repoId) => this.context.buildRepoDocs(ws, repoId) },
      // The timeout is applied in the service.
      issue: async (repo, n) => (await this.github()).getIssue(repo, n),
      tokenizer: { count: (text) => this.tokenizer.count(text) },
      resolveModel: (workspaceId) => resolveFeatureModel(this, workspaceId, 'risk_brief'),
      llm: (provider) => this.llm(provider),
      ...(this.deadlines.briefTimeoutMs ? { timeoutMs: this.deadlines.briefTimeoutMs } : {}),
    }));
  }

  /**
   * Intent Layer (specs/intent-layer): one cheap `review_intent` call per
   * derivation; `pr_intent` persisted through the reviews repository.
   */
  get intent(): IntentService {
    return (this._intent ??= createIntentService({
      store: new DrizzleIntentRepository(this.db),
      intents: {
        read: (prId) => this.reviewRepo.getIntentRecord(prId),
        save: (prId, rec) => this.reviewRepo.upsertIntent(prId, rec),
      },
      prFiles: (prId) => this.reviewRepo.getPrFiles(prId),
      // The timeout is applied in the service.
      issue: async (repo, n) => (await this.github()).getIssue(repo, n),
      git: {
        readAt: (repo, sha, path) => this.git.readFileAt(repo, sha, path),
        fetchHead: (repo, n) => this.git.fetchPullHead(repo, n),
      },
      tokenizer: { count: (text) => this.tokenizer.count(text) },
      resolveModel: (workspaceId) => resolveFeatureModel(this, workspaceId, 'review_intent'),
      llm: (provider) => this.llm(provider),
      ...(this.deadlines.intentTimeoutMs ? { timeoutMs: this.deadlines.intentTimeoutMs } : {}),
    }));
  }

  get codeIndex(): CodeIndex {
    if (this.overrides.codeIndex) return this.overrides.codeIndex;
    this._codeIndex ??= new RipgrepCodeIndex(this.git);
    return this._codeIndex;
  }

  /**
   * The repo-intel facade (T1.1). All higher-level features (reviews,
   * blast/onboarding migrations, phantom-gate) code against this interface.
   * Tests inject a mock via `ContainerOverrides.repoIntel`.
   */
  get repoIntel(): RepoIntel {
    if (this.overrides.repoIntel) return this.overrides.repoIntel;
    this._repoIntel ??= new RepoIntelService(this);
    return this._repoIntel;
  }

  /** Import-graph builder (dependency-cruiser). T3 indexer pipeline only. */
  get depgraph(): DepGraph {
    if (this.overrides.depgraph) return this.overrides.depgraph;
    this._depgraph ??= new DepCruiseGraph();
    return this._depgraph;
  }

  /** Token counter (js-tiktoken) for the repo-map budget search. */
  get tokenizer(): Tokenizer {
    if (this.overrides.tokenizer) return this.overrides.tokenizer;
    this._tokenizer ??= new TiktokenTokenizer();
    return this._tokenizer;
  }

  /**
   * Live OpenRouter pricing for cost attribution. The lister builds a bare
   * OpenRouter provider just for `/models` (no estimator needed) and degrades to
   * `[]` when no key is configured; the static `estimateCost` table is the
   * fallback for OpenAI/Anthropic and a cold/cold-failed cache.
   */
  get priceBook(): PriceBook {
    this._priceBook ??= new PriceBook(async () => {
      try {
        const key = await this.secrets.get('OPENROUTER_API_KEY');
        if (!key) return [];
        return await new OpenRouterProvider(key).listModels();
      } catch {
        return [];
      }
    }, estimateCost);
    return this._priceBook;
  }

  async github(): Promise<GitHubClient> {
    if (this.overrides.github) return this.overrides.github;
    if (this._github) return this._github;
    // D11 (SPEC-06): tests never reach the real GitHub, even when the
    // developer's secrets file has a token. Inject a mock through overrides.
    if (this.config.nodeEnv === 'test') throw new ConfigError('GitHub client is not injected in tests');
    const token = await this.secrets.get('GITHUB_TOKEN');
    if (!token) throw new ConfigError('GITHUB_TOKEN is not configured');
    this._github = new OctokitGitHubClient(token);
    return this._github;
  }

  /** Resolve an LLM provider by id; constructs from the secret key, cached. */
  async llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    const cached = this.llmCache.get(id);
    if (cached) return cached;
    const provider = await this.buildLlm(id);
    this.llmCache.set(id, provider);
    return provider;
  }

  /**
   * S11 (security hardening) — a provider built from a CANDIDATE key,
   * neither read from nor written to the secrets store and not cached. Used
   * by "Test connection" so a typo is verified before it can overwrite a
   * working key.
   */
  async llmWithKey(id: 'openai' | 'anthropic' | 'openrouter', key: string): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    return this.buildLlm(id, key);
  }

  /** S11 — a GitHub client for a candidate token, not persisted or cached. */
  githubWithToken(token: string): GitHubClient {
    return this.overrides.github ?? new OctokitGitHubClient(token);
  }

  private async buildLlm(
    id: 'openai' | 'anthropic' | 'openrouter',
    keyOverride?: string,
  ): Promise<LLMProvider> {
    // D11 (SPEC-06): a test never builds a real provider from stored secrets;
    // it injects one through `overrides.llm`. Candidate-key builds
    // (`llmWithKey`) are unchanged.
    if (keyOverride === undefined && this.config.nodeEnv === 'test') {
      throw new ConfigError(`${id.toUpperCase()} provider is not injected in tests`);
    }
    if (id === 'openai') {
      const key = keyOverride ?? (await this.secrets.get('OPENAI_API_KEY'));
      if (!key) throw new ConfigError('OPENAI_API_KEY is not configured');
      return new OpenAIProvider(key);
    }
    if (id === 'openrouter') {
      // Single OpenRouter provider lives in reviewer-core (shared with the CI
      // runner); inject the PriceBook so cost attribution uses LIVE OpenRouter
      // prices (with the static table as a fallback) rather than a hardcoded one.
      const key = keyOverride ?? (await this.secrets.get('OPENROUTER_API_KEY'));
      if (!key) throw new ConfigError('OPENROUTER_API_KEY is not configured');
      return new OpenRouterProvider(key, {
        estimateCost: (model, tokensIn, tokensOut) =>
          this.priceBook.estimate(model, tokensIn, tokensOut),
      });
    }
    const key = keyOverride ?? (await this.secrets.get('ANTHROPIC_API_KEY'));
    if (!key) throw new ConfigError('ANTHROPIC_API_KEY is not configured');
    return new AnthropicProvider(key);
  }

  async embedder(): Promise<Embedder> {
    // Injected embedders (tests) always win. Otherwise embeddings are gated by
    // config: when disabled we throw BEFORE constructing the OpenAI client, so
    // the app makes ZERO OpenAI requests. All callers wrap this in try/catch and
    // degrade gracefully (memory/RAG simply returns no hits).
    if (this.overrides.embedder) return this.overrides.embedder;
    if (!this.config.embeddingsEnabled) {
      throw new ConfigError('Embeddings are disabled (set EMBEDDINGS_ENABLED=true to enable memory/RAG)');
    }
    if (this._embedder) return this._embedder;
    const openai = await this.llm('openai');
    this._embedder = new OpenAIEmbedder(openai);
    return this._embedder;
  }

  /**
   * Drop cached provider clients so the next resolve picks up changed secrets.
   * Call after persisting a new API key/PAT via SecretsProvider.set.
   */
  invalidateSecretCaches(): void {
    this.llmCache.clear();
    this._github = undefined;
    this._embedder = undefined;
  }
}
