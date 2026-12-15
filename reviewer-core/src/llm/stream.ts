/**
 * Pure helpers for an OpenAI-compatible `chat.completion.chunk` stream
 * (OpenRouter streaming, SPEC-05 AC-41…AC-45, AC-48, AC-51).
 */

/** Usage as OpenRouter reports it in the last chunk (`cost` is an OpenRouter extension, USD). */
export interface StreamUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number;
}

export interface StreamAccumulator {
  /** `delta.content` of every chunk, in arrival order. */
  raw: string;
  /** Last non-null `finish_reason`. */
  finishReason: string | null;
  usage: StreamUsage | null;
  sawChunk: boolean;
}

export function newAccumulator(): StreamAccumulator {
  return { raw: '', finishReason: null, usage: null, sawChunk: false };
}

/**
 * True when the delta carries model output: non-empty `content`, non-empty
 * `reasoning`, or a non-empty `reasoning_details` array. Role-only, empty and
 * usage-only chunks are not content (they do not reset the idle timer).
 */
export function isContentDelta(delta: unknown): boolean {
  if (!delta || typeof delta !== 'object') return false;
  const d = delta as { content?: unknown; reasoning?: unknown; reasoning_details?: unknown };
  if (typeof d.content === 'string' && d.content.length > 0) return true;
  if (typeof d.reasoning === 'string' && d.reasoning.length > 0) return true;
  if (Array.isArray(d.reasoning_details) && d.reasoning_details.length > 0) return true;
  return false;
}

interface ChunkShape {
  choices?: Array<{
    delta?: { content?: unknown };
    finish_reason?: string | null;
    error?: { message?: string };
  }>;
  usage?: StreamUsage | null;
  error?: { message?: string };
}

/**
 * Fold one chunk into the accumulator. Throws `OpenRouter stream error: …` on an
 * in-stream error object or `finish_reason: 'error'`. Returns whether the chunk
 * carried content.
 */
export function applyChunk(acc: StreamAccumulator, chunk: unknown): { content: boolean } {
  acc.sawChunk = true;
  const c = (chunk ?? {}) as ChunkShape;
  const choice = c.choices?.[0];
  if (c.error || choice?.finish_reason === 'error') {
    const msg = c.error?.message ?? choice?.error?.message ?? 'unknown error';
    throw new Error(`OpenRouter stream error: ${msg}`);
  }
  const content = choice?.delta?.content;
  if (typeof content === 'string') acc.raw += content;
  if (choice?.finish_reason != null) acc.finishReason = choice.finish_reason;
  if (c.usage) acc.usage = c.usage;
  return { content: isContentDelta(choice?.delta) };
}

/**
 * The SDK raises an in-stream `data: {"error": …}` as an `APIError` with no HTTP
 * `status`; map it to `OpenRouter stream error: <message>`. Anything else → null.
 */
export function streamErrorMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { status?: unknown; error?: unknown };
  // Connection / abort errors also have no status, but carry no `error` object.
  if (!('status' in e) || e.status !== undefined) return null;
  if (!e.error || typeof e.error !== 'object') return null;
  const inner = e.error as { message?: unknown };
  const msg = typeof inner.message === 'string' ? inner.message : 'unknown error';
  return `OpenRouter stream error: ${msg}`;
}
