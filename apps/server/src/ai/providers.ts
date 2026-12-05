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
}

export type AiProviders = Partial<Record<AiProviderId, AiProvider>>;

type Fetch = typeof fetch;

async function postJson(
  doFetch: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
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
  try {
    return (await res.json()) as unknown;
  } catch {
    throw new AiProviderError('reply is not JSON', true);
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
  return {
    async complete(model, call, signal) {
      const body = {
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
      };
      const json = (await postJson(
        doFetch,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent`,
        { 'x-goog-api-key': apiKey },
        body,
        signal,
      )) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
        usageMetadata?: Record<string, unknown>;
      };
      const usage = json.usageMetadata ?? {};
      const tokens = {
        input: count(usage.promptTokenCount),
        cachedInput: count(usage.cachedContentTokenCount),
        audioInput: modalityTokens(usage.promptTokensDetails, 'AUDIO'),
        // Thinking is billed as output.
        output: count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount),
      };
      const text = (json.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => p.thought !== true && typeof p.text === 'string')
        .map((p) => p.text)
        .join('');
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
  return {
    async complete(model, call, signal) {
      const messages = [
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
      ];
      const body = {
        model: model.id,
        messages,
        max_tokens: call.maxOutputTokens,
        // The schema itself is in the prompt: not every provider of this format takes json_schema.
        ...(call.jsonSchema === undefined ? {} : { response_format: { type: 'json_object' } }),
      };
      const json = (await postJson(
        doFetch,
        `${baseUrl}/chat/completions`,
        { Authorization: `Bearer ${apiKey}` },
        body,
        signal,
      )) as {
        choices?: { message?: { content?: string } }[];
        usage?: {
          prompt_tokens?: unknown;
          completion_tokens?: unknown;
          prompt_tokens_details?: { cached_tokens?: unknown };
          prompt_cache_hit_tokens?: unknown;
        };
      };
      const usage = json.usage ?? {};
      const tokens = {
        input: count(usage.prompt_tokens),
        cachedInput: Math.max(
          count(usage.prompt_tokens_details?.cached_tokens),
          count(usage.prompt_cache_hit_tokens),
        ),
        output: count(usage.completion_tokens),
      };
      const text = json.choices?.[0]?.message?.content ?? '';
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
