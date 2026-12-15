import OpenAI from 'openai';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import type { ChatCompletionCreateParamsStreaming } from 'openai/resources/chat/completions';
import { toJsonSchema, parseWithRepair } from './structured.js';
import {
  callWithDeadline,
  DEFAULT_TRANSPORT_RETRIES,
  isTransportRetryable,
  LIST_MODELS_TIMEOUT_MS,
  sdkRequestOptions,
  truncationSuffix,
} from './deadline.js';
import { IdleWatch } from './idle-watch.js';
import { applyChunk, newAccumulator, streamErrorMessage, type StreamAccumulator } from './stream.js';

/**
 * The single OpenAI-compatible structured provider, owned by the engine because
 * BOTH consumers need it: the CI runner (the GitHub Action runs reviewer-core
 * directly) and the studio server's openrouter path. Centralizing it here means
 * session grouping, streaming with idle / first-token / attempt limits (SPEC-05),
 * and the parse-with-repair loop live in ONE place instead of being duplicated.
 *
 * OpenRouter is OpenAI-compatible, so we drive it with the OpenAI SDK pointed at
 * its baseURL. Only completeStructured is needed by reviewPullRequest; the rest
 * are stubs. Cost attribution is INJECTED (`estimateCost`) so the engine stays
 * free of a pricing table — the server passes its own, the runner passes none.
 */

const NOT_SUPPORTED = 'OpenRouterProvider only implements completeStructured';

/** Max silence between two content chunks of a stream (SPEC-05 AC-46). */
export const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
/** Max wait for the first content chunk, from the start of the attempt (AC-47). */
export const DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 120_000;

export interface OpenRouterProviderOptions {
  /** OpenAI-compatible base URL (default: OpenRouter). */
  baseURL?: string;
  /** Provider id for traces/gating (default 'openrouter'). */
  id?: 'openai' | 'openrouter';
  /**
   * Default overall bound of ONE attempt (request + whole stream), ms, used when
   * the request has no `timeoutMs`. Default `OpenRouterProvider.DEFAULT_TIMEOUT_MS`.
   */
  timeoutMs?: number;
  /** Transport retries (429 / 5xx / connection, before the first chunk) of `callWithDeadline`. Default 2. */
  maxRetries?: number;
  /** Max silence between content chunks, ms (default 60 000). */
  idleTimeoutMs?: number;
  /** Max wait for the first content chunk, ms (default 120 000). */
  firstTokenTimeoutMs?: number;
  /** Deadline of `listModels`, ms (default `LIST_MODELS_TIMEOUT_MS`). */
  listModelsTimeoutMs?: number;
  /** `fetch` used by the SDK and by `listModels` (tests inject a fake network). */
  fetch?: typeof fetch;
  /** Injected cost estimator; returns USD or null when the model is unknown. */
  estimateCost?: (model: string, tokensIn: number, tokensOut: number) => number | null;
}

export class OpenRouterProvider implements LLMProvider {
  /** Default attempt bound when neither the request nor the constructor sets one (AC-3). */
  static readonly DEFAULT_TIMEOUT_MS = 900_000;

  readonly id: 'openai' | 'openrouter';
  private client: OpenAI;
  private baseURL: string;
  private apiKey: string;
  private estimateCost?: OpenRouterProviderOptions['estimateCost'];
  private timeoutMs: number;
  private transportRetries: number;
  private idleMs: number;
  private firstTokenMs: number;
  private listModelsTimeoutMs: number;
  private fetchImpl: typeof fetch;

  constructor(apiKey: string, opts: OpenRouterProviderOptions = {}) {
    this.id = opts.id ?? 'openrouter';
    this.apiKey = apiKey;
    this.baseURL = opts.baseURL ?? 'https://openrouter.ai/api/v1';
    this.estimateCost = opts.estimateCost;
    this.timeoutMs = opts.timeoutMs ?? OpenRouterProvider.DEFAULT_TIMEOUT_MS;
    this.transportRetries = opts.maxRetries ?? DEFAULT_TRANSPORT_RETRIES;
    this.idleMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.firstTokenMs = opts.firstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS;
    this.listModelsTimeoutMs = opts.listModelsTimeoutMs ?? LIST_MODELS_TIMEOUT_MS;
    this.fetchImpl = opts.fetch ?? fetch;
    this.client = new OpenAI({
      apiKey,
      baseURL: this.baseURL,
      // One retry layer: callWithDeadline (SPEC-05 Q7).
      maxRetries: 0,
      ...(opts.fetch ? { fetch: opts.fetch as never } : {}),
    });
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const jsonSchema = toJsonSchema(req.schema, req.schemaName);
    const maxRetries = req.maxRetries ?? 2;
    const attemptMs = req.timeoutMs ?? this.timeoutMs;
    const messages = [...req.messages];
    let tokensIn = 0;
    let tokensOut = 0;
    let sawUsage = false;
    let costFromApi: number | null = null;
    let lastRaw = '';
    let lastFinish: string | null = null;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const body = {
        model: req.model,
        messages: [...messages],
        temperature: req.temperature ?? 0,
        ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
        response_format: {
          type: 'json_schema' as const,
          json_schema: { name: req.schemaName, schema: jsonSchema.schema, strict: true },
        },
        // OpenRouter session grouping — extra body field. Only sent to OpenRouter.
        ...(this.id === 'openrouter' && req.sessionId ? { session_id: req.sessionId } : {}),
        // OpenRouter usage accounting — the REAL generation cost (USD) in `usage.cost`.
        ...(this.id === 'openrouter' ? { usage: { include: true } } : {}),
        stream: true as const,
        stream_options: { include_usage: true },
      };
      const flags = { gotFirstChunk: false };
      const acc = await callWithDeadline(
        (signal) => {
          flags.gotFirstChunk = false;
          return this.streamAttempt(body, signal, attemptMs, flags);
        },
        {
          timeoutMs: attemptMs,
          signal: req.signal,
          retries: this.transportRetries,
          // A dropped stream is not retried once tokens have been paid for (AC-53).
          isRetryable: (e) => !flags.gotFirstChunk && isTransportRetryable(e),
        },
      );

      lastRaw = acc.raw;
      lastFinish = acc.finishReason;
      const pt = acc.usage?.prompt_tokens;
      const ct = acc.usage?.completion_tokens;
      if (typeof pt === 'number' || typeof ct === 'number') sawUsage = true;
      tokensIn += pt ?? 0;
      tokensOut += ct ?? 0;
      const apiCost = acc.usage?.cost;
      if (typeof apiCost === 'number') costFromApi = (costFromApi ?? 0) + apiCost;

      const parsed = parseWithRepair(req.schema, lastRaw);
      if (parsed.ok) {
        return {
          data: parsed.data,
          model: req.model,
          tokensIn,
          tokensOut,
          // Never 0 for "no data" (AC-43).
          costUsd:
            costFromApi ??
            (sawUsage ? (this.estimateCost?.(req.model, tokensIn, tokensOut) ?? null) : null),
          raw: lastRaw,
          attempts: attempt,
        };
      }
      messages.push({ role: 'assistant', content: lastRaw });
      messages.push({ role: 'user', content: parsed.repromptMessage });
    }
    throw new Error(
      `OpenRouter structured output failed schema validation for ${req.schemaName}${truncationSuffix(lastFinish === 'length', req.maxTokens)}`,
    );
  }

  /**
   * One streamed HTTP attempt. `signal` is the attempt signal from
   * `callWithDeadline` (attempt deadline + caller); the idle / first-token watch
   * adds its own abort. The first limit to fire decides the error (AC-50).
   */
  private async streamAttempt(
    body: Record<string, unknown>,
    signal: AbortSignal,
    attemptMs: number,
    flags: { gotFirstChunk: boolean },
  ): Promise<StreamAccumulator> {
    const idleCtl = new AbortController();
    const watch = new IdleWatch({
      idleMs: this.idleMs,
      firstTokenMs: this.firstTokenMs,
      onTimeout: (e) => idleCtl.abort(e),
    });
    const inner = AbortSignal.any([signal, idleCtl.signal]);
    const acc = newAccumulator();
    // Armed before the request: the first-token limit counts from the attempt start (AC-47).
    watch.start();
    try {
      const stream = await this.client.chat.completions.create(
        body as unknown as ChatCompletionCreateParamsStreaming,
        sdkRequestOptions(inner, attemptMs),
      );
      for await (const chunk of stream) {
        flags.gotFirstChunk = true;
        if (applyChunk(acc, chunk).content) watch.content();
      }
    } catch (e) {
      if (inner.aborted) throw inner.reason;
      const m = streamErrorMessage(e);
      if (m) throw new Error(m);
      throw e;
    } finally {
      watch.stop();
    }
    // The SDK ends the iteration quietly when the body is aborted; report the real cause.
    if (inner.aborted) throw inner.reason;
    if (acc.finishReason == null) throw new Error('OpenRouter stream ended without a finish reason');
    return acc;
  }

  /**
   * List models with pricing from the OpenRouter `/models` endpoint (the OpenAI
   * SDK's models.list strips the `pricing` field, so we fetch raw). Prices are
   * converted from per-token to USD per 1M tokens; cheapest output first.
   */
  async listModels(): Promise<ModelInfo[]> {
    const json = (await callWithDeadline(
      async (signal) => {
        const res = await this.fetchImpl(`${this.baseURL}/models`, {
          headers: { Authorization: `Bearer ${this.apiKey}` },
          signal,
        });
        if (!res.ok) throw new Error(`OpenRouter /models returned ${res.status}`);
        return (await res.json()) as unknown;
      },
      { timeoutMs: this.listModelsTimeoutMs },
    )) as {
      data?: Array<{
        id: string;
        name?: string;
        context_length?: number;
        pricing?: { prompt?: string; completion?: string };
      }>;
    };
    const models: ModelInfo[] = (json.data ?? []).map((m) => {
      const prompt = Number(m.pricing?.prompt);
      const completion = Number(m.pricing?.completion);
      // OpenRouter uses -1 as a sentinel for variable-priced router pseudo-models
      // (openrouter/auto etc.) — treat negatives as "unknown" so they don't show
      // as $-1000000 and don't sort to the top of the cheapest list.
      const pricing =
        Number.isFinite(prompt) && Number.isFinite(completion) && prompt >= 0 && completion >= 0
          ? { promptPerM: prompt * 1_000_000, completionPerM: completion * 1_000_000 }
          : null;
      return {
        id: m.id,
        provider: 'openrouter' as const,
        label: m.name ?? null,
        pricing,
        contextLength: m.context_length ?? null,
      };
    });
    return models.sort(
      (a, b) => (a.pricing?.completionPerM ?? Infinity) - (b.pricing?.completionPerM ?? Infinity),
    );
  }
  async complete(_req: CompletionRequest): Promise<CompletionResult> {
    throw new Error(NOT_SUPPORTED);
  }
  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error(NOT_SUPPORTED);
  }
}
