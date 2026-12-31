// The models the gateway may call, their prices, and which ones each feature uses (docs/ai.md).
//
// Prices are USD per million tokens as the providers listed them on 2026-11-28. A price that
// changes on a known date is a later entry with its `from` date, so a call is charged at the price
// of its day. Each feature lists models in the order tried; `economy` is the list used once the
// business has spent most of what that feature may spend this month.
import type { AiFeature } from '@bolusi/schemas';

export type AiProviderId = 'gemini' | 'qwen' | 'deepseek' | 'glm';

/**
 * Which of a provider's keys a call goes out on. A free key (Google AI Studio's free tier) costs
 * nothing but has a small daily quota, and its provider may train on and read what it is sent.
 * Every feature tries free keys first (Joseph, 2026-12-01, scans included), except a route with
 * `paidFirst` (Tanya AI) and a request marked `paidOnly` (a KTP).
 */
export type AiAccount = 'free' | 'paid';

export interface AiPrice {
  /** First day (UTC, `YYYY-MM-DD`) this price applies; the first entry has none. */
  readonly from?: string;
  readonly inputUsd: number;
  readonly cachedInputUsd: number;
  readonly outputUsd: number;
  /**
   * Spoken input, for a model that hears; absent, audio costs the text price. Listed at three times
   * the text price as Google prices its Flash-Lite audio, an upper bound until checked on its page.
   */
  readonly audioInputUsd?: number;
}

export interface AiModel {
  readonly id: string;
  readonly provider: AiProviderId;
  /** Oldest first. */
  readonly prices: readonly AiPrice[];
  /** Longest prompt the listed price covers; a longer one is refused rather than billed higher. */
  readonly maxInputTokens: number;
  readonly images: boolean;
  /** Whether it hears recorded speech. */
  readonly audio: boolean;
  /** Gemini's lowest `thinkingLevel` this model takes; the other providers turn thinking off. */
  readonly leastThinking?: 'minimal' | 'low';
}

export const AI_MODELS = {
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    prices: [{ inputUsd: 0.3, cachedInputUsd: 0.03, outputUsd: 2.5, audioInputUsd: 0.9 }],
    maxInputTokens: 1_000_000,
    images: true,
    audio: true,
    leastThinking: 'minimal',
  },
  'gemini-3.1-flash-lite': {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    prices: [{ inputUsd: 0.25, cachedInputUsd: 0.025, outputUsd: 1.5, audioInputUsd: 0.75 }],
    maxInputTokens: 1_000_000,
    images: true,
    audio: true,
    leastThinking: 'minimal',
  },
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    prices: [
      { inputUsd: 0.75, cachedInputUsd: 0.075, outputUsd: 3.75, audioInputUsd: 2.25 },
      {
        from: '2027-01-01',
        inputUsd: 1.5,
        cachedInputUsd: 0.15,
        outputUsd: 7.5,
        audioInputUsd: 4.5,
      },
    ],
    maxInputTokens: 1_000_000,
    images: true,
    audio: true,
    leastThinking: 'low',
  },
  'qwen3.7-plus': {
    id: 'qwen3.7-plus',
    provider: 'qwen',
    // Cache hits are a tenth of the input price (Model Studio, Singapore).
    prices: [{ inputUsd: 0.4, cachedInputUsd: 0.04, outputUsd: 1.6 }],
    maxInputTokens: 256_000,
    images: false,
    audio: false,
  },
  'qwen3.7-flash': {
    id: 'qwen3.7-flash',
    provider: 'qwen',
    prices: [{ inputUsd: 0.03, cachedInputUsd: 0.003, outputUsd: 0.13 }],
    maxInputTokens: 32_000,
    images: false,
    audio: false,
  },
  'deepseek-flash': {
    id: 'deepseek-flash',
    provider: 'deepseek',
    // The peak price; off-peak hours cost half, so this never charges the owner too little.
    prices: [{ inputUsd: 0.3, cachedInputUsd: 0.006, outputUsd: 1.2 }],
    maxInputTokens: 1_000_000,
    images: true,
    audio: false,
  },
  'glm-5.3-flash': {
    id: 'glm-5.3-flash',
    provider: 'glm',
    // Z.ai's own list, 2026-12-22.
    prices: [{ inputUsd: 0.15, cachedInputUsd: 0.03, outputUsd: 0.5 }],
    maxInputTokens: 200_000,
    images: false,
    audio: false,
  },
} as const satisfies Record<string, AiModel>;

export type AiModelId = keyof typeof AI_MODELS;

export interface AiRoute {
  readonly models: readonly AiModelId[];
  readonly economy: readonly AiModelId[];
  /** Tried on their paid keys before any free key; the rest follow in the usual order. */
  readonly paidFirst?: readonly AiModelId[];
  /** How long one model call may take before the next model is tried. */
  readonly timeoutMs: number;
  /** How long a streamed call may stay silent at its start before the next model is tried. */
  readonly firstWordMs?: number;
  /** 'usual' lets the model think as long as it likes to; absent, as little as it can. */
  readonly thinking?: 'usual';
}

export const AI_ROUTES: Record<AiFeature, AiRoute> = {
  scan: {
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'deepseek-flash'],
    economy: ['gemini-3.1-flash-lite', 'deepseek-flash'],
    timeoutMs: 30_000,
  },
  scanReread: {
    models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    economy: ['gemini-3.5-flash-lite'],
    timeoutMs: 30_000,
    thinking: 'usual',
  },
  assistant: {
    // In the order they did on the owner's questions (apps/server/eval): right most often, then
    // soonest. The first two answer before any free key: a free key is wrong more often and takes
    // few questions a minute (owner, 2026-12-22).
    models: ['deepseek-flash', 'glm-5.3-flash', 'gemini-3.5-flash-lite', 'qwen3.7-plus'],
    economy: ['deepseek-flash', 'glm-5.3-flash', 'qwen3.7-flash'],
    paidFirst: ['deepseek-flash', 'glm-5.3-flash'],
    timeoutMs: 20_000,
    firstWordMs: 6_000,
  },
  router: {
    models: ['qwen3.7-flash', 'gemini-3.1-flash-lite'],
    economy: ['qwen3.7-flash', 'gemini-3.1-flash-lite'],
    timeoutMs: 5_000,
  },
  writing: {
    models: ['qwen3.7-flash', 'gemini-3.1-flash-lite'],
    economy: ['qwen3.7-flash', 'gemini-3.1-flash-lite'],
    timeoutMs: 15_000,
  },
  voice: {
    models: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'],
    economy: ['gemini-3.1-flash-lite'],
    timeoutMs: 20_000,
  },
  nightlyLook: {
    models: ['qwen3.7-plus', 'deepseek-flash'],
    economy: ['qwen3.7-flash', 'deepseek-flash'],
    timeoutMs: 60_000,
  },
  // Paid keys only (weekly-check.ts): it reads the log, with what people wrote. Nobody waits for it,
  // and thinking first is what makes it look for the money behind a record (eval/weekly.eval.ts).
  weeklyCheck: {
    models: ['deepseek-flash', 'qwen3.7-plus'],
    economy: ['deepseek-flash', 'qwen3.7-flash'],
    timeoutMs: 90_000,
    thinking: 'usual',
  },
  // Paid keys only (chat-photo.ts); about Rp 10 a photo.
  chatPhotos: {
    models: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'deepseek-flash'],
    economy: ['gemini-3.1-flash-lite', 'deepseek-flash'],
    timeoutMs: 30_000,
  },
  // Nobody waits for it, and thinking first is what keeps wrong notes out (eval/learning.eval.ts).
  learning: {
    models: ['deepseek-flash', 'qwen3.7-plus'],
    economy: ['deepseek-flash', 'qwen3.7-flash'],
    timeoutMs: 90_000,
    thinking: 'usual',
  },
};

/** The price that applies at `at` (epoch ms). */
export function priceAt(model: AiModel, at: number): AiPrice {
  const day = new Date(at).toISOString().slice(0, 10);
  let price = model.prices[0];
  for (const entry of model.prices) {
    if (entry.from === undefined || entry.from <= day) price = entry;
  }
  if (price === undefined) throw new Error(`AI model ${model.id} has no price`);
  return price;
}

export interface AiTokens {
  readonly input: number;
  readonly cachedInput: number;
  readonly output: number;
  /** Of `input`, the tokens of recorded speech, when the provider says. */
  readonly audioInput?: number;
}

/**
 * What a call costs, in thousandths of a Rupiah, rounded up. `input` counts every prompt token,
 * cached ones included, as the providers report it.
 */
export function costMilliRp(
  model: AiModel,
  tokens: AiTokens,
  rpPerUsd: number,
  at: number,
): number {
  const price = priceAt(model, at);
  const audio = Math.min(tokens.audioInput ?? 0, Math.max(0, tokens.input - tokens.cachedInput));
  const fresh = Math.max(0, tokens.input - tokens.cachedInput - audio);
  const usd =
    (fresh * price.inputUsd +
      audio * (price.audioInputUsd ?? price.inputUsd) +
      tokens.cachedInput * price.cachedInputUsd +
      tokens.output * price.outputUsd) /
    1_000_000;
  return Math.ceil(usd * rpPerUsd * 1000);
}
