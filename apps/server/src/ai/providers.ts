// One call to one model, over each provider's HTTP API (docs/ai.md). Gemini has its own API; Qwen
// (Model Studio, Singapore), DeepSeek and GLM (Z.ai) speak the OpenAI chat format. Nothing here knows budgets or
// fallbacks: the gateway decides which model to call and what a failure means.
import type { AiModel, AiProviderId, AiTokens } from './models.js';

export type AiPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly mimeType: string; readonly base64: string }
  /** Recorded speech; only a model that hears (`AiModel.audio`) is sent one. */
  | { readonly kind: 'audio'; readonly mimeType: string; readonly base64: string }
  /** What the model asked to look up, handed back to it with the result. */
  | ({ readonly kind: 'toolCall' } & AiToolCall)
  /** What the server found for the call of that `id`. */
  | {
      readonly kind: 'toolResult';
      readonly id: string;
      readonly name: string;
      readonly result: unknown;
    };

/** Something the model may ask the server to look up, and the JSON schema of what it passes. */
export interface AiTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface AiToolCall {
  readonly id: string;
  readonly name: string;
  /** As the model wrote it; whoever runs the tool checks it. */
  readonly args: unknown;
  /** Gemini's own note on the call, which it must be given back unchanged. */
  readonly signature?: string;
}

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
  /** What it may look up; `closed` keeps the list, for the prompt cache, but takes words only. */
  readonly tools?: { readonly list: readonly AiTool[]; readonly closed?: boolean };
  readonly maxOutputTokens: number;
  /**
   * How long the model thinks to itself first: 'least' answers soonest, 'usual' is the model's own
   * default. Thinking is billed as output and counts against `maxOutputTokens`.
   */
  readonly thinking: 'least' | 'usual';
}

export interface AiReply {
  /** '' when the model only asked to look things up. */
  readonly text: string;
  readonly calls: readonly AiToolCall[];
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

/** The provider would not take what was asked: a picture it cannot read, a request too large. */
export class AiRefusedError extends AiProviderError {
  constructor(message: string) {
    super(message, false);
    this.name = 'AiRefusedError';
  }
}

export interface AiProvider {
  complete(model: AiModel, call: AiCall, signal: AbortSignal): Promise<AiReply>;
  /**
   * The same call, its text handed over as it is written: `onText` gets the whole text so far with
   * every piece that arrives, the same text again when the piece was not words. Only for a text
   * reply: a JSON reply is used whole.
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
    if ([400, 413, 422].includes(res.status)) throw new AiRefusedError(`HTTP ${res.status}`);
    // 429 and 5xx pass, and 402 is an account with no balance: the model is down. Anything
    // else is this request's fault, which another model may not share.
    const retryable = res.status === 402 || res.status === 429 || res.status >= 500;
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
  type Part = {
    text?: string;
    thought?: boolean;
    functionCall?: { id?: string; name?: string; args?: unknown };
    thoughtSignature?: string;
  };
  type Chunk = {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
    usageMetadata?: Record<string, unknown>;
  };
  const partOf = (p: AiPart, firstCall: boolean) => {
    switch (p.kind) {
      case 'text':
        return { text: p.text };
      case 'image':
      case 'audio':
        return { inlineData: { mimeType: p.mimeType, data: p.base64 } };
      case 'toolCall':
        return {
          functionCall: { id: p.id, name: p.name, args: p.args },
          // Gemini refuses the first call of a turn without a signature; another model's call,
          // handed over mid-answer, has none and says so.
          ...(p.signature !== undefined
            ? { thoughtSignature: p.signature }
            : firstCall
              ? { thoughtSignature: 'skip_thought_signature_validator' }
              : {}),
        };
      case 'toolResult':
        return { functionResponse: { id: p.id, name: p.name, response: { result: p.result } } };
    }
  };
  const body = (model: AiModel, call: AiCall) => ({
    systemInstruction: { parts: [{ text: call.system }] },
    contents: call.messages.map((m) => {
      const first = m.parts.findIndex((p) => p.kind === 'toolCall');
      return { role: m.role, parts: m.parts.map((p, i) => partOf(p, i === first)) };
    }),
    ...(call.tools === undefined
      ? {}
      : {
          tools: [
            {
              functionDeclarations: call.tools.list.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parametersJsonSchema: tool.parameters,
              })),
            },
          ],
          toolConfig: {
            functionCallingConfig: { mode: call.tools.closed === true ? 'NONE' : 'AUTO' },
          },
        }),
    generationConfig: {
      maxOutputTokens: call.maxOutputTokens,
      ...(call.thinking === 'least' && model.leastThinking !== undefined
        ? { thinkingConfig: { thinkingLevel: model.leastThinking } }
        : {}),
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
  const partsOf = (chunk: Chunk): readonly Part[] => chunk.candidates?.[0]?.content?.parts ?? [];
  const textOf = (chunk: Chunk): string =>
    partsOf(chunk)
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  const callsOf = (chunk: Chunk, before: number): AiToolCall[] =>
    partsOf(chunk)
      .filter((p) => p.functionCall !== undefined)
      .map((p, i) => ({
        id: p.functionCall?.id ?? `call-${String(before + i)}`,
        name: p.functionCall?.name ?? '',
        args: p.functionCall?.args ?? {},
        ...(p.thoughtSignature === undefined ? {} : { signature: p.thoughtSignature }),
      }));
  return {
    async complete(model, call, signal) {
      const json = (await postJson(
        doFetch,
        url(model, 'generateContent'),
        { 'x-goog-api-key': apiKey },
        body(model, call),
        signal,
      )) as Chunk;
      return wholeReply(
        textOf(json),
        callsOf(json, 0),
        json.candidates?.[0]?.finishReason,
        tokensOf(json.usageMetadata ?? {}),
      );
    },
    async stream(model, call, signal, onText) {
      const res = await post(
        doFetch,
        url(model, 'streamGenerateContent?alt=sse'),
        { 'x-goog-api-key': apiKey },
        body(model, call),
        signal,
      );
      let text = '';
      const calls: AiToolCall[] = [];
      let finish: string | undefined;
      let usage: Record<string, unknown> = {};
      for await (const data of sseData(res)) {
        const chunk = data as Chunk;
        // Each event carries the usage so far; the last one holds the whole call's.
        if (chunk.usageMetadata !== undefined) usage = chunk.usageMetadata;
        finish = chunk.candidates?.[0]?.finishReason ?? finish;
        calls.push(...callsOf(chunk, calls.length));
        text += textOf(chunk);
        onText(text);
      }
      return wholeReply(text, calls, finish, tokensOf(usage));
    },
  };
}

/** How each maker of this format is told to think as little as it can. GLM cannot be stopped. */
const LEAST_THINKING: Record<Exclude<AiProviderId, 'gemini'>, Record<string, unknown>> = {
  qwen: { enable_thinking: false },
  deepseek: { thinking: { type: 'disabled' } },
  glm: { reasoning_effort: 'low' },
};

/** An OpenAI-format chat API: Qwen on Model Studio, DeepSeek and GLM on Z.ai. */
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
  type WrittenCall = {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  };
  type Choice<Message> = { message?: Message; delta?: Message; finish_reason?: string | null };
  type Said = { content?: string | null; tool_calls?: WrittenCall[] };
  /** One message as this format writes it: each tool result is a message of its own. */
  const messagesOf = (m: AiMessage): unknown[] => {
    const results = m.parts.flatMap((p) =>
      p.kind === 'toolResult'
        ? [{ role: 'tool', tool_call_id: p.id, content: JSON.stringify(p.result) }]
        : [],
    );
    const calls = m.parts.flatMap((p) =>
      p.kind === 'toolCall'
        ? [
            {
              id: p.id,
              type: 'function',
              function: { name: p.name, arguments: JSON.stringify(p.args) },
            },
          ]
        : [],
    );
    const content = m.parts.flatMap((p): unknown[] => {
      if (p.kind === 'toolCall' || p.kind === 'toolResult') return [];
      if (p.kind === 'text') return [{ type: 'text', text: p.text }];
      // The gateway never sends speech to a model that does not hear.
      if (p.kind === 'audio') throw new AiProviderError('audio is not supported', false);
      return [{ type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.base64}` } }];
    });
    if (content.length === 0 && calls.length === 0) return results;
    return [
      ...results,
      {
        role: m.role === 'model' ? 'assistant' : 'user',
        content: content.length === 0 ? '' : content,
        ...(calls.length === 0 ? {} : { tool_calls: calls }),
      },
    ];
  };
  const callsOf = (written: readonly WrittenCall[], tokens: AiTokens): AiToolCall[] =>
    written.map((one, i) => {
      let args: unknown;
      try {
        args = JSON.parse(one.function?.arguments || '{}');
      } catch {
        throw new AiReplyError('tool call is not JSON', tokens);
      }
      return { id: one.id ?? `call-${String(i)}`, name: one.function?.name ?? '', args };
    });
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
      ...call.messages.flatMap(messagesOf),
    ],
    max_tokens: call.maxOutputTokens,
    ...(call.thinking === 'usual' || model.provider === 'gemini'
      ? {}
      : LEAST_THINKING[model.provider]),
    // GLM takes no other choice than 'auto', so it is kept to words by having no tools.
    ...(call.tools === undefined || (model.provider === 'glm' && call.tools.closed === true)
      ? {}
      : {
          tools: call.tools.list.map((tool) => ({ type: 'function', function: tool })),
          tool_choice: call.tools.closed === true ? 'none' : 'auto',
        }),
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
      )) as { choices?: Choice<Said>[]; usage?: Usage };
      const tokens = tokensOf(json.usage ?? {});
      const choice = json.choices?.[0];
      const calls = callsOf(choice?.message?.tool_calls ?? [], tokens);
      return wholeReply(choice?.message?.content ?? '', calls, choice?.finish_reason, tokens);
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
      let finish: string | null | undefined;
      const written: WrittenCall[] = [];
      for await (const data of sseData(res)) {
        const chunk = data as { choices?: Choice<Said>[]; usage?: Usage };
        if (chunk.usage !== undefined && chunk.usage !== null) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        finish = choice?.finish_reason ?? finish;
        // A call comes in pieces: its name and id first, then its arguments a few letters at a time.
        for (const piece of choice?.delta?.tool_calls ?? []) {
          const at = piece.index ?? 0;
          const sofar = written[at];
          written[at] = {
            ...((piece.id ?? sofar?.id) === undefined ? {} : { id: piece.id ?? sofar?.id ?? '' }),
            function: {
              name: `${sofar?.function?.name ?? ''}${piece.function?.name ?? ''}`,
              arguments: `${sofar?.function?.arguments ?? ''}${piece.function?.arguments ?? ''}`,
            },
          };
        }
        text += choice?.delta?.content ?? '';
        onText(text);
      }
      const tokens = tokensOf(usage);
      return wholeReply(text, callsOf(written.filter(Boolean), tokens), finish, tokens);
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

/** How a provider says a reply ended by itself, with its words or its calls. */
const ENDED = new Set(['STOP', 'stop', 'tool_calls', 'function_call']);

/** A reply that came whole; one with nothing in it, or cut off part-way, cannot be used. */
function wholeReply(
  text: string,
  calls: readonly AiToolCall[],
  finish: string | null | undefined,
  tokens: AiTokens,
): AiReply {
  if (finish !== undefined && finish !== null && !ENDED.has(finish)) {
    throw new AiReplyError(`reply cut off: ${finish}`, tokens);
  }
  if (text.trim() === '' && calls.length === 0) throw new AiReplyError('empty reply', tokens);
  return { text, calls, tokens };
}

/** The JSON schema written into the prompt, for providers that only promise "some JSON". */
export function schemaInstruction(schema: Record<string, unknown>): string {
  return `Reply with only one JSON value that follows this JSON schema:\n${JSON.stringify(schema)}`;
}
