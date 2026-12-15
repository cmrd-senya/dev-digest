import Anthropic from '@anthropic-ai/sdk';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
  ChatMessage,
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

const DEFAULT_MAX_TOKENS = 4096;

/** Anthropic has no embeddings API; embeddings come from the OpenAI Embedder. */
function splitSystem(messages: ChatMessage[]): {
  system: string;
  rest: Anthropic.MessageParam[];
} {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const rest = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  return { system, rest };
}

/**
 * Anthropic LLMProvider.
 * - listModels: dynamic via GET /models.
 * - completeStructured: FORCED tool-use (single tool, input_schema = our JSON
 *   schema, tool_choice forces it), parse tool_use.input, Zod validate + reprompt.
 * - embed: NOT supported (throws) — use the OpenAI Embedder for vectors.
 */
export interface AnthropicProviderOptions {
  /** `fetch` handed to the SDK (tests inject a fake network). */
  fetch?: typeof fetch;
  /** Attempt deadline when the request has no `timeoutMs` (default 60 000 ms). */
  defaultTimeoutMs?: number;
  /** Deadline of `listModels` (default `LIST_MODELS_TIMEOUT_MS`). */
  listModelsTimeoutMs?: number;
  /** Transport retries of `callWithDeadline` (default 2). */
  transportRetries?: number;
}

export class AnthropicProvider implements LLMProvider {
  /** Attempt deadline when the request has no `timeoutMs` (SPEC-05 AC-3). */
  static readonly DEFAULT_TIMEOUT_MS = 60_000;

  readonly id = 'anthropic' as const;
  private client: Anthropic;
  private defaultTimeoutMs: number;
  private listModelsTimeoutMs: number;
  private retries: number;

  constructor(apiKey: string, opts: AnthropicProviderOptions = {}) {
    // maxRetries 0: callWithDeadline is the only retry layer (SPEC-05 AC-8).
    this.client = new Anthropic({
      apiKey,
      maxRetries: 0,
      ...(opts.fetch ? { fetch: opts.fetch as never } : {}),
    });
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? AnthropicProvider.DEFAULT_TIMEOUT_MS;
    this.listModelsTimeoutMs = opts.listModelsTimeoutMs ?? LIST_MODELS_TIMEOUT_MS;
    this.retries = opts.transportRetries ?? DEFAULT_TRANSPORT_RETRIES;
  }

  async listModels(): Promise<ModelInfo[]> {
    const ms = this.listModelsTimeoutMs;
    // SDK 0.33 exposes models.list()
    const res = await callWithDeadline(
      (signal) => this.client.models.list({}, sdkRequestOptions(signal, ms)),
      { timeoutMs: ms, retries: this.retries },
    );
    return res.data.map((m) => ({
      id: m.id,
      provider: 'anthropic' as const,
      label: m.display_name,
    }));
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
    const { system, rest } = splitSystem(req.messages);
    const res = await this.client.messages.create(
      {
        model: req.model,
        system: system || undefined,
        messages: rest,
        max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
        temperature: req.temperature ?? 0.2,
      },
      sdkRequestOptions(signal, ms),
    );
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    const tokensIn = res.usage.input_tokens;
    const tokensOut = res.usage.output_tokens;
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
    const toolName = req.schemaName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const maxRetries = req.maxRetries ?? 2;
    const ms = req.timeoutMs ?? this.defaultTimeoutMs;
    const { system, rest } = splitSystem(req.messages);
    const messages: Anthropic.MessageParam[] = [...rest];
    let tokensIn = 0;
    let tokensOut = 0;
    let lastRaw = '';
    let lastStop: string | null | undefined;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const res = await callWithDeadline(
        (signal) =>
          this.client.messages.create(
            {
              model: req.model,
              system: system || undefined,
              messages: [...messages],
              max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
              temperature: req.temperature ?? 0,
              tools: [
                {
                  name: toolName,
                  description: `Return the result as ${req.schemaName}.`,
                  input_schema: jsonSchema.schema as Anthropic.Tool.InputSchema,
                },
              ],
              tool_choice: { type: 'tool', name: toolName },
            },
            sdkRequestOptions(signal, ms),
          ),
        { timeoutMs: ms, signal: req.signal, retries: this.retries },
      );
      tokensIn += res.usage.input_tokens;
      tokensOut += res.usage.output_tokens;
      lastStop = res.stop_reason;

      const toolUse = res.content.find(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );
      lastRaw = toolUse ? JSON.stringify(toolUse.input) : '';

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
      messages.push({ role: 'assistant', content: res.content });
      messages.push({
        role: 'user',
        content: parsed.repromptMessage,
      });
    }

    throw new ExternalServiceError(
      `Anthropic structured output failed schema validation${truncationSuffix(lastStop === 'max_tokens', req.maxTokens ?? DEFAULT_MAX_TOKENS)}`,
      { raw: lastRaw },
    );
  }

  async embed(): Promise<number[][]> {
    throw new ExternalServiceError(
      'Anthropic does not provide embeddings; use the OpenAI Embedder.',
    );
  }
}
