import { expect, test } from 'vitest';

import { CircuitBreakers, FAILURES_TO_OPEN, OPEN_MS } from './breaker.js';
import { monthOf } from './budget.js';
import { AI_MODELS, AI_ROUTES, costMilliRp, priceAt } from './models.js';

test('a call costs the price of its day: Gemini 3.8 Flash doubles on 1 January 2027', () => {
  const flash = AI_MODELS['gemini-3.8-flash'];
  expect(priceAt(flash, Date.UTC(2026, 11, 31, 23)).inputUsd).toBe(0.75);
  expect(priceAt(flash, Date.UTC(2027, 0, 1)).inputUsd).toBe(1.5);
});

test('cached prompt tokens cost the cached price, and cost rounds up to a thousandth of a rupiah', () => {
  const lite = AI_MODELS['gemini-3.5-flash-lite'];
  const at = Date.UTC(2026, 10, 28);
  // 1M fresh in = $0.30; 1M cached = $0.03; 1M out = $2.50 → $2.83 at Rp 16.000 = Rp 45.280.
  expect(
    costMilliRp(lite, { input: 2_000_000, cachedInput: 1_000_000, output: 1_000_000 }, 16_000, at),
  ).toBe(45_280_000);
  expect(costMilliRp(lite, { input: 1, cachedInput: 0, output: 0 }, 16_000, at)).toBe(5);
});

test('every feature names models that exist, usual and cheaper', () => {
  for (const route of Object.values(AI_ROUTES)) {
    expect(route.models.length).toBeGreaterThan(0);
    expect(route.economy.length).toBeGreaterThan(0);
    for (const id of [...route.models, ...route.economy]) expect(AI_MODELS[id]).toBeDefined();
  }
});

test('months start at midnight in the stores’ time (WIT, UTC+9)', () => {
  // 31 Oct 15:30 UTC is already 1 November 00:30 in Papua.
  const month = monthOf(Date.UTC(2026, 9, 31, 15, 30));
  expect(month.label).toBe('2026-11');
  expect(month.start).toBe(Date.UTC(2026, 9, 31, 15));
});

test('a breaker opens after repeated failures, lets one probe through after the pause, and closes on success', () => {
  let now = 0;
  const breakers = new CircuitBreakers(() => now);
  for (let i = 0; i < FAILURES_TO_OPEN; i += 1) {
    expect(breakers.allow('m')).toBe(true);
    breakers.failure('m');
  }
  expect(breakers.allow('m')).toBe(false);
  now += OPEN_MS;
  expect(breakers.allow('m')).toBe(true);
  // Only one probe at a time.
  expect(breakers.allow('m')).toBe(false);
  breakers.success('m');
  expect(breakers.allow('m')).toBe(true);
  expect(breakers.allow('other')).toBe(true);
});

test('AI is off with no key, and a key needs the rupiah rate', async () => {
  const { loadConfig } = await import('../config.js');
  const { aiGatewayFromConfig } = await import('./config.js');
  const env = { DATABASE_URL: 'postgres://x' };
  const deps = { forTenant: () => Promise.reject(new Error('unused')), now: () => 0 };
  expect(aiGatewayFromConfig(loadConfig(env), deps)).toBeUndefined();
  expect(() => loadConfig({ ...env, AI_QWEN_API_KEY: 'k' })).toThrow(/AI_RP_PER_USD/);
  const config = loadConfig({ ...env, AI_QWEN_API_KEY: 'k', AI_RP_PER_USD: '16700' });
  expect(config.ai).toStrictEqual({ rpPerUsd: 16_700, qwenApiKey: 'k' });
  expect(aiGatewayFromConfig(config, deps)).toBeDefined();
});
