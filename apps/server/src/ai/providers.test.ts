import { expect, test } from 'vitest';

import { AI_MODELS } from './models.js';
import { AiProviderError, geminiProvider, openAiFormatProvider } from './providers.js';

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
