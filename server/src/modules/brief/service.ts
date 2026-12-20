import {
  BriefModelOutput,
  BriefSource,
  PrBriefRecord,
  type BlastRadiusReport,
  type BriefInputTokens,
  type ChatMessage,
  type FeatureModelChoice,
  type Intent,
  type LLMProvider,
  type PrBriefResponse,
  type StructuredResult,
} from '@devdigest/shared';
import { AppError, ConfigError, ConflictError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { withTimeout } from '../../platform/resilience.js';
import { isLlmTimeout, wholeSeconds } from '@devdigest/reviewer-core';
import {
  BRIEF_MAX_TOKENS,
  BRIEF_SCHEMA_NAME,
  BRIEF_TIMEOUT_MS,
  INPUT_BUDGET_TOKENS,
  ISSUE_TIMEOUT_MS,
  SECTION_HEADINGS,
  SECTION_QUOTAS,
  type DropKey,
} from './constants.js';
import {
  EMPTY_SECTION,
  blastCallers,
  buildBlastSection,
  buildDocsSection,
  buildFilesSection,
  buildFindingsSection,
  enforceTotalBudget,
  fitText,
  groundBrief,
  hunkRanges,
  isStale,
  latestFindings,
  parseLinkedIssueRef,
  type BriefFile,
  type BriefFinding,
  type HunkRange,
  type ReviewWithFindings,
  type Section,
} from './helpers.js';
import { buildBriefMessages } from './prompt.js';

// ---- Ports (implemented in infrastructure, wired in platform/container.ts) ----

/** The PR fields the brief needs, already scoped to the workspace. */
export interface BriefPull {
  id: string;
  repoId: string;
  number: number;
  title: string;
  body: string | null;
  headSha: string;
  repo: { owner: string; name: string };
}

/** `pr_brief` persistence plus the workspace-scoped PR read. */
export interface BriefStore {
  findPull(workspaceId: string, prId: string): Promise<BriefPull | undefined>;
  /** Raw `pr_brief.json`, or undefined when there is no row. */
  readBrief(prId: string): Promise<unknown | undefined>;
  /** Insert or replace the row (AC-5). */
  saveBrief(prId: string, record: PrBriefRecord): Promise<void>;
  /** `pull_requests.head_sha` right now (AC-13). */
  currentHeadSha(prId: string): Promise<string | undefined>;
}

export interface BriefDeps {
  store: BriefStore;
  reviews: {
    prFiles(prId: string): Promise<BriefFile[]>;
    intent(prId: string): Promise<Intent | undefined>;
    /** Newest first, each with its findings. */
    reviewsForPull(prId: string): Promise<ReviewWithFindings[]>;
  };
  /** The service behind `GET /pulls/:id/blast` (AC-17). */
  blast: { forPull(workspaceId: string, prId: string): Promise<{ report: BlastRadiusReport }> };
  docs: {
    buildRepoDocs(
      workspaceId: string,
      repoId: string,
    ): Promise<{ cloned: boolean; docs: { path: string; content: string }[] }>;
  };
  /** One linked-issue read through the GitHub adapter; may throw (no token, offline, 404). */
  issue(repo: { owner: string; name: string }, n: number): Promise<{ title: string; body?: string | null }>;
  tokenizer: { count(text: string): number };
  /** The workspace's model for `risk_brief` (AC-32). */
  resolveModel(workspaceId: string): Promise<FeatureModelChoice>;
  llm(provider: FeatureModelChoice['provider']): Promise<LLMProvider>;
  now?: () => Date;
  /** Test-only override of BRIEF_TIMEOUT_MS: attempt bound and overall bound of the call (SPEC-05). */
  timeoutMs?: number;
}

export interface BriefLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** The AC-35 log line of one generation. */
interface BriefLogEntry {
  prId: string;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  attempts: number | null;
  inputTokens: BriefInputTokens | null;
  dropped: { risks: number; review_focus: number } | null;
  droppedSections: DropKey[] | null;
  missingSources: BriefSource[] | null;
}

/** Everything one generation gathered before the model call. */
interface BriefFacts {
  intent: Intent | undefined;
  issue: { n: number; title: string; body: string | null } | null;
  report: BlastRadiusReport | null;
  findings: BriefFinding[];
  docs: { path: string; content: string }[];
  missing: Set<BriefSource>;
}

/**
 * PR Brief (specs/pr-brief/spec.md, SPEC-04): one cached, grounded brief per PR.
 * Facts are computed by code, the model is called once, and every path or line
 * it returns is checked against `pr_files` and the Blast radius callers.
 */
export class BriefService {
  /** PRs with a generation in flight (AC-10). One API process by design. */
  private readonly inFlight = new Set<string>();

  constructor(private readonly deps: BriefDeps) {}

  async get(workspaceId: string, prId: string, log: BriefLogger): Promise<PrBriefResponse> {
    const pull = await this.deps.store.findPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const raw = await this.deps.store.readBrief(prId);
    let brief: PrBriefRecord | null = null;
    if (raw !== undefined) {
      const parsed = PrBriefRecord.safeParse(raw);
      if (parsed.success) brief = parsed.data;
      else log.warn({ prId, issues: parsed.error.issues }, 'stored pr_brief failed PrBriefRecord; returning null');
    }
    return { brief, stale: isStale(brief, pull.headSha), current_head_sha: pull.headSha };
  }

  async generate(workspaceId: string, prId: string, log: BriefLogger): Promise<PrBriefResponse> {
    const pull = await this.deps.store.findPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const prFiles = await this.deps.reviews.prFiles(prId);
    if (prFiles.length === 0) throw new ConflictError('Open the PR first to load its changed files.');
    if (this.inFlight.has(prId)) {
      throw new AppError('brief_in_progress', 'A brief is already being generated for this PR.', 409);
    }
    this.inFlight.add(prId);
    try {
      return await this.run(workspaceId, pull, prFiles, log);
    } finally {
      this.inFlight.delete(prId);
    }
  }

  private async run(
    workspaceId: string,
    pull: BriefPull,
    prFiles: BriefFile[],
    log: BriefLogger,
  ): Promise<PrBriefResponse> {
    const { deps } = this;
    // AC-35: one log line per generation, success or failure; unreached values stay null.
    const entry: BriefLogEntry = {
      prId: pull.id,
      model: null,
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      attempts: null,
      inputTokens: null,
      dropped: null,
      droppedSections: null,
      missingSources: null,
    };
    let failure: unknown = null;
    try {
      // AC-8: resolve the model and its key before gathering anything.
      const choice = await deps.resolveModel(workspaceId);
      entry.model = `${choice.provider}/${choice.model}`;
      let llm: LLMProvider;
      try {
        llm = await deps.llm(choice.provider);
      } catch (err) {
        if (err instanceof ConfigError) {
          throw new ConfigError(`No API key for ${choice.provider}. Add it in Settings → API keys.`);
        }
        throw err;
      }

      const facts = await this.gather(workspaceId, pull);
      const missingSources = BriefSource.options.filter((s) => facts.missing.has(s));
      entry.missingSources = missingSources;
      const { messages, total, droppedSections, sectionTokens } = this.assemble(pull, prFiles, facts, missingSources);
      // AC-30: per-section tokens, total over the submitted messages.
      const inputTokens: BriefInputTokens = { ...sectionTokens, total };
      entry.inputTokens = inputTokens;
      entry.droppedSections = droppedSections;

      // AC-31 / AC-34: exactly one structured call.
      // SPEC-05 AC-31: the same limit bounds one attempt (timeoutMs) and the whole
      // call including retries (signal), so real providers end within it too.
      const timeoutMs = this.deps.timeoutMs ?? BRIEF_TIMEOUT_MS;
      const overall = AbortSignal.timeout(timeoutMs);
      let res: StructuredResult<BriefModelOutput>;
      try {
        res = await llm.completeStructured({
          model: choice.model,
          schema: BriefModelOutput,
          schemaName: BRIEF_SCHEMA_NAME,
          messages,
          temperature: 0.2,
          maxTokens: BRIEF_MAX_TOKENS,
          timeoutMs,
          signal: overall,
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Q6b/c: still a 502 external_service_error, with a clear timeout message.
        if (isLlmTimeout(err) || overall.aborted) {
          throw new ExternalServiceError(
            `Brief generation failed: Model call timed out after ${wholeSeconds(timeoutMs)} s`,
          );
        }
        throw new ExternalServiceError(`Brief generation failed: ${(err as Error)?.message ?? String(err)}`);
      }
      entry.tokensIn = res.tokensIn;
      entry.tokensOut = res.tokensOut;
      entry.costUsd = res.costUsd;
      entry.attempts = res.attempts;

      // Grounding (AC-37 … AC-46). Callers count only when Blast is usable (AC-39).
      const ranges = new Map<string, HunkRange[]>();
      for (const f of prFiles) ranges.set(f.path, [...(ranges.get(f.path) ?? []), ...hunkRanges(f.patch)]);
      const callers = new Map<string, Set<number>>();
      if (facts.report && !facts.report.degraded) {
        for (const c of blastCallers(facts.report)) {
          let lines = callers.get(c.file);
          if (!lines) callers.set(c.file, (lines = new Set()));
          lines.add(c.line);
        }
      }
      const grounded = groundBrief(res.data, { prFiles: ranges, callers });
      entry.dropped = grounded.dropped;

      const record: PrBriefRecord = {
        version: 1,
        head_sha: pull.headSha,
        generated_at: (deps.now ?? (() => new Date()))().toISOString(),
        model: `${choice.provider}/${choice.model}`,
        summary: grounded.summary,
        risks: grounded.risks,
        review_focus: grounded.review_focus,
        intent: facts.intent ?? null,
        missing_sources: missingSources,
        dropped: grounded.dropped,
        // A null cost (unknown model price) stays null, never 0 (AC-36).
        usage: { tokens_in: res.tokensIn, tokens_out: res.tokensOut, cost_usd: res.costUsd ?? null },
        input_tokens: inputTokens,
      };
      await deps.store.saveBrief(pull.id, record);

      // A commit synced while the model ran shows as stale right away (AC-13, CMR-4).
      const current = (await deps.store.currentHeadSha(pull.id)) ?? pull.headSha;
      return { brief: record, stale: isStale(record, current), current_head_sha: current };
    } catch (err) {
      failure = err;
      throw err;
    } finally {
      if (failure) {
        const error = failure instanceof Error ? failure.message : String(failure);
        log.warn({ ...entry, error }, 'pr brief failed');
      } else {
        log.info(entry, 'pr brief generated');
      }
    }
  }

  /** AC-15 … AC-22: each source on its own; a failure only marks it missing. */
  private async gather(workspaceId: string, pull: BriefPull): Promise<BriefFacts> {
    const { deps } = this;
    const missing = new Set<BriefSource>(['smart_diff']);

    let intent: Intent | undefined;
    try {
      intent = await deps.reviews.intent(pull.id);
    } catch {
      intent = undefined;
    }
    if (!intent) missing.add('intent');

    let issue: BriefFacts['issue'] = null;
    const n = parseLinkedIssueRef(pull.body);
    if (n != null) {
      try {
        const got = await withTimeout(deps.issue(pull.repo, n), ISSUE_TIMEOUT_MS);
        issue = { n, title: got.title, body: got.body ?? null };
      } catch {
        issue = null;
      }
    }
    if (!issue) missing.add('linked_issue');

    let report: BlastRadiusReport | null = null;
    try {
      report = (await deps.blast.forPull(workspaceId, pull.id)).report;
    } catch {
      report = null;
    }
    if (!report || report.degraded) missing.add('blast');

    let findings: BriefFinding[] = [];
    try {
      findings = latestFindings(await deps.reviews.reviewsForPull(pull.id));
    } catch {
      findings = [];
    }
    if (findings.length === 0) missing.add('review_findings');

    let docs: { path: string; content: string }[] = [];
    try {
      const r = await deps.docs.buildRepoDocs(workspaceId, pull.repoId);
      docs = r.cloned ? r.docs : [];
    } catch {
      docs = [];
    }
    if (docs.length === 0) missing.add('project_context');

    return { intent, issue, report, findings, docs, missing };
  }

  /**
   * Sections within their quotas, then the complete messages within the total
   * budget (AC-24 … AC-29). Returns the exact messages to submit.
   */
  private assemble(pull: BriefPull, prFiles: BriefFile[], facts: BriefFacts, missingSources: BriefSource[]) {
    const count = (text: string) => this.deps.tokenizer.count(text);
    const Q = SECTION_QUOTAS;

    const title = fitText({ heading: SECTION_HEADINGS.title, label: 'pr_title', body: pull.title, quota: Q.title, count });
    const bodyText = pull.body?.trim() ? pull.body : '(no description)';
    const bodies = new Map<number, Section>();
    const bodyFor = (quota: number) => {
      let s = bodies.get(quota);
      if (!s) bodies.set(quota, (s = fitText({ heading: SECTION_HEADINGS.body, label: 'pr_body', body: bodyText, quota, count })));
      return s;
    };
    const issue = facts.issue
      ? fitText({
          heading: SECTION_HEADINGS.linked_issue,
          label: 'linked_issue',
          body: `#${facts.issue.n} ${facts.issue.title}\n\n${facts.issue.body ?? ''}`.trimEnd(),
          quota: Q.linked_issue,
          count,
        })
      : EMPTY_SECTION;
    const files = buildFilesSection(prFiles, Q.files, count);
    const blastFull = facts.report ? buildBlastSection(facts.report, Q.blast, count, { includeCallers: true }) : EMPTY_SECTION;
    let blastNoCallers: Section | undefined;
    const findings = buildFindingsSection(facts.findings, Q.findings, count);
    const docs = buildDocsSection(facts.docs, Q.docs, count);

    let used: Record<'title' | 'body' | 'linked_issue' | 'files' | 'blast' | 'findings' | 'docs', number> = {
      title: 0,
      body: 0,
      linked_issue: 0,
      files: 0,
      blast: 0,
      findings: 0,
      docs: 0,
    };
    const build = (dropped: readonly DropKey[], bodyQuota: number): ChatMessage[] => {
      const body = bodyFor(bodyQuota);
      let blast = blastFull;
      if (dropped.includes('blast_callers') && facts.report) {
        blastNoCallers ??= buildBlastSection(facts.report, Q.blast, count, { includeCallers: false });
        blast = blastNoCallers;
      }
      const parts = {
        title,
        body,
        linked_issue: dropped.includes('linked_issue') ? EMPTY_SECTION : issue,
        files,
        blast,
        findings: dropped.includes('findings') ? EMPTY_SECTION : findings,
        docs: dropped.includes('docs') ? EMPTY_SECTION : docs,
      };
      used = {
        title: parts.title.tokens,
        body: parts.body.tokens,
        linked_issue: parts.linked_issue.tokens,
        files: parts.files.tokens,
        blast: parts.blast.tokens,
        findings: parts.findings.tokens,
        docs: parts.docs.tokens,
      };
      return buildBriefMessages({ sections: Object.values(parts).map((p) => p.text), missingSources });
    };

    const fitted = enforceTotalBudget({ build, count, budget: INPUT_BUDGET_TOKENS, bodyQuota: Q.body });
    const system = count(fitted.messages[0]!.content);
    return { ...fitted, sectionTokens: { system, ...used }, docsSent: docs.sent };
  }
}
