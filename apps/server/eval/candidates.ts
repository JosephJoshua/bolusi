// Models the app does not call, to be measured beside those it does (`AI_EVAL_MODEL`). DeepSeek's
// own run on its key; the rest through OpenRouter, so one key measures every maker's.
// Prices are each maker's list price, 2026-12-21, in USD a million tokens.
import type { AiModel } from '../src/ai/models.js';
import { openAiFormatProvider, type AiProvider } from '../src/ai/providers.js';

interface Candidate {
  readonly key: 'DEEPSEEK_API_KEY' | 'OPENROUTER_API_KEY';
  /** Its name at the endpoint. */
  readonly name: string;
  /** Input, cached input, output. */
  readonly usd: readonly [number, number, number];
  /** What the call says about thinking and caching, in the endpoint's own words. */
  readonly thinking: Record<string, unknown>;
  /** Known to read photos: the rest are asked none. */
  readonly images?: true;
}

const OFF = { reasoning: { enabled: false } };
const LOW = { reasoning: { effort: 'low' } };
/** Anthropic keeps a prompt for reuse only when asked to. */
const KEEP = { cache_control: { type: 'ephemeral' } };
const router = (
  name: string,
  usd: Candidate['usd'],
  thinking: Candidate['thinking'],
): Candidate => ({ key: 'OPENROUTER_API_KEY', name, usd, thinking });

export const CANDIDATES: Readonly<Record<string, Candidate>> = {
  'deepseek-flash-low': {
    key: 'DEEPSEEK_API_KEY',
    name: 'deepseek-flash',
    usd: [0.3, 0.006, 1.2],
    thinking: { reasoning_effort: 'low' },
  },
  'deepseek-v4-pro': {
    key: 'DEEPSEEK_API_KEY',
    name: 'deepseek-v4-pro',
    usd: [1.32, 0.044, 3.96],
    thinking: { thinking: { type: 'disabled' } },
  },
  // The app's own first model, for when DeepSeek's key has no balance.
  'deepseek-flash-router': {
    ...router('~deepseek/deepseek-flash-latest', [0.3, 0.006, 1.2], OFF),
    images: true,
  },
  'deepseek-flash-low-router': router('~deepseek/deepseek-flash-latest', [0.3, 0.006, 1.2], LOW),
  'claude-haiku-5.5': router('anthropic/claude-haiku-5.5', [0.1, 0.01, 0.5], { ...OFF, ...KEEP }),
  'claude-haiku-5.5-low': router('anthropic/claude-haiku-5.5', [0.1, 0.01, 0.5], {
    ...LOW,
    ...KEEP,
  }),
  'gpt-6-luna-low': router('openai/gpt-6-luna', [0.1, 0.01, 0.5], LOW),
  'gpt-6-luna': router('openai/gpt-6-luna', [0.1, 0.01, 0.5], OFF),
  'gemini-3.8-flash-low': router('google/gemini-3.8-flash', [0.75, 0.075, 3.75], LOW),
  'gemini-helium': router('google/gemini-helium', [1.5, 0.075, 7.5], LOW),
  'qwen3.8-flash': router('qwen/qwen3.8-flash', [0.15, 0.016, 0.47], OFF),
  'qwen3.7-plus-router': router('qwen/qwen3.7-plus', [0.4, 0.04, 1.6], OFF),
  'qwen4-35b-a3b': router('qwen/qwen4-35b-a3b', [0.06, 0.006, 0.36], OFF),
  'glm-5.3-flash-router': router('z-ai/glm-5.3-flash', [0.15, 0.03, 0.5], LOW),
  'minimax-m3.1-flash': router('minimax/minimax-m3.1-flash', [0.15, 0.03, 0.6], LOW),
  'mistral-5-flash': router('mistralai/mistral-5-flash', [0.21, 0.021, 0.6], LOW),
};

const URLS = {
  DEEPSEEK_API_KEY: 'https://api.deepseek.com',
  OPENROUTER_API_KEY: process.env['OPENROUTER_BASE_URL'] ?? 'https://openrouter.ai/api/v1',
} as const;

/** The candidate as the gateway takes a model, and the endpoint that answers for it. */
export function candidate(
  id: string,
): { readonly model: AiModel; readonly provider: AiProvider } | null {
  const one = CANDIDATES[id];
  if (one === undefined) return null;
  const key = process.env[one.key];
  if (key === undefined || key === '') throw new Error(`${id} needs ${one.key}`);
  const [inputUsd, cachedInputUsd, outputUsd] = one.usd;
  return {
    model: {
      id,
      // GLM has rules of its own for tools; the rest are called as DeepSeek is.
      provider: one.name.startsWith('z-ai/') ? 'glm' : 'deepseek',
      prices: [{ inputUsd, cachedInputUsd, outputUsd }],
      maxInputTokens: 200_000,
      images: one.images === true,
      audio: false,
    },
    provider: openAiFormatProvider(URLS[one.key], key, (url, init) => {
      const body = JSON.parse(init?.body as string) as Record<string, unknown>;
      // Left out of the JSON when undefined: the candidate says it in its own words.
      const said = {
        ...body,
        thinking: undefined,
        reasoning_effort: undefined,
        model: one.name,
        ...one.thinking,
      };
      return fetch(url, { ...init, body: JSON.stringify(said) });
    }),
  };
}
