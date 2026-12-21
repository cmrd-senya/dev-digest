import type { Container, DeadlineOverrides } from '../../platform/container.js';
import type { Provider, Review, RunTrace, UnifiedDiff } from '@devdigest/shared';
import {
  reviewPullRequest,
  countBlockers,
  renderSkill,
  wholeSeconds,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
} from '@devdigest/reviewer-core';
import { RunLogger } from '../../platform/run-logger.js';
import * as schema from '../../db/schema.js';
import type { AgentRow } from '../../db/rows.js';
import type { ReviewRepository, FindingRow, PullRow, ReviewRow } from './repository.js';
import {
  AGENT_MODEL_DEADLINE_MS,
  ENRICHMENT_TIMEOUT_MS,
  REVIEW_LLM_TIMEOUT_MS,
  REVIEW_MAX_TOKENS,
  REVIEW_STREAM_TIMEOUT_MS,
  REVIEW_STRATEGY,
} from './constants.js';
import { intentLogLines, raceAbort, taskLine, toReviewIntent, withTimeout, type IntentForReview } from './helpers.js';
import type { ReviewIntent } from '@devdigest/reviewer-core';
import { loadDiff } from './diff-loader.js';

/** One run's Project context, as `container.context.buildRunSpecs` returns it. */
type RunSpecs = Awaited<ReturnType<Container['context']['buildRunSpecs']>>;

/** Thrown by a run when the user cancels it mid-flight (between map files). */
export class RunCancelledError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelledError';
  }
}

/** The agent's model step ran past AGENT_MODEL_DEADLINE_MS (SPEC-05 AC-22). */
export class AgentDeadlineError extends Error {
  constructor(readonly deadlineMs: number) {
    super(`Agent run exceeded the ${wholeSeconds(deadlineMs)} s model deadline`);
    this.name = 'AgentDeadlineError';
  }
}

/** Minimal structured logger (pino-compatible: (obj, msg)) for runtime logs. */
export type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

const NOOP_LOGGER: Logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

// A reduced "Review per file" — same schema as Review (the model returns a small
// Review per file; we merge findings + take the worst verdict / mean score).
export type RunOutcome = {
  review: ReviewRow;
  findings: FindingRow[];
  grounding: string;
  raw: Review;
};

/**
 * Owns the background execution of queued agent runs (extracted from
 * ReviewService; behaviour unchanged). Loads the diff + intent once, then
 * map-reduces each agent, streaming events over the runBus and persisting each
 * review. Per-agent failures are isolated.
 */
export class ReviewRunExecutor {
  constructor(
    private container: Container,
    private repo: ReviewRepository,
    private agents: Container['agentsRepo'],
    deadlines: DeadlineOverrides = {},
  ) {
    this.streamTimeoutMs = deadlines.reviewStreamTimeoutMs ?? REVIEW_STREAM_TIMEOUT_MS;
    this.llmTimeoutMs = deadlines.reviewLlmTimeoutMs ?? REVIEW_LLM_TIMEOUT_MS;
    this.agentDeadlineMs = deadlines.agentModelDeadlineMs ?? AGENT_MODEL_DEADLINE_MS;
  }

  /** Attempt bound of an OpenRouter (streamed) review call. */
  private readonly streamTimeoutMs: number;
  /** Attempt bound of an OpenAI / Anthropic review call. */
  private readonly llmTimeoutMs: number;
  /** Overall bound of one agent's model step. */
  private readonly agentDeadlineMs: number;

  /** Per-provider review attempt bound and the Live Log line naming the limits (AC-19, AC-20). */
  private modelLimits(provider: string): { timeoutMs: number; line: string } {
    const agent = `${wholeSeconds(this.agentDeadlineMs)} s per agent`;
    if (provider === 'openrouter') {
      return {
        timeoutMs: this.streamTimeoutMs,
        line:
          `Model limits: streaming, ${wholeSeconds(DEFAULT_IDLE_TIMEOUT_MS)} s idle ` +
          `(${wholeSeconds(DEFAULT_FIRST_TOKEN_TIMEOUT_MS)} s to first token), ` +
          `${wholeSeconds(this.streamTimeoutMs)} s per call, ${agent}`,
      };
    }
    return {
      timeoutMs: this.llmTimeoutMs,
      line: `Model limits: ${wholeSeconds(this.llmTimeoutMs)} s per call, ${agent}`,
    };
  }

  /**
   * Background execution of the queued agent runs (NOT awaited by the route).
   * Loads the diff + intent once, then map-reduces each agent, streaming events
   * over the runBus and persisting each review. Per-agent failures are isolated.
   */
  async executeRuns(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    jobs: { agent: AgentRow; runId: string }[],
    logger?: Logger,
  ): Promise<void> {
    // ONE logger fanned out over every queued run: shared pre-work (diff +
    // intent) is streamed into each target agent's Live Log and persisted into
    // each run's trace. Per-agent work below narrows it to a single run.
    const runLog = new RunLogger(
      this.container.runBus,
      jobs.map((j) => j.runId),
      logger,
      { prId: pull.id },
    );

    // Pre-work failure (e.g. diff load) fails EVERY queued run. The error was
    // already emitted via runLog (fanned out → in each run's buffer); here we
    // mark the rows failed and persist the buffered log so it survives a reload.
    const failAll = async (msg: string) => {
      for (const { runId, agent } of jobs) {
        await this.repo
          .completeAgentRun(runId, {
            status: 'failed',
            durationMs: 0,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: null,
            findingsCount: 0,
            grounding: '0/0 passed',
            error: msg,
          })
          .catch(() => undefined);
        await this.repo
          .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed'))
          .catch(() => undefined);
        this.container.runBus.complete(runId);
      }
    };

    let diff: UnifiedDiff;
    try {
      diff = await runLog.step('Loading PR diff', () => loadDiff(this.container, this.repo, workspaceId, pull, repo), {
        kind: 'tool',
      });
    } catch (err) {
      runLog.error(`Failed to load PR diff: ${(err as Error).message}`);
      await failAll(`Failed to load PR diff: ${(err as Error).message}`);
      return;
    }
    runLog.info(`Diff ready — ${diff.files.length} changed file(s); starting ${jobs.length} agent run(s)`);

    // Intent Layer (SPEC-06): derived once per executeRuns, before the first
    // agent, and shared by every agent (AC-49, AC-50). forReview never throws;
    // the catch only guards against the unexpected (AC-53).
    const intentResult: IntentForReview = await runLog
      .step('Deriving PR intent', () => this.container.intent.forReview(workspaceId, pull.id, logger ?? NOOP_LOGGER), {
        kind: 'tool',
      })
      .catch((err: unknown) => ({ status: 'unavailable' as const, reason: (err as Error)?.message ?? String(err) }));
    for (const l of intentLogLines(intentResult)) runLog.event(l.kind, l.msg);
    const intent = intentResult.status === 'unavailable' ? undefined : toReviewIntent(intentResult.record);

    for (const { agent, runId } of jobs) {
      const agentStart = Date.now();
      logger?.info(
        { runId, agent: agent.name, provider: agent.provider, model: agent.model, prId: pull.id },
        `review: agent "${agent.name}" started (${agent.provider}/${agent.model})`,
      );
      try {
        const outcome = await this.runOneAgent(workspaceId, pull, repo, diff, agent, runId, runLog, intent);
        logger?.info(
          {
            runId,
            agent: agent.name,
            findings: outcome.findings.length,
            grounding: outcome.grounding,
            durationMs: Date.now() - agentStart,
          },
          `review: agent "${agent.name}" done — ${outcome.findings.length} finding(s)`,
        );
      } catch (err) {
        // runOneAgent already persisted the failure/cancel (status + error +
        // trace) and completed the bus; here we only log at the run level.
        const cancelled = err instanceof RunCancelledError;
        logger?.[cancelled ? 'info' : 'error'](
          { runId, agent: agent.name, err: (err as Error).message, durationMs: Date.now() - agentStart },
          `review: agent "${agent.name}" ${cancelled ? 'cancelled' : 'failed'}`,
        );
      }
    }
  }

  /** Execute a single agent's review against a PR, streaming progress. */
  private async runOneAgent(
    workspaceId: string,
    pull: PullRow,
    repo: typeof schema.repos.$inferSelect,
    diff: UnifiedDiff,
    agent: AgentRow,
    runId: string,
    parentLog: RunLogger,
    intent?: ReviewIntent,
  ): Promise<RunOutcome> {
    const start = Date.now();
    // Narrow the fanned-out pre-work logger to THIS run; the shared diff/intent
    // events are already in this run's buffer, so the persisted trace below
    // (built from the buffer) includes them too.
    const runLog = parentLog.forRun(runId, { agent: agent.name });

    runLog.info(`Starting review with agent "${agent.name}" (${agent.provider}/${agent.model})`);

    // Project context resolved for this run; kept outside the try so a later
    // failure still records what was read / missing (spec AC-43, plan D14).
    let projectCtx: RunSpecs | undefined;

    // One signal per run for the model step: aborted by Cancel (RunCancelledError)
    // or by the agent deadline (AgentDeadlineError). SPEC-05 AC-19, AC-28.
    const ctl = new AbortController();
    const offCancel = this.container.runBus.onCancel(runId, () => ctl.abort(new RunCancelledError()));
    let deadline: ReturnType<typeof setTimeout> | undefined;

    try {
      // Resolve the agent's LLM provider. (container.llm throws if the provider
      // key is missing — caught below and persisted as a failed run.)
      const llm = await runLog.step(
        `Resolving ${agent.provider} provider`,
        () => this.container.llm(agent.provider as Provider),
        { kind: 'tool' },
      );

      // Per-agent repo-intel toggle (Agent editor). When an agent opts out we
      // skip all enrichment entirely so its prompt is identical to the
      // repo-intel-off baseline — independent of the global REPO_INTEL_ENABLED
      // flag, which still gates the facade internally.
      const repoIntelOn = agent.repoIntel !== false;
      if (!repoIntelOn) runLog.info('Repo intel disabled for this agent — skipping context enrichment');

      // T1.3 — callers-in-prompt. Best-effort: when repo-intel is off the facade
      // returns []; we omit the section and behavior is identical to the
      // pre-T1.3 prompt (acceptance #10).
      // Each step is time-boxed (ENRICHMENT_TIMEOUT_MS): past the budget it is
      // dropped and the run continues without that context.
      const budget = <T,>(label: string, work: Promise<T>, fallback: T) =>
        withTimeout(work, ENRICHMENT_TIMEOUT_MS, fallback, () =>
          runLog.info(`${label}: skipped — exceeded ${ENRICHMENT_TIMEOUT_MS / 1000}s budget`),
        );
      const callersDigest = repoIntelOn
        ? await budget('callers digest', this.buildCallersDigest(pull.repoId, diff, runLog), undefined)
        : undefined;

      // T3 — repo skeleton + "changed files are top-5%" framing. Both best-
      // effort: when repo-intel is off / unindexed the facade degrades and the
      // prompt is identical to the pre-T3 shape.
      const repoMap = repoIntelOn
        ? await budget('repo map', this.buildRepoMapDigest(pull.repoId, runLog), undefined)
        : undefined;
      const rankNote = repoIntelOn
        ? await budget('file rank', this.buildRankNote(pull.repoId, diff, runLog), '')
        : '';
      // Enrichment can take a while; honour a Cancel clicked meanwhile before
      // spending tokens on the model call.
      if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();

      const task = taskLine(pull) + rankNote;

      // Skills: linked AND globally enabled, in link order. Text only; they are
      // rendered into the system message by assemblePrompt.
      const linked = await this.container.agentsRepo.linkedSkills(agent.id);
      const effective = linked.filter((l) => l.skill.enabled).map((l) => l.skill);
      const skills = effective.map(renderSkill);
      runLog.info(
        `Skills: ${linked.length} linked, ${effective.length} enabled` +
          (effective.length > 0 ? ` (${effective.map((sk) => sk.name).join(', ')})` : ''),
      );

      // Project context: attached repo docs (own, then inherited from enabled
      // skills), read from the clone. Not time-boxed by the enrichment budget.
      projectCtx = await this.container.context.buildRunSpecs(agent.id, { id: repo.id, clonePath: repo.clonePath });
      for (const note of projectCtx.notes) runLog.info(note);
      runLog.info(
        projectCtx.read.length + projectCtx.missing.length === 0
          ? 'Project context: none attached'
          : `Project context: ${projectCtx.read.length} read, ${projectCtx.missing.length} missing (${projectCtx.tokens} tokens)`,
      );
      if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();

      // ---- Engine: assemble → single-pass → grounding -----------------------
      // The pure review pipeline lives in @devdigest/reviewer-core (shared with
      // the CI runner). The service owns only I/O: repo-intel context resolution
      // above, and persistence + observability below.
      const limits = this.modelLimits(agent.provider);
      runLog.info(limits.line);
      deadline = setTimeout(
        () => ctl.abort(new AgentDeadlineError(this.agentDeadlineMs)),
        this.agentDeadlineMs,
      );
      // raceAbort: stop waiting at the deadline / cancel even if the provider
      // ignores the signal (AC-23); its late result is dropped (AC-24).
      const outcome = await raceAbort(reviewPullRequest({
        systemPrompt: agent.systemPrompt,
        model: agent.model,
        diff,
        llm,
        // Per-agent review strategy (configured in the Agent editor); falls back
        // to the studio default. single-pass = whole diff in one call.
        strategy: agent.strategy ?? REVIEW_STRATEGY,
        ...(skills.length > 0 ? { skills } : {}),
        // Project context: omitted when nothing is sent, so the prompt is unchanged.
        ...(projectCtx.specs.length > 0 ? { specs: projectCtx.specs } : {}),
        // T1.3 — pass the callers digest only when we built one. assemblePrompt
        // omits the section when this is empty/undefined.
        ...(callersDigest ? { callers: callersDigest } : {}),
        // T3 — repo skeleton, same omit-when-empty contract.
        ...(repoMap ? { repoMap } : {}),
        // PR author's description/body — untrusted; assemblePrompt wraps +
        // truncates it. Omitted when the PR has no body.
        ...(pull.body ? { prDescription: pull.body } : {}),
        // Derived PR intent (SPEC-06): adds the intent section and the scope
        // filter. Omitted when unavailable, so the prompt is unchanged.
        ...(intent ? { intent } : {}),
        task,
        sessionId: `${repo.owner}/${repo.name}#${pull.number}:${agent.name}`,
        maxTokens: REVIEW_MAX_TOKENS,
        timeoutMs: limits.timeoutMs,
        signal: ctl.signal,
        // Events of a call we already gave up on are dropped (AC-24).
        onEvent: (e) => {
          if (!ctl.signal.aborted) runLog.event(e.kind, e.msg, e.data);
        },
        checkCancelled: () => {
          if (this.container.runBus.isCancelled(runId)) throw new RunCancelledError();
        },
      }), ctl.signal);
      clearTimeout(deadline);
      // Aborted while the result was arriving: do not persist it (AC-24, AC-30).
      if (ctl.signal.aborted) throw ctl.signal.reason;
      const { tokensIn, tokensOut, costUsd, grounding } = outcome;

      const keptFindings = outcome.review.findings;

      // ---- Persist review + findings ----------------------------------------
      const review = await this.repo.insertReview({
        workspaceId,
        prId: pull.id,
        agentId: agent.id,
        runId,
        kind: 'review',
        verdict: outcome.review.verdict,
        summary: outcome.review.summary,
        score: outcome.review.score,
        model: agent.model,
      });
      // D13: without an intent a model-set `scope` is not stored (no badge).
      const findingRows = await this.repo.insertFindings(
        review.id,
        intent ? keptFindings : keptFindings.map((f) => ({ ...f, scope: null })),
      );
      runLog.result(`Persisted review ${review.id} with ${findingRows.length} finding(s)`);

      // Mark the commit this review ran against so the PR list can tell
      // reviewed / needs-review (head moved) / stale apart.
      await this.repo.markReviewed(pull.id, pull.headSha);

      const durationMs = Date.now() - start;

      // Deterministic blocker count (severity ≥ the agent's gate) — the signal
      // the timeline colors on, NOT the model's self-reported verdict.
      const blockers = countBlockers(keptFindings, agent.ciFailOn);

      // ---- Observability: agent_runs + ONE run_traces document --------------
      await this.repo.completeAgentRun(runId, {
        status: 'done',
        durationMs,
        tokensIn,
        tokensOut,
        costUsd,
        findingsCount: findingRows.length,
        grounding,
        score: outcome.review.score,
        blockers,
        error: null,
      });

      const trace: RunTrace = {
        config: {
          agent: agent.name,
          version: String(agent.version),
          provider: agent.provider,
          model: agent.model,
          pr: pull.number,
          source: 'local',
        },
        stats: {
          duration_ms: durationMs,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          cost_usd: costUsd,
          findings: findingRows.length,
          grounding,
        },
        prompt_assembly: {
          ...outcome.assembly,
          skills_tokens: outcome.assembly.skills
            ? this.container.tokenizer.count(outcome.assembly.skills)
            : null,
          specs_tokens: outcome.assembly.specs
            ? this.container.tokenizer.count(outcome.assembly.specs)
            : null,
        },
        tool_calls: outcome.chunks.map((c) => ({
          tool: 'review_file',
          args: c.label,
          meta: outcome.mode,
          ms: Math.round(durationMs / Math.max(outcome.chunks.length, 1)),
        })),
        raw_output: outcome.raw,
        memory_pulled: [],
        specs_read: projectCtx.read,
        specs_missing: projectCtx.missing,
        // Persisted log = the run's FULL event buffer (incl. shared pre-work:
        // diff load + intent), not just events recorded inside this method.
        log: runLog.logFor(runId),
      };
      runLog.info('Run complete; trace persisted');
      await this.repo.saveRunTrace(runId, trace);
      this.container.runBus.complete(runId);

      return { review, findings: findingRows, grounding, raw: outcome.review };
    } catch (err) {
      // Failure/cancel: persist status + the error text + the log-so-far so the
      // run (and WHY it failed) is visible on the UI after a reload.
      // The run signal's reason wins: the provider may reject with its own abort error.
      const cause: unknown = ctl.signal.aborted ? ctl.signal.reason : err;
      const cancelled = cause instanceof RunCancelledError;
      const status = cancelled ? 'cancelled' : 'failed';
      const msg = cancelled ? 'Cancelled by user' : (cause as Error).message;
      runLog.error(cancelled ? 'Run cancelled by user' : `Run failed: ${msg}`);
      await this.repo
        .completeAgentRun(runId, {
          status,
          durationMs: Date.now() - start,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: null,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: msg,
        })
        .catch(() => undefined);
      await this.repo
        .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed', Date.now() - start, projectCtx))
        .catch(() => undefined);
      this.container.runBus.complete(runId);
      throw cause;
    } finally {
      clearTimeout(deadline);
      offCancel();
    }
  }

  /**
   * Build a compact "Callers of changed symbols" digest for the prompt.
   *
   * Returns `undefined` when nothing should be added (flag off, no callers
   * found, or repo-intel errors) — `reviewPullRequest` omits the section in
   * that case (acceptance #10: flag off → identical prompt).
   *
   * Compact format: one bullet per caller, grouped by file. Trimmed (limit 10
   * rows per `getCallerSignatures` call) so the section stays under ~600
   * tokens even on heavy PRs.
   */
  private async buildCallersDigest(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return undefined;
    let rows;
    try {
      rows = await this.container.repoIntel.getCallerSignatures(repoId, changedFiles, 10);
    } catch (err) {
      // Never let an enrichment break the run — surface only as a Live Log info.
      runLog.info(`callers digest: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
    if (rows.length === 0) return undefined;

    const byFile = new Map<string, string[]>();
    for (const r of rows) {
      const lines = byFile.get(r.file) ?? [];
      lines.push(`- \`${r.symbol}\` — ${r.signature}`);
      byFile.set(r.file, lines);
    }
    const out: string[] = [];
    for (const [file, lines] of byFile) {
      out.push(`### ${file}`);
      out.push(...lines);
    }
    runLog.info(`callers digest: ${rows.length} caller signature(s) attached`);
    return out.join('\n');
  }

  /**
   * T3 — fetch the cached repo skeleton for the prompt's `## Repo skeleton`
   * slot. Returns `undefined` when repo-intel is off / the repo isn't indexed
   * (the facade degrades), so the prompt stays identical to the pre-T3 shape.
   */
  private async buildRepoMapDigest(
    repoId: string,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    try {
      const map = await this.container.repoIntel.getRepoMap(repoId);
      if (map.degraded || map.text.trim().length === 0) return undefined;
      runLog.info(`repo map: ${map.tokens} token(s) attached (cached=${map.cached})`);
      return map.text;
    } catch (err) {
      runLog.info(`repo map: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * T3 — a one-line "N of M changed files are in the top 5% most-depended-on"
   * note appended to the task framing, so the model prioritises hot core files.
   * Empty string when repo-intel is off / no changed file is hot.
   */
  private async buildRankNote(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return '';
    try {
      const ranks = await this.container.repoIntel.getFileRank(repoId, changedFiles);
      if (ranks.length === 0) return '';
      const hot = ranks.filter((r) => r.percentile >= 95);
      if (hot.length === 0) return '';
      runLog.info(`file rank: ${hot.length}/${changedFiles.length} changed file(s) in top 5%`);
      return `\n\n${hot.length} of ${changedFiles.length} changed file(s) are in the top 5% most-depended-on (high blast risk) — prioritise their correctness.`;
    } catch {
      return '';
    }
  }

  /**
   * A minimal RunTrace whose `log` is the run's full SSE buffer — persisted on
   * failure/cancel (and pre-work failures) so the events (and WHY it failed)
   * survive a reload, not just the in-memory stream.
   */
  private traceFromBuffer(
    runId: string,
    pull: PullRow,
    agent: AgentRow,
    grounding: string,
    durationMs = 0,
    ctx?: RunSpecs,
  ): RunTrace {
    return {
      config: {
        agent: agent.name,
        version: String(agent.version),
        provider: agent.provider,
        model: agent.model,
        pr: pull.number,
        source: 'local',
      },
      stats: { duration_ms: durationMs, tokens_in: 0, tokens_out: 0, cost_usd: null, findings: 0, grounding },
      prompt_assembly: {
        system: agent.systemPrompt,
        skills: null,
        memory: null,
        specs: null,
        specs_tokens: null,
        intent: null,
        user: '',
      },
      tool_calls: [],
      raw_output: '',
      memory_pulled: [],
      specs_read: ctx?.read ?? [],
      ...(ctx ? { specs_missing: ctx.missing } : {}),
      log: this.container.runBus.buffer(runId).map((e) => ({ t: e.t, kind: e.kind, msg: e.msg })),
    };
  }
}
