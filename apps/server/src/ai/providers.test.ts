import { expect, test } from 'vitest';

import { AI_MODELS } from './models.js';
import {
  AiProviderError,
  AiReplyError,
  geminiProvider,
  openAiFormatProvider,
} from './providers.js';

function fakeFetch(status: number, body: unknown) {
  const sent: { url: string; init: RequestInit }[] = [];
  const doFetch = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;
  return { doFetch, sent };
}

const call = {
  system: 'rules',
  messages: [
    {
      role: 'user' as const,
      parts: [
        { kind: 'text' as const, text: 'read this' },
        { kind: 'image' as const, mimeType: 'image/jpeg', base64: 'AAAA' },
      ],
    },
  ],
  jsonSchema: { type: 'object' },
  maxOutputTokens: 300,
  thinking: 'usual' as const,
};
const signal = new AbortController().signal;

test('Gemini: JSON reply, thinking billed as output but not returned as text', async () => {
  const { doFetch, sent } = fakeFetch(200, {
    candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: '{"a":1}' }] } }],
    usageMetadata: {
      promptTokenCount: 1200,
      cachedContentTokenCount: 800,
      candidatesTokenCount: 40,
      thoughtsTokenCount: 60,
    },
  });
  const reply = await geminiProvider('key', doFetch).complete(
    AI_MODELS['gemini-3.5-flash-lite'],
    call,
    signal,
  );
  expect(reply).toStrictEqual({
    text: '{"a":1}',
    calls: [],
    tokens: { input: 1200, cachedInput: 800, audioInput: 0, output: 100 },
  });
  expect(sent[0]?.url).toContain('/models/gemini-3.5-flash-lite:generateContent');
  expect(JSON.parse(String(sent[0]?.init.body))).toMatchObject({
    systemInstruction: { parts: [{ text: 'rules' }] },
    contents: [
      { parts: [{ text: 'read this' }, { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }] },
    ],
    generationConfig: { responseJsonSchema: { type: 'object' }, maxOutputTokens: 300 },
  });
  expect((sent[0]?.init.headers as Record<string, string>)['x-goog-api-key']).toBe('key');
});

test('OpenAI format: the schema goes into the system prompt, cached tokens read either way', async () => {
  const { doFetch, sent } = fakeFetch(200, {
    choices: [{ message: { content: '{}' } }],
    usage: { prompt_tokens: 900, completion_tokens: 20, prompt_cache_hit_tokens: 700 },
  });
  const reply = await openAiFormatProvider('https://x.test/v1', 'key', doFetch).complete(
    AI_MODELS['deepseek-flash'],
    call,
    signal,
  );
  expect(reply.tokens).toStrictEqual({ input: 900, cachedInput: 700, output: 20 });
  expect(sent[0]?.url).toBe('https://x.test/v1/chat/completions');
  expect(JSON.parse(String(sent[0]?.init.body))).toMatchObject({
    messages: [
      { role: 'system', content: expect.stringContaining('JSON schema') as unknown },
      {
        role: 'user',
        content: [{ type: 'text' }, { image_url: { url: 'data:image/jpeg;base64,AAAA' } }],
      },
    ],
    response_format: { type: 'json_object' },
  });
});

test('rate limits and server errors may pass; a refused request is not the model being down', async () => {
  const model = AI_MODELS['qwen3.7-flash'];
  for (const [status, retryable] of [
    [429, true],
    [503, true],
    [400, false],
  ] as const) {
    const error = await openAiFormatProvider('https://x.test', 'k', fakeFetch(status, {}).doFetch)
      .complete(model, call, signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).retryable).toBe(retryable);
  }
});

/** A reply sent as server-sent events, cut mid-line to show events are read across chunks. */
function sseFetch(events: readonly unknown[]) {
  const sent: { url: string; init: RequestInit }[] = [];
  const text = events
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\r\n\r\n`)
    .join('');
  const doFetch = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    const bytes = new TextEncoder().encode(text);
    const half = Math.floor(bytes.length / 2);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, half));
        controller.enqueue(bytes.slice(half));
        controller.close();
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as typeof fetch;
  return { doFetch, sent };
}

const textCall = {
  system: 'rules',
  messages: call.messages.slice(0, 1),
  maxOutputTokens: 300,
  thinking: 'least' as const,
};

test('Gemini streams the text as it is written, with the last event’s usage', async () => {
  const { doFetch, sent } = sseFetch([
    { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] } }] },
    { candidates: [{ content: { parts: [{ text: 'Minggu ini ' }] } }] },
    {
      candidates: [{ content: { parts: [{ text: '12 servisan.' }] } }],
      usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
    },
  ]);
  const seen: string[] = [];
  const reply = await geminiProvider('key', doFetch).stream!(
    AI_MODELS['gemini-3.1-flash-lite'],
    textCall,
    signal,
    (soFar) => seen.push(soFar),
  );
  expect(sent[0]!.url).toContain(':streamGenerateContent?alt=sse');
  expect(seen).toStrictEqual(['', 'Minggu ini ', 'Minggu ini 12 servisan.']);
  expect(reply).toStrictEqual({
    text: 'Minggu ini 12 servisan.',
    calls: [],
    tokens: { input: 900, cachedInput: 0, audioInput: 0, output: 25 },
  });
});

test('OpenAI format streams deltas until [DONE], usage from its own event', async () => {
  const { doFetch, sent } = sseFetch([
    { choices: [{ delta: { role: 'assistant' } }] },
    { choices: [{ delta: { content: 'Ada ' } }] },
    { choices: [{ delta: { content: '3.' } }] },
    { choices: [], usage: { prompt_tokens: 500, completion_tokens: 4 } },
    '[DONE]',
  ]);
  const seen: string[] = [];
  const reply = await openAiFormatProvider('https://x.test/v1', 'key', doFetch).stream!(
    AI_MODELS['qwen3.7-flash'],
    textCall,
    signal,
    (soFar) => seen.push(soFar),
  );
  expect(JSON.parse(sent[0]!.init.body as string)).toMatchObject({
    stream: true,
    stream_options: { include_usage: true },
  });
  expect(seen).toStrictEqual(['', 'Ada ', 'Ada 3.', 'Ada 3.']);
  expect(reply).toStrictEqual({
    text: 'Ada 3.',
    calls: [],
    tokens: { input: 500, cachedInput: 0, output: 4 },
  });
});

const tools = {
  list: [{ name: 'count', description: 'Counts.', parameters: { type: 'object' } }],
};
/** A question, two look-ups made at once, and what came of them. */
const toolCall = {
  ...textCall,
  tools,
  messages: [
    { role: 'user' as const, parts: [{ kind: 'text' as const, text: 'berapa?' }] },
    {
      role: 'model' as const,
      parts: [
        { kind: 'toolCall' as const, id: 'a', name: 'count', args: { by: 'day' }, signature: 'S' },
        { kind: 'toolCall' as const, id: 'b', name: 'count', args: {} },
      ],
    },
    {
      role: 'user' as const,
      parts: [
        { kind: 'toolResult' as const, id: 'a', name: 'count', result: { total: 3 } },
        { kind: 'toolResult' as const, id: 'b', name: 'count', result: { total: 4 } },
      ],
    },
  ],
};

test('Gemini: calls carry their signature both ways, and thinking is turned down', async () => {
  const { doFetch, sent } = sseFetch([
    {
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: { id: 'x', name: 'count', args: { by: 'store' } },
                thoughtSignature: 'T',
              },
              { functionCall: { name: 'count', args: {} } },
            ],
          },
          finishReason: 'STOP',
        },
      ],
    },
  ]);
  const reply = await geminiProvider('key', doFetch).stream!(
    AI_MODELS['gemini-3.8-flash'],
    toolCall,
    signal,
    () => undefined,
  );
  expect(reply.calls).toStrictEqual([
    { id: 'x', name: 'count', args: { by: 'store' }, signature: 'T' },
    { id: 'call-1', name: 'count', args: {} },
  ]);
  expect(JSON.parse(String(sent[0]?.init.body))).toMatchObject({
    contents: [
      { role: 'user' },
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'a', name: 'count', args: { by: 'day' } }, thoughtSignature: 'S' },
          { functionCall: { id: 'b', name: 'count' } },
        ],
      },
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 'a', name: 'count', response: { result: { total: 3 } } } },
          { functionResponse: { id: 'b', name: 'count', response: { result: { total: 4 } } } },
        ],
      },
    ],
    tools: [
      { functionDeclarations: [{ name: 'count', parametersJsonSchema: { type: 'object' } }] },
    ],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    generationConfig: { thinkingConfig: { thinkingLevel: 'low' } },
  });
});

test('OpenAI format: a call is put together from its pieces, each result its own message', async () => {
  const piece = (one: object) => ({ choices: [{ delta: { tool_calls: [one] } }] });
  const { doFetch, sent } = sseFetch([
    piece({ index: 0, id: 'x', function: { name: 'count', arguments: '' } }),
    piece({ index: 0, function: { arguments: '{"by":' } }),
    piece({ index: 1, id: 'y', function: { name: 'count', arguments: '{}' } }),
    piece({ index: 0, function: { arguments: '"day"}' } }),
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    '[DONE]',
  ]);
  const reply = await openAiFormatProvider('https://x.test/v1', 'key', doFetch).stream!(
    AI_MODELS['deepseek-flash'],
    { ...toolCall, tools: { ...tools, closed: true } },
    signal,
    () => undefined,
  );
  expect(reply).toMatchObject({
    text: '',
    calls: [
      { id: 'x', name: 'count', args: { by: 'day' } },
      { id: 'y', name: 'count', args: {} },
    ],
  });
  expect(JSON.parse(String(sent[0]?.init.body))).toMatchObject({
    messages: [
      { role: 'system' },
      { role: 'user' },
      {
        role: 'assistant',
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'count', arguments: '{"by":"day"}' } },
          { id: 'b' },
        ],
      },
      { role: 'tool', tool_call_id: 'a', content: '{"total":3}' },
      { role: 'tool', tool_call_id: 'b', content: '{"total":4}' },
    ],
    tools: [{ type: 'function', function: { name: 'count' } }],
    tool_choice: 'none',
    thinking: { type: 'disabled' },
  });
});

test('a reply cut off at the token limit is unusable, never shown as whole', async () => {
  const cut = [
    geminiProvider(
      'k',
      fakeFetch(200, {
        candidates: [{ content: { parts: [{ text: 'Laba Anda' }] }, finishReason: 'MAX_TOKENS' }],
      }).doFetch,
    ).complete(AI_MODELS['gemini-3.5-flash-lite'], call, signal),
    openAiFormatProvider(
      'https://x.test',
      'k',
      fakeFetch(200, {
        choices: [{ message: { content: 'Laba Anda' }, finish_reason: 'length' }],
      }).doFetch,
    ).complete(AI_MODELS['deepseek-flash'], call, signal),
  ];
  for (const reply of cut) await expect(reply).rejects.toBeInstanceOf(AiReplyError);
});

test('GLM thinks as little as it can, and is kept to words by having no tools', async () => {
  const { doFetch, sent } = fakeFetch(200, {
    choices: [{ message: { content: 'Ada 3.' }, finish_reason: 'stop' }],
  });
  const provider = openAiFormatProvider('https://glm.test', 'key', doFetch);
  const list = [{ name: 'count', description: 'counts', parameters: { type: 'object' } }];
  const words = {
    system: 'rules',
    messages: [{ role: 'user' as const, parts: [{ kind: 'text' as const, text: 'Berapa?' }] }],
    maxOutputTokens: 300,
    thinking: 'least' as const,
  };
  const model = AI_MODELS['glm-5.3-flash'];
  await provider.complete(model, { ...words, tools: { list } }, signal);
  await provider.complete(model, { ...words, tools: { list, closed: true } }, signal);
  const [open, closed] = sent.map(
    ({ init }) => JSON.parse(String(init.body)) as Record<string, unknown>,
  );
  expect(open).toMatchObject({ reasoning_effort: 'low', tool_choice: 'auto' });
  expect(open).not.toHaveProperty('enable_thinking');
  expect(closed).toMatchObject({ reasoning_effort: 'low' });
  expect(closed).not.toHaveProperty('tools');
  expect(closed).not.toHaveProperty('tool_choice');
});
