// One call to one model, over each provider's HTTP API (docs/ai.md). Gemini has its own API; Qwen
// (Model Studio, Singapore) and DeepSeek speak the OpenAI chat format. Nothing here knows budgets or
// fallbacks: the gateway decides which model to call and what a failure means.
import type { AiModel, AiProviderId, AiTokens } from './models.js';

export type AiPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly mimeType: string; readonly base64: string }
  /** Recorded speech; only a model that hears (`AiModel.audio`) is sent one. */
  | { readonly kind: 'audio'; readonly mimeType: string; readonly base64: string };

export interface AiMessage {
  readonly role: 'user' | 'model';
  readonly parts: readonly AiPart[];
}

export interface AiCall {
  /** Rules first and unchanged between calls, so the provider's prompt cache can reuse them. */
  readonly system: string;
  readonly messages: readonly AiMessage[];
  /** A JSON schema the reply must follow; absent, the reply is text. */
  readonly jsonSchema?: Record<string, unknown>;
  readonly maxOutputTokens: number;
}

export interface AiReply {
  readonly text: string;
  readonly tokens: AiTokens;
}

/** Why a call failed. `retryable` failures count against the model's circuit breaker. */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface AiProvider {
  complete(model: AiModel, call: AiCall, signal: AbortSignal): Promise<AiReply>;
  /**
   * The same call, its text handed over as it is written (`onText` gets the whole text so far).
   * Only for a text reply: a JSON reply is used whole.
   */
  stream?(
    model: AiModel,
    call: AiCall,
    signal: AbortSignal,
    onText: (soFar: string) => void,
  ): Promise<AiReply>;
}

export type AiProviders = Partial<Record<AiProviderId, AiProvider>>;

type Fetch = typeof fetch;

async function post(
  doFetch: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw new AiProviderError(`network: ${(error as Error).message}`, true);
  }
  if (!res.ok) {
    // 429 and 5xx pass; anything else is this request's fault, which another model may not share.
    const retryable = res.status === 429 || res.status >= 500;
    throw new AiProviderError(`HTTP ${res.status}`, retryable);
  }
  return res;
}

async function postJson(
  doFetch: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await post(doFetch, url, headers, body, signal);
  try {
    return (await res.json()) as unknown;
  } catch {
    throw new AiProviderError('reply is not JSON', true);
  }
}

/** Each `data:` payload of a server-sent event stream, parsed as JSON; `[DONE]` ends it. */
async function* sseData(res: Response): AsyncGenerator<unknown> {
  if (res.body === null) throw new AiProviderError('no reply body', true);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        throw new AiProviderError(`network: ${(error as Error).message}`, true);
      }
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        if (data === '') continue;
        try {
          yield JSON.parse(data) as unknown;
        } catch {
          throw new AiProviderError('stream event is not JSON', true);
        }
      }
      if (chunk.done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Gemini's per-modality token counts: `[{ modality: 'AUDIO', tokenCount: 1500 }]`. */
function modalityTokens(details: unknown, modality: string): number {
  if (!Array.isArray(details)) return 0;
  let total = 0;
  for (const entry of details as unknown[]) {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { modality?: unknown }).modality === modality
    ) {
      total += count((entry as { tokenCount?: unknown }).tokenCount);
    }
  }
  return total;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Google's Gemini API (generativelanguage.googleapis.com). */
export function geminiProvider(apiKey: string, doFetch: Fetch = fetch): AiProvider {
  type Chunk = {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    usageMetadata?: Record<string, unknown>;
  };
  const body = (call: AiCall) => ({
    systemInstruction: { parts: [{ text: call.system }] },
    contents: call.messages.map((m) => ({
      role: m.role,
      parts: m.parts.map((p) =>
        p.kind === 'text'
          ? { text: p.text }
          : { inlineData: { mimeType: p.mimeType, data: p.base64 } },
      ),
    })),
    generationConfig: {
      maxOutputTokens: call.maxOutputTokens,
      ...(call.jsonSchema === undefined
        ? {}
        : { responseMimeType: 'application/json', responseJsonSchema: call.jsonSchema }),
    },
  });
  const url = (model: AiModel, method: string) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:${method}`;
  const tokensOf = (usage: Record<string, unknown>): AiTokens => ({
    input: count(usage.promptTokenCount),
    cachedInput: count(usage.cachedContentTokenCount),
    audioInput: modalityTokens(usage.promptTokensDetails, 'AUDIO'),
    // Thinking is billed as output.
    output: count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount),
  });
  const textOf = (chunk: Chunk): string =>
    (chunk.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  return {
    async complete(model, call, signal) {
      const json = (await postJson(
        doFetch,
        url(model, 'generateContent'),
        { 'x-goog-api-key': apiKey },
        body(call),
        signal,
      )) as Chunk;
      const tokens = tokensOf(json.usageMetadata ?? {});
      const text = textOf(json);
      if (text === '') throw new AiReplyError('empty reply', tokens);
      return { text, tokens };
    },
    async stream(model, call, signal, onText) {
      const res = await post(
        doFetch,
        url(model, 'streamGenerateContent?alt=sse'),
        { 'x-goog-api-key': apiKey },
        body(call),
        signal,
      );
      let text = '';
      let usage: Record<string, unknown> = {};
      for await (const data of sseData(res)) {
        const chunk = data as Chunk;
        // Each event carries the usage so far; the last one holds the whole call's.
        if (chunk.usageMetadata !== undefined) usage = chunk.usageMetadata;
        const piece = textOf(chunk);
        if (piece === '') continue;
        text += piece;
        onText(text);
      }
      const tokens = tokensOf(usage);
      if (text === '') throw new AiReplyError('empty reply', tokens);
      return { text, tokens };
    },
  };
}

/** An OpenAI-format chat API: Qwen on Model Studio and DeepSeek. */
export function openAiFormatProvider(
  baseUrl: string,
  apiKey: string,
  doFetch: Fetch = fetch,
): AiProvider {
  type Usage = {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown };
    prompt_cache_hit_tokens?: unknown;
  };
  const body = (model: AiModel, call: AiCall) => ({
    model: model.id,
    messages: [
      {
        role: 'system',
        content:
          call.jsonSchema === undefined
            ? call.system
            : `${call.system}\n\n${schemaInstruction(call.jsonSchema)}`,
      },
      ...call.messages.map((m) => ({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.parts.map((p) => {
          if (p.kind === 'text') return { type: 'text', text: p.text };
          // The gateway never sends speech to a model that does not hear.
          if (p.kind === 'audio') throw new AiProviderError('audio is not supported', false);
          return {
            type: 'image_url',
            image_url: { url: `data:${p.mimeType};base64,${p.base64}` },
          };
        }),
      })),
    ],
    max_tokens: call.maxOutputTokens,
    // The schema itself is in the prompt: not every provider of this format takes json_schema.
    ...(call.jsonSchema === undefined ? {} : { response_format: { type: 'json_object' } }),
  });
  const tokensOf = (usage: Usage): AiTokens => ({
    input: count(usage.prompt_tokens),
    cachedInput: Math.max(
      count(usage.prompt_tokens_details?.cached_tokens),
      count(usage.prompt_cache_hit_tokens),
    ),
    output: count(usage.completion_tokens),
  });
  const headers = { Authorization: `Bearer ${apiKey}` };
  return {
    async complete(model, call, signal) {
      const json = (await postJson(
        doFetch,
        `${baseUrl}/chat/completions`,
        headers,
        body(model, call),
        signal,
      )) as { choices?: { message?: { content?: string } }[]; usage?: Usage };
      const tokens = tokensOf(json.usage ?? {});
      const text = json.choices?.[0]?.message?.content ?? '';
      if (text === '') throw new AiReplyError('empty reply', tokens);
      return { text, tokens };
    },
    async stream(model, call, signal, onText) {
      const res = await post(
        doFetch,
        `${baseUrl}/chat/completions`,
        headers,
        { ...body(model, call), stream: true, stream_options: { include_usage: true } },
        signal,
      );
      let text = '';
      let usage: Usage = {};
      for await (const data of sseData(res)) {
        const chunk = data as { choices?: { delta?: { content?: string } }[]; usage?: Usage };
        if (chunk.usage !== undefined && chunk.usage !== null) usage = chunk.usage;
        const piece = chunk.choices?.[0]?.delta?.content ?? '';
        if (piece === '') continue;
        text += piece;
        onText(text);
      }
      const tokens = tokensOf(usage);
      if (text === '') throw new AiReplyError('empty reply', tokens);
      return { text, tokens };
    },
  };
}

/** A reply that came back but cannot be used. It was still billed, so it carries its tokens. */
export class AiReplyError extends AiProviderError {
  constructor(
    message: string,
    readonly tokens: AiTokens,
  ) {
    super(message, false);
    this.name = 'AiReplyError';
  }
}

/** The JSON schema written into the prompt, for providers that only promise "some JSON". */
export function schemaInstruction(schema: Record<string, unknown>): string {
  return `Reply with only one JSON value that follows this JSON schema:\n${JSON.stringify(schema)}`;
}
