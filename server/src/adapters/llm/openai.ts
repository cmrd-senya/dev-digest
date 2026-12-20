import OpenAI from 'openai';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import {
  callWithDeadline,
  DEFAULT_TRANSPORT_RETRIES,
  LIST_MODELS_TIMEOUT_MS,
  sdkRequestOptions,
  truncationSuffix,
} from '@devdigest/reviewer-core';
import { toJsonSchema, parseWithRepair } from '../../platform/structured.js';
import { estimateCost } from './pricing.js';
import { ExternalServiceError } from '../../platform/errors.js';

const EMBED_MODEL = 'text-embedding-3-small';

/**
 * GPT-5 and the o-series reasoning models reject a custom `temperature` (only
 * the default is allowed) and use `max_completion_tokens` instead of
 * `max_tokens`. Detect them so we can omit/remap those params.
 */
function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o1|o3|o4)/.test(model);
}

/** Build the temperature + token-cap params appropriate for the given model. */
function tuningParams(
  model: string,
  temperature: number | undefined,
  maxTokens: number | undefined,
): Record<string, number> {
  if (isReasoningModel(model)) {
    return maxTokens ? { max_completion_tokens: maxTokens } : {};
  }
  const p: Record<string, number> = { temperature: temperature ?? 0 };
  if (maxTokens) p.max_tokens = maxTokens;
  return p;
}

/**
 * OpenAI LLMProvider.
 * - listModels: dynamic via GET /models (not hardcoded).
 * - completeStructured: response_format json_schema + Zod validate + reprompt.
 * - embed: text-embedding-3-small (1536 dims).
 */
export interface OpenAIProviderOptions {
  /** `fetch` handed to the SDK (tests inject a fake network). */
  fetch?: typeof fetch;
  /** Attempt deadline when the request has no `timeoutMs` (default 60 000 ms). */
  defaultTimeoutMs?: number;
  /** Deadline of `listModels` (default `LIST_MODELS_TIMEOUT_MS`). */
  listModelsTimeoutMs?: number;
  /** Transport retries of `callWithDeadline` (default 2). */
  transportRetries?: number;
}

export class OpenAIProvider implements LLMProvider {
  /** Attempt deadline when the request has no `timeoutMs` (SPEC-05 AC-3). */
  static readonly DEFAULT_TIMEOUT_MS = 60_000;

  readonly id = 'openai' as const;
  private client: OpenAI;
  private defaultTimeoutMs: number;
  private listModelsTimeoutMs: number;
  private retries: number;

  constructor(apiKey: string, opts: OpenAIProviderOptions = {}) {
    // maxRetries 0: callWithDeadline is the only retry layer (SPEC-05 AC-8).
    this.client = new OpenAI({
      apiKey,
      maxRetries: 0,
      ...(opts.fetch ? { fetch: opts.fetch as never } : {}),
    });
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? OpenAIProvider.DEFAULT_TIMEOUT_MS;
    this.listModelsTimeoutMs = opts.listModelsTimeoutMs ?? LIST_MODELS_TIMEOUT_MS;
    this.retries = opts.transportRetries ?? DEFAULT_TRANSPORT_RETRIES;
  }

  async listModels(): Promise<ModelInfo[]> {
    const ms = this.listModelsTimeoutMs;
    const res = await callWithDeadline(
      (signal) => this.client.models.list(sdkRequestOptions(signal, ms)),
      { timeoutMs: ms, retries: this.retries },
    );
    return res.data
      .filter((m) => m.id.startsWith('gpt') || m.id.includes('o1') || m.id.includes('o3'))
      .map((m) => ({ id: m.id, provider: 'openai' as const, created: m.created }));
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const ms = req.timeoutMs ?? this.defaultTimeoutMs;
    return callWithDeadline((signal) => this.doComplete(req, signal, ms), {
      timeoutMs: ms,
      signal: req.signal,
      retries: this.retries,
    });
  }

  private async doComplete(
    req: CompletionRequest,
    signal: AbortSignal,
    ms: number,
  ): Promise<CompletionResult> {
    const res = await this.client.chat.completions.create(
      {
        model: req.model,
        messages: req.messages,
        ...tuningParams(req.model, req.temperature ?? 0.2, req.maxTokens),
      },
      sdkRequestOptions(signal, ms),
    );
    const text = res.choices?.[0]?.message?.content ?? '';
    const tokensIn = res.usage?.prompt_tokens ?? 0;
    const tokensOut = res.usage?.completion_tokens ?? 0;
    return {
      text,
      model: req.model,
      tokensIn,
      tokensOut,
      costUsd: estimateCost(req.model, tokensIn, tokensOut),
    };
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const jsonSchema = toJsonSchema(req.schema, req.schemaName);
    const maxRetries = req.maxRetries ?? 2;
    const ms = req.timeoutMs ?? this.defaultTimeoutMs;
    const messages = [...req.messages];
    let tokensIn = 0;
    let tokensOut = 0;
    let lastRaw = '';
    let lastFinish: string | null | undefined;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const res = await callWithDeadline(
        (signal) =>
          this.client.chat.completions.create(
            {
              model: req.model,
              messages: [...messages],
              ...tuningParams(req.model, req.temperature, req.maxTokens),
              response_format: {
                type: 'json_schema',
                json_schema: { name: req.schemaName, schema: jsonSchema.schema, strict: true },
              },
            },
            sdkRequestOptions(signal, ms),
          ),
        { timeoutMs: ms, signal: req.signal, retries: this.retries },
      );
      lastRaw = res.choices?.[0]?.message?.content ?? '';
      lastFinish = res.choices?.[0]?.finish_reason;
      tokensIn += res.usage?.prompt_tokens ?? 0;
      tokensOut += res.usage?.completion_tokens ?? 0;

      const parsed = parseWithRepair(req.schema, lastRaw);
      if (parsed.ok) {
        return {
          data: parsed.data,
          model: req.model,
          tokensIn,
          tokensOut,
          costUsd: estimateCost(req.model, tokensIn, tokensOut),
          raw: lastRaw,
          attempts: attempt,
        };
      }
      // reprompt-on-error
      messages.push({ role: 'assistant', content: lastRaw });
      messages.push({ role: 'user', content: parsed.repromptMessage });
    }

    throw new ExternalServiceError(
      `OpenAI structured output failed schema validation${truncationSuffix(lastFinish === 'length', req.maxTokens)}`,
      { raw: lastRaw },
    );
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ms = this.defaultTimeoutMs;
    const res = await callWithDeadline(
      (signal) =>
        this.client.embeddings.create({ model: EMBED_MODEL, input: texts }, sdkRequestOptions(signal, ms)),
      { timeoutMs: ms, retries: this.retries },
    );
    return res.data.map((d) => d.embedding);
  }
}
