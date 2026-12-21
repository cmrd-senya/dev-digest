import {
  IntentModelOutput,
  type ChatMessage,
  type FeatureModelChoice,
  type FileAtResult,
  type IntentConfidence,
  type IntentSource,
  type LLMProvider,
  type PrIntentRecord,
  type PrIntentResponse,
  type StructuredResult,
} from '@devdigest/shared';
import { isLlmTimeout, wholeSeconds } from '@devdigest/reviewer-core';
import { AppError, ConfigError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import { EMPTY_SECTION, type Section } from '../_shared/prompt-sections.js';
import {
  DOCS_BUDGET_MS,
  INTENT_INPUT_BUDGET,
  INTENT_MAX_TOKENS,
  INTENT_SCHEMA_NAME,
  INTENT_TIMEOUT_MS,
  ISSUE_TIMEOUT_MS,
  REASONS,
  SECTION_QUOTAS,
} from './constants.js';
import {
  buildBodySection,
  buildDocsSection,
  buildFilesSection,
  buildIssuesSection,
  buildTitleSection,
  clipOutput,
  computeConfidence,
  isIntentStale,
  isMeaningfulBody,
  missingContext,
  promptComposition,
  type DocText,
  type EntryStatus,
  type IntentFile,
  type IssueText,
} from './helpers.js';
import { buildIntentMessages, fitTotal, type FitState } from './prompt.js';
import { applyLimits, parseBodyRefs } from './refs.js';

// ---- Ports (implemented in infrastructure, wired in platform/container.ts) ----

/** The PR fields intent derivation needs, already scoped to the workspace. */
export interface IntentPull {
  id: string;
  repoId: string;
  number: number;
  title: string;
  body: string | null;
  headSha: string;
  repo: { owner: string; name: string };
  /** The repo has a local clone (documents can be read). */
  cloned: boolean;
}

export interface IntentStore {
  findPull(workspaceId: string, prId: string): Promise<IntentPull | undefined>;
  /** `pull_requests.head_sha` right now (AC-10). */
  currentHeadSha(prId: string): Promise<string | undefined>;
}

/** What `intents.save` writes: the record minus its key, with a timestamp. */
export type IntentSave = Omit<PrIntentRecord, 'pr_id' | 'created_at'> & { created_at: string };

export interface IntentDeps {
  store: IntentStore;
  /** `pr_intent` persistence (owned by the reviews repository, plan OQ2). */
  intents: {
    read(prId: string): Promise<PrIntentRecord | undefined>;
    save(prId: string, rec: IntentSave): Promise<void>;
  };
  prFiles(prId: string): Promise<IntentFile[]>;
  /** One issue read through the GitHub adapter; may throw (no token, offline, 404). */
  issue(repo: { owner: string; name: string }, n: number): Promise<{ title: string; body?: string | null }>;
  git: {
    readAt(repo: { owner: string; name: string }, sha: string, path: string): Promise<FileAtResult>;
    fetchHead(repo: { owner: string; name: string }, n: number): Promise<void>;
  };
  tokenizer: { count(text: string): number };
  /** The workspace's model for `review_intent` (AC-42). */
  resolveModel(workspaceId: string): Promise<FeatureModelChoice>;
  llm(provider: FeatureModelChoice['provider']): Promise<LLMProvider>;
  now?: () => Date;
  /** Test-only override of INTENT_TIMEOUT_MS (attempt and overall bound). */
  timeoutMs?: number;
}

export interface IntentLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** Sizes of the classifier prompt, for the review Live Log (AC-94). Never text. */
export interface IntentDiagnostics {
  promptSections: { section: string; chars: number; tokens: number }[];
  estimatedTokensIn: number;
  sources: IntentSource[];
}

/** What a review gets from the intent step (AC-49 … AC-53). */
export type ReviewIntentResult =
  | {
      status: 'cached' | 'stale' | 'derived';
      record: PrIntentRecord;
      currentHeadSha: string;
      diagnostics: IntentDiagnostics | null;
    }
  | { status: 'unavailable'; reason: string };

interface DeriveOutcome {
  record: PrIntentRecord;
  currentHeadSha: string;
  diagnostics: IntentDiagnostics;
}

/** The AC-91 log line of one derivation (sizes, ids and statuses only; AC-92). */
interface IntentLogEntry {
  prId: string;
  trigger: 'manual' | 'review';
  provider: string | null;
  model: string | null;
  promptSections: IntentDiagnostics['promptSections'] | null;
  estimatedTokensIn: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  sources: { kind: string; ref: string; status: string; reason: string | null }[] | null;
  confidence: IntentConfidence | null;
  durationMs: number | null;
}

/** Error text kept in logs and Live Log reasons. */
const ERROR_TEXT_MAX = 200;

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length <= ERROR_TEXT_MAX ? msg : `${msg.slice(0, ERROR_TEXT_MAX - 1)}…`;
}

/** Fetched issue / document texts and the source list in body order. */
interface Gathered {
  /** Sources in order: title, body, body refs, files. Statuses of fetched items are filled later. */
  sources: IntentSource[];
  issues: { idx: number; text: IssueText }[];
  docs: { idx: number; text: DocText }[];
  files: IntentFile[];
}

/**
 * Intent Layer (specs/intent-layer/spec.md, SPEC-06): one cached intent per PR,
 * derived by one cheap structured call from the PR title, body, linked issues,
 * plan / spec documents and changed-file hunk headers (never the code).
 * Confidence and sources are computed here, not by the model.
 */
export class IntentService {
  /** Derivations in flight, by PR (AC-15, AC-51). One API process by design. */
  private readonly inFlight = new Map<string, Promise<DeriveOutcome>>();

  constructor(private readonly deps: IntentDeps) {}

  /** AC-8 … AC-11: the stored intent; no model, no GitHub. */
  async get(workspaceId: string, prId: string): Promise<PrIntentResponse> {
    const pull = await this.deps.store.findPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const intent = (await this.deps.intents.read(prId)) ?? null;
    return { intent, stale: isIntentStale(intent, pull.headSha), current_head_sha: pull.headSha };
  }

  /** AC-12 … AC-15: derive synchronously. Order (D9): 404 → 409 → key → sources. */
  async derive(workspaceId: string, prId: string, log: IntentLogger): Promise<PrIntentResponse> {
    const pull = await this.deps.store.findPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    if (this.inFlight.has(prId)) {
      throw new AppError('intent_in_progress', 'Intent is already being derived for this PR.', 409);
    }
    const o = await this.singleFlight(workspaceId, pull, log, 'manual');
    return {
      intent: o.record,
      stale: isIntentStale(o.record, o.currentHeadSha),
      current_head_sha: o.currentHeadSha,
    };
  }

  /**
   * The intent step of a review (AC-49 … AC-53). Waits for an in-flight
   * derivation, uses a stored intent as is (even stale), otherwise derives
   * under the same single-flight. Never throws: any failure is `unavailable`.
   */
  async forReview(workspaceId: string, prId: string, log: IntentLogger): Promise<ReviewIntentResult> {
    try {
      const pending = this.inFlight.get(prId);
      if (pending) return await this.awaitPending(workspaceId, prId, pending);

      const pull = await this.deps.store.findPull(workspaceId, prId);
      if (!pull) return { status: 'unavailable', reason: 'pull request not found' };
      const stored = await this.storedResult(pull);
      if (stored) return stored;

      // A manual derivation may have started while we read the database.
      const raced = this.inFlight.get(prId);
      if (raced) return await this.awaitPending(workspaceId, prId, raced);

      const o = await this.singleFlight(workspaceId, pull, log, 'review');
      return { status: 'derived', record: o.record, currentHeadSha: o.currentHeadSha, diagnostics: o.diagnostics };
    } catch (err) {
      return { status: 'unavailable', reason: errorText(err) };
    }
  }

  /** D17: a failed in-flight derivation falls back to the stored record. */
  private async awaitPending(
    workspaceId: string,
    prId: string,
    pending: Promise<DeriveOutcome>,
  ): Promise<ReviewIntentResult> {
    try {
      const o = await pending;
      return { status: 'derived', record: o.record, currentHeadSha: o.currentHeadSha, diagnostics: o.diagnostics };
    } catch (err) {
      const pull = await this.deps.store.findPull(workspaceId, prId).catch(() => undefined);
      const stored = pull ? await this.storedResult(pull).catch(() => null) : null;
      return stored ?? { status: 'unavailable', reason: errorText(err) };
    }
  }

  private async storedResult(pull: IntentPull): Promise<ReviewIntentResult | null> {
    const rec = await this.deps.intents.read(pull.id);
    if (!rec) return null;
    const status = isIntentStale(rec, pull.headSha) ? 'stale' : 'cached';
    return { status, record: rec, currentHeadSha: pull.headSha, diagnostics: null };
  }

  /** Check-and-set without an `await` in between, so it is atomic in one tick (D9). */
  private async singleFlight(
    workspaceId: string,
    pull: IntentPull,
    log: IntentLogger,
    trigger: 'manual' | 'review',
  ): Promise<DeriveOutcome> {
    const p = this.runDerive(workspaceId, pull, log, trigger);
    this.inFlight.set(pull.id, p);
    try {
      return await p;
    } finally {
      if (this.inFlight.get(pull.id) === p) this.inFlight.delete(pull.id);
    }
  }

  private async runDerive(
    workspaceId: string,
    pull: IntentPull,
    log: IntentLogger,
    trigger: 'manual' | 'review',
  ): Promise<DeriveOutcome> {
    const { deps } = this;
    const started = Date.now();
    const entry: IntentLogEntry = {
      prId: pull.id,
      trigger,
      provider: null,
      model: null,
      promptSections: null,
      estimatedTokensIn: null,
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      sources: null,
      confidence: null,
      durationMs: null,
    };
    let failure: unknown = null;
    try {
      // AC-14 / AC-42: resolve the model and its key before gathering anything.
      const choice = await deps.resolveModel(workspaceId);
      entry.provider = choice.provider;
      entry.model = choice.model;
      let llm: LLMProvider;
      try {
        llm = await deps.llm(choice.provider);
      } catch (err) {
        if (err instanceof ConfigError) {
          throw new ConfigError(`No API key for ${choice.provider}. Add it in Settings → API keys.`);
        }
        throw err;
      }

      const gathered = await this.gather(pull);
      const { messages, sources, composition, total } = this.assemble(pull, gathered);
      entry.sources = sources.map((s) => ({ kind: s.kind, ref: s.ref, status: s.status, reason: s.reason }));
      entry.promptSections = composition;
      entry.estimatedTokensIn = total;

      // AC-41 / AC-47: exactly one structured call; the same limit bounds one
      // attempt (timeoutMs) and the whole call including retries (signal).
      const timeoutMs = deps.timeoutMs ?? INTENT_TIMEOUT_MS;
      const overall = AbortSignal.timeout(timeoutMs);
      let res: StructuredResult<IntentModelOutput>;
      try {
        res = await llm.completeStructured({
          model: choice.model,
          schema: IntentModelOutput,
          schemaName: INTENT_SCHEMA_NAME,
          messages,
          temperature: 0.1,
          maxTokens: INTENT_MAX_TOKENS,
          timeoutMs,
          signal: overall,
        });
      } catch (err) {
        // D10 / AC-13: the stored row is untouched on every failure path.
        if (err instanceof AppError) throw err;
        if (isLlmTimeout(err) || overall.aborted) {
          throw new ExternalServiceError(
            `Intent derivation failed: Model call timed out after ${wholeSeconds(timeoutMs)} s`,
          );
        }
        throw new ExternalServiceError(`Intent derivation failed: ${errorText(err)}`);
      }
      entry.tokensIn = res.tokensIn;
      entry.tokensOut = res.tokensOut;
      entry.costUsd = res.costUsd ?? null;

      const out = clipOutput(res.data);
      // AC-36: confidence from the sources only.
      const confidence = computeConfidence({ bodyMeaningful: isMeaningfulBody(pull.body), sources });
      entry.confidence = confidence;
      const save: IntentSave = {
        summary: out.summary,
        in_scope: out.in_scope,
        out_of_scope: out.out_of_scope,
        confidence,
        sources,
        missing_context: missingContext(sources),
        head_sha: pull.headSha,
        provider: choice.provider,
        model: choice.model,
        // A null cost (unknown model price) stays null, never 0.
        usage: { tokens_in: res.tokensIn, tokens_out: res.tokensOut, cost_usd: res.costUsd ?? null },
        created_at: (deps.now ?? (() => new Date()))().toISOString(),
      };
      await deps.intents.save(pull.id, save);

      // A commit synced while the model ran shows as stale right away (AC-10).
      const current = (await deps.store.currentHeadSha(pull.id)) ?? pull.headSha;
      return {
        record: { pr_id: pull.id, ...save },
        currentHeadSha: current,
        diagnostics: { promptSections: composition, estimatedTokensIn: total, sources },
      };
    } catch (err) {
      failure = err;
      throw err;
    } finally {
      entry.durationMs = Date.now() - started;
      if (failure) {
        const code = failure instanceof AppError ? failure.code : 'internal_error';
        log.warn({ ...entry, error: { code, message: errorText(failure) } }, 'pr intent failed');
      } else {
        log.info(entry, 'pr intent derived');
      }
    }
  }

  /** AC-18 … AC-31: every source on its own; a failure only marks it unavailable. */
  private async gather(pull: IntentPull): Promise<Gathered> {
    const { deps } = this;
    const sources: IntentSource[] = [
      { kind: 'pr_title', ref: `PR #${pull.number}`, status: 'used', reason: null },
      pull.body && pull.body.trim().length > 0
        ? { kind: 'pr_body', ref: `PR #${pull.number}`, status: 'used', reason: null }
        : { kind: 'pr_body', ref: `PR #${pull.number}`, status: 'unavailable', reason: REASONS.empty },
    ];

    const planned = applyLimits(parseBodyRefs(pull.body, pull.repo));
    const issueJobs: Promise<{ idx: number; text: IssueText } | null>[] = [];
    const docJobs: { idx: number; path: string }[] = [];
    for (const p of planned) {
      const idx = sources.length;
      if (p.kind === 'record') {
        sources.push(p.source);
      } else if (p.kind === 'issue') {
        sources.push({ kind: 'issue', ref: p.ref, status: 'used', reason: null });
        // AC-22: one best-effort attempt per issue, in parallel (D8).
        issueJobs.push(
          withTimeout(deps.issue(pull.repo, p.n), ISSUE_TIMEOUT_MS).then(
            (got) => ({ idx, text: { n: p.n, title: got.title, body: got.body ?? null } }),
            (err) => {
              sources[idx] = { ...sources[idx]!, status: 'unavailable', reason: issueReason(err) };
              return null;
            },
          ),
        );
      } else {
        sources.push({ kind: 'doc', ref: p.ref, status: 'used', reason: null });
        docJobs.push({ idx, path: p.path });
      }
    }

    const [issues, docs, files] = await Promise.all([
      Promise.all(issueJobs).then((r) => r.filter((x): x is { idx: number; text: IssueText } => x !== null)),
      this.readDocs(pull, docJobs, sources),
      deps.prFiles(pull.id).catch(() => [] as IntentFile[]),
    ]);

    sources.push(
      files.length > 0
        ? { kind: 'files', ref: `${files.length} files`, status: 'used', reason: null }
        : { kind: 'files', ref: '0 files', status: 'unavailable', reason: REASONS.filesNotLoaded },
    );
    return { sources, issues, docs, files };
  }

  /**
   * AC-23 / OQ1: documents at the PR head through the git adapter, one after
   * another within `DOCS_BUDGET_MS`, with at most one `fetchHead` when the head
   * commit is not in the clone yet.
   */
  private async readDocs(
    pull: IntentPull,
    jobs: { idx: number; path: string }[],
    sources: IntentSource[],
  ): Promise<{ idx: number; text: DocText }[]> {
    const mark = (idx: number, reason: string) => {
      sources[idx] = { ...sources[idx]!, status: 'unavailable', reason };
    };
    if (jobs.length === 0) return [];
    if (!pull.cloned) {
      for (const j of jobs) mark(j.idx, REASONS.noClone);
      return [];
    }
    const deadline = Date.now() + DOCS_BUDGET_MS;
    let fetched = false;
    const out: { idx: number; text: DocText }[] = [];
    for (const j of jobs) {
      try {
        const left = () => deadline - Date.now();
        if (left() <= 0) throw new TimeoutError(DOCS_BUDGET_MS);
        let r = await withTimeout(this.deps.git.readAt(pull.repo, pull.headSha, j.path), left());
        if (r.status === 'missing_commit' && !fetched) {
          fetched = true;
          try {
            await withTimeout(this.deps.git.fetchHead(pull.repo, pull.number), Math.max(1, left()));
            r = await withTimeout(this.deps.git.readAt(pull.repo, pull.headSha, j.path), Math.max(1, left()));
          } catch (err) {
            if (err instanceof TimeoutError) throw err;
          }
        }
        if (r.status === 'ok') out.push({ idx: j.idx, text: { path: j.path, content: r.content } });
        else if (r.status === 'missing_commit') mark(j.idx, REASONS.commitNotFetched);
        else if (r.status === 'not_found') mark(j.idx, REASONS.notFound);
        else mark(j.idx, REASONS.tooLarge);
      } catch (err) {
        if (err instanceof TimeoutError) mark(j.idx, REASONS.timeout);
        else if (err instanceof Error && err.message.startsWith('Path escapes')) mark(j.idx, REASONS.invalidPath);
        else mark(j.idx, REASONS.fetchFailed);
      }
    }
    return out;
  }

  /**
   * Sections within their quotas, then the complete messages within the total
   * budget (AC-37 … AC-40). Returns the exact messages and the final sources.
   */
  private assemble(pull: IntentPull, g: Gathered) {
    const count = (text: string) => this.deps.tokenizer.count(text);
    const Q = SECTION_QUOTAS;

    const title = buildTitleSection(pull.title, Q.title, count);
    const bodies = new Map<number, ReturnType<typeof buildBodySection>>();
    const bodyFor = (quota: number) => {
      let s = bodies.get(quota);
      if (!s) bodies.set(quota, (s = buildBodySection(pull.body, quota, count)));
      return s;
    };
    const files = buildFilesSection(g.files, Q.files, count);

    // Packed once in quota; entries `fitTotal` drops later become `budget`.
    const issuesPacked = buildIssuesSection(g.issues.map((i) => i.text), Q.issues, count);
    const docsPacked = buildDocsSection(g.docs.map((d) => d.text), Q.docs, count);
    const issuesIn = g.issues.filter((_, i) => issuesPacked.statuses[i] !== 'budget');
    const docsIn = g.docs.filter((_, i) => docsPacked.statuses[i] !== 'budget');
    const issueSections = new Map<number, Section>();
    const docSections = new Map<number, Section>();
    const issuesFor = (n: number) => {
      let s = issueSections.get(n);
      if (!s) {
        s = n === issuesIn.length ? issuesPacked.section : n === 0 ? EMPTY_SECTION : buildIssuesSection(issuesIn.slice(0, n).map((i) => i.text), Q.issues, count).section;
        issueSections.set(n, s);
      }
      return s;
    };
    const docsFor = (n: number) => {
      let s = docSections.get(n);
      if (!s) {
        s = n === docsIn.length ? docsPacked.section : n === 0 ? EMPTY_SECTION : buildDocsSection(docsIn.slice(0, n).map((d) => d.text), Q.docs, count).section;
        docSections.set(n, s);
      }
      return s;
    };

    const statusOf = (s: EntryStatus): Pick<IntentSource, 'status' | 'reason'> =>
      s === 'budget' ? { status: 'unavailable', reason: REASONS.budget } : { status: s, reason: null };

    const sourcesFor = (state: FitState): IntentSource[] => {
      const out = g.sources.map((s) => ({ ...s }));
      out[0] = { ...out[0]!, status: title.truncated ? 'truncated' : 'used' };
      if (out[1]!.status !== 'unavailable') out[1] = { ...out[1]!, status: bodyFor(state.bodyQuota).truncated ? 'truncated' : 'used' };
      g.issues.forEach((it, i) => {
        out[it.idx] = { ...out[it.idx]!, ...statusOf(issuesPacked.statuses[i] ?? 'budget') };
      });
      g.docs.forEach((d, i) => {
        out[d.idx] = { ...out[d.idx]!, ...statusOf(docsPacked.statuses[i] ?? 'budget') };
      });
      issuesIn.slice(issuesIn.length - state.droppedIssues).forEach((it) => {
        out[it.idx] = { ...out[it.idx]!, ...statusOf('budget') };
      });
      docsIn.slice(docsIn.length - state.droppedDocs).forEach((d) => {
        out[d.idx] = { ...out[d.idx]!, ...statusOf('budget') };
      });
      const last = out.length - 1;
      if (out[last]!.kind === 'files' && out[last]!.status !== 'unavailable') {
        out[last] = { ...out[last]!, status: files.truncated ? 'truncated' : 'used' };
      }
      return out;
    };

    let sections: Record<'title' | 'body' | 'issues' | 'docs' | 'files', string> = {
      title: '',
      body: '',
      issues: '',
      docs: '',
      files: '',
    };
    const build = (state: FitState): ChatMessage[] => {
      sections = {
        title: title.text,
        body: bodyFor(state.bodyQuota).text,
        issues: issuesFor(issuesIn.length - state.droppedIssues).text,
        docs: docsFor(docsIn.length - state.droppedDocs).text,
        files: files.text,
      };
      return buildIntentMessages({
        sections: Object.values(sections),
        missingContext: missingContext(sourcesFor(state)),
        count,
      });
    };

    const fitted = fitTotal({
      build,
      count,
      budget: INTENT_INPUT_BUDGET,
      docs: docsIn.length,
      issues: issuesIn.length,
      bodyQuota: Q.body,
    });
    const sources = sourcesFor(fitted.state);
    const composition = promptComposition({ system: fitted.messages[0]!.content, ...sections }, count);
    return { messages: fitted.messages, sources, composition, total: fitted.total };
  }
}

/** AC-25: a short reason for a failed issue read. */
function issueReason(err: unknown): string {
  if (err instanceof ConfigError) return REASONS.noToken;
  if (err instanceof TimeoutError) return REASONS.timeout;
  const status =
    (err as { status?: number })?.status ??
    (err as { statusCode?: number })?.statusCode ??
    (err as { response?: { status?: number } })?.response?.status;
  if (status === 404) return REASONS.notFound;
  if (status === 401 || status === 403) return REASONS.noToken;
  return REASONS.fetchFailed;
}
