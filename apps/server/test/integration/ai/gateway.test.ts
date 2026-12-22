// The AI gateway against real Postgres (docs/ai.md): fallbacks, breakers, unusable replies, and
// monthly Rupiah budgets that hold under concurrent calls and stay inside one business.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { AiBudgetError } from '../../../src/ai/budget.js';
import {
  AiAbortedError,
  AiUnavailableError,
  createAiGateway,
  type AiGateway,
} from '../../../src/ai/gateway.js';
import { AI_ROUTES } from '../../../src/ai/models.js';
import {
  AiProviderError,
  type AiCall,
  type AiProvider,
  type AiProviders,
} from '../../../src/ai/providers.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import {
  makeIdentityHarness,
  provision,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

/** A provider that answers by a script per model, recording each model it was asked. */
function scripted(answer: (modelId: string) => string | Error): AiProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    complete(model) {
      calls.push(model.id);
      const out = answer(model.id);
      if (out instanceof Error) return Promise.reject(out);
      return Promise.resolve({
        text: out,
        calls: [],
        tokens: { input: 1_000, cachedInput: 0, output: 100 },
      });
    },
  };
}

// Rp 16.000 a dollar keeps the sums readable.
function gateway(providers: AiProviders, freeProviders: AiProviders = {}): AiGateway {
  return createAiGateway({
    forTenant: h.idb.forTenant,
    providers,
    freeProviders,
    rpPerUsd: 16_000,
    now: () => h.clock.now(),
    newId: () => uuidv7(h.clock.now()),
  });
}

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  return {
    p,
    caller: { tenantId: p.tenantId, storeId: p.storeIds[0] ?? null, userId: p.ownerUserId },
  };
}

const ask = (parse = (t: string) => JSON.parse(t) as unknown) => ({
  system: 'rules',
  messages: [{ role: 'user' as const, parts: [{ kind: 'text' as const, text: 'hello' }] }],
  maxOutputTokens: 500,
  parse,
});

async function setLimit(tenantId: string, scope: string, scopeId: string, monthlyRp: number) {
  await h.idb.db
    .insertInto('aiLimits')
    .values({
      tenantId,
      scope,
      scopeId,
      monthlyRp: String(monthlyRp),
      updatedBy: uuidv7(),
      updatedAt: '0',
    })
    .execute();
}

async function calls(tenantId: string) {
  return h.idb.db
    .selectFrom('aiCalls')
    .select(['model', 'status', 'costMrp', 'feature', 'error'])
    .where('tenantId', '=', tenantId)
    .orderBy('id')
    .execute();
}

test('a reply is settled at its real cost and logged against the caller', async () => {
  const { caller, p } = await setup();
  const qwen = scripted(() => '{"ok":true}');
  const result = await gateway({ qwen }).run(caller, 'assistant', ask());
  expect(result.value).toStrictEqual({ ok: true });
  expect(result.model).toBe('qwen3.7-plus');
  // 1.000 in × $0.40/M + 100 out × $1.60/M = $0.00056 → Rp 8,96.
  expect(result.costMilliRp).toBe(8_960);
  expect(await calls(p.tenantId)).toStrictEqual([
    {
      model: 'qwen3.7-plus',
      status: 'settled',
      costMrp: '8960',
      feature: 'assistant',
      error: null,
    },
  ]);
});

test('a free key answers first and costs nothing; its list price is still logged', async () => {
  const { caller, p } = await setup();
  const qwen = scripted(() => '{"paid":true}');
  const freeGemini = scripted(() => '{"free":true}');
  const result = await gateway({ qwen }, { gemini: freeGemini }).run(caller, 'assistant', ask());
  // A model the route already trusts for questions, on its free key, before any paid one.
  expect(result).toStrictEqual({
    value: { free: true },
    model: 'gemini-3.5-flash-lite',
    costMilliRp: 0,
  });
  expect(qwen.calls).toHaveLength(0);
  const rows = await h.idb.forTenant(p.tenantId, (db) =>
    db
      .selectFrom('aiCalls')
      .select(['model', 'account', 'costMrp', 'listMrp', 'status'])
      .where('tenantId', '=', p.tenantId)
      .execute(),
  );
  // 1.000 in × $0.30/M + 100 out × $2.50/M = $0.00055 → Rp 8,8.
  expect(rows).toStrictEqual([
    {
      model: 'gemini-3.5-flash-lite',
      account: 'free',
      costMrp: '0',
      listMrp: '8800',
      status: 'settled',
    },
  ]);
});

test('a spent free quota hands over to the paid key, and its own breaker stops asking', async () => {
  const { caller } = await setup();
  const freeGemini = scripted(() => new AiProviderError('HTTP 429', true));
  const qwen = scripted(() => '{}');
  const g = gateway({ qwen }, { gemini: freeGemini });
  for (let i = 0; i < 4; i += 1) {
    const result = await g.run(caller, 'assistant', ask());
    expect(result.model).toBe('qwen3.7-plus');
    expect(result.costMilliRp).toBe(8_960);
  }
  expect(freeGemini.calls).toHaveLength(3);
  expect(qwen.calls).toHaveLength(4);
});

test('a failing model hands over to the next, and after three failures it is skipped', async () => {
  const { caller } = await setup();
  const deepseek = scripted(() => new AiProviderError('HTTP 503', true));
  const qwen = scripted(() => '{}');
  const g = gateway({ deepseek, qwen });
  for (let i = 0; i < 3; i += 1) {
    expect((await g.run(caller, 'assistant', ask())).model).toBe('qwen3.7-plus');
  }
  expect(deepseek.calls).toHaveLength(3);
  await g.run(caller, 'assistant', ask());
  expect(deepseek.calls).toHaveLength(3);
});

test('a bad request does not open the breaker; a provider with no key is never called', async () => {
  const { caller } = await setup();
  const deepseek = scripted(() => new AiProviderError('HTTP 400', false));
  const qwen = scripted(() => '{}');
  const g = gateway({ deepseek, qwen });
  for (let i = 0; i < 4; i += 1) await g.run(caller, 'assistant', ask());
  expect(deepseek.calls).toHaveLength(4);
});

test('an unusable reply goes back once with the reason, then the next model is tried', async () => {
  const { caller, p } = await setup();
  const deepseek = scripted(() => 'not json');
  const qwen = scripted(() => '{"fixed":1}');
  const result = await gateway({ deepseek, qwen }).run(caller, 'assistant', ask());
  expect(deepseek.calls).toStrictEqual(['deepseek-flash', 'deepseek-flash']);
  expect(result.value).toStrictEqual({ fixed: 1 });
  // The unusable replies were billed, and the total says so.
  const rows = await calls(p.tenantId);
  // Ids taken in the same millisecond do not sort in call order, so count rather than index.
  expect(rows.map((r) => r.status)).toStrictEqual(['settled', 'settled', 'settled']);
  expect(rows.filter((r) => r.error?.includes('deepseek-flash: unusable reply'))).toHaveLength(2);
  expect(rows.filter((r) => r.error === null)).toMatchObject([{ model: 'qwen3.7-plus' }]);
  expect(result.costMilliRp).toBe(rows.reduce((sum, r) => sum + Number(r.costMrp), 0));
});

test('with every model failing, the caller is told AI is unavailable', async () => {
  const { caller } = await setup();
  const qwen = scripted(() => new AiProviderError('HTTP 500', true));
  await expect(gateway({ qwen }).run(caller, 'assistant', ask())).rejects.toBeInstanceOf(
    AiUnavailableError,
  );
  await expect(gateway({}).run(caller, 'assistant', ask())).rejects.toBeInstanceOf(
    AiUnavailableError,
  );
});

test('a used-up limit stops the call before any model is asked', async () => {
  const { caller, p } = await setup();
  await setLimit(p.tenantId, 'user', p.ownerUserId, 0);
  const qwen = scripted(() => '{}');
  const error = await gateway({ qwen })
    .run(caller, 'assistant', ask())
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AiBudgetError);
  expect(error).toMatchObject({ scope: 'user', scopeId: p.ownerUserId });
  expect(qwen.calls).toHaveLength(0);
});

test('scans keep their share: questions stop while a scan still goes through', async () => {
  const { caller, p } = await setup();
  // Rp 100 a month; spend Rp 85 on questions, so only scans' Rp 20 share is left.
  await setLimit(p.tenantId, 'business', '', 100);
  await h.idb.db
    .insertInto('aiCalls')
    .values({
      id: uuidv7(),
      tenantId: p.tenantId,
      feature: 'assistant',
      model: 'qwen3.7-plus',
      status: 'settled',
      reservedMrp: '85000',
      costMrp: '85000',
      createdAt: String(h.clock.now()),
    })
    .execute();
  const qwen = scripted(() => '{}');
  const gemini = scripted(() => '{}');
  const g = gateway({ qwen, gemini });
  await expect(g.run(caller, 'assistant', ask())).rejects.toBeInstanceOf(AiBudgetError);
  expect((await g.run(caller, 'scan', ask())).model).toMatch(/^gemini/);
});

test('past 80% of a limit the feature uses its cheaper models', async () => {
  const { caller, p } = await setup();
  await setLimit(p.tenantId, 'feature', 'assistant', 10);
  await h.idb.db
    .insertInto('aiCalls')
    .values({
      id: uuidv7(),
      tenantId: p.tenantId,
      feature: 'assistant',
      model: 'qwen3.7-plus',
      status: 'settled',
      reservedMrp: '8500',
      costMrp: '8500',
      createdAt: String(h.clock.now()),
    })
    .execute();
  const qwen = scripted(() => '{}');
  expect((await gateway({ qwen }).run(caller, 'assistant', ask())).model).toBe('qwen3.7-flash');
});

test('calls at once cannot together pass a limit', async () => {
  const { caller, p } = await setup();
  // Each call reserves its worst case (500 tokens out of Qwen 3.7 Plus, Rp 12,8); Rp 20 fits one.
  await setLimit(p.tenantId, 'store', caller.storeId ?? '', 20);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slow: AiProvider = {
    async complete() {
      await gate;
      return { text: '{}', calls: [], tokens: { input: 10, cachedInput: 0, output: 10 } };
    },
  };
  const g = gateway({ qwen: slow });
  const runs = [1, 2, 3].map(() =>
    g.run(caller, 'assistant', ask()).then(
      () => 'ok',
      (e: unknown) => e,
    ),
  );
  // Let every reservation happen before any call returns.
  await new Promise((r) => setTimeout(r, 300));
  release();
  const outcomes = await Promise.all(runs);
  expect(outcomes.filter((o) => o === 'ok')).toHaveLength(1);
  expect(outcomes.filter((o) => o instanceof AiBudgetError)).toHaveLength(2);
});

test('another business’s spending never counts against this one', async () => {
  const a = await setup();
  const b = await setup();
  await setLimit(a.p.tenantId, 'business', '', 100);
  await h.idb.db
    .insertInto('aiCalls')
    .values({
      id: uuidv7(),
      tenantId: b.p.tenantId,
      feature: 'assistant',
      model: 'qwen3.7-plus',
      status: 'settled',
      reservedMrp: '0',
      costMrp: '900000000',
      createdAt: String(h.clock.now()),
    })
    .execute();
  const qwen = scripted(() => '{}');
  expect((await gateway({ qwen }).run(a.caller, 'router', ask())).model).toBe('qwen3.7-flash');
});

test('a streamed reply hands over its text; a failed model’s words are taken back first', async () => {
  const { caller } = await setup();
  const seen: string[] = [];
  const qwen: AiProvider = {
    complete: () => Promise.reject(new Error('a text reply streams')),
    stream(model, _call, _signal, onText) {
      // The first model writes a word, then breaks; the next one answers whole.
      if (model.id === 'deepseek-flash') {
        onText('Minggu');
        return Promise.reject(new AiProviderError('HTTP 503', true));
      }
      onText('Ada');
      onText('Ada 3.');
      return Promise.resolve({
        text: 'Ada 3.',
        calls: [],
        tokens: { input: 100, cachedInput: 0, output: 5 },
      });
    },
  };
  const result = await gateway({ qwen, deepseek: qwen }).run(
    caller,
    'assistant',
    ask((t) => t),
    {
      onText: (soFar) => seen.push(soFar),
    },
  );
  expect(result.value).toBe('Ada 3.');
  expect(seen).toStrictEqual(['Minggu', '', 'Ada', 'Ada 3.']);
});

test('a caller who stops waiting stops the call, and no other model is tried', async () => {
  const { caller, p } = await setup();
  const stop = new AbortController();
  const tried: string[] = [];
  const qwen: AiProvider = {
    complete: () => Promise.reject(new Error('a text reply streams')),
    stream(model, _call, signal) {
      tried.push(model.id);
      stop.abort();
      return Promise.reject(
        signal.aborted ? new AiProviderError('network: aborted', true) : new Error('not aborted'),
      );
    },
  };
  await expect(
    gateway({ qwen, deepseek: qwen }).run(
      caller,
      'assistant',
      ask((t) => t),
      {
        onText: () => undefined,
        signal: stop.signal,
      },
    ),
  ).rejects.toBeInstanceOf(AiAbortedError);
  expect(tried).toHaveLength(1);
  // What was spent is settled; the model is not marked down for it.
  expect((await calls(p.tenantId)).map((row) => row.status)).toStrictEqual(['settled']);
});

// A call cut off by a stop, a timeout or a dropped stream was still sent, and the provider bills what
// it read and what it wrote. Settling it at nothing let stopped calls run past a limit.
const longAsk = (parse = (t: string) => t) => ({
  system: '',
  // 3.000 characters ≈ 1.000 input tokens at the gateway's three characters a token.
  messages: [
    { role: 'user' as const, parts: [{ kind: 'text' as const, text: 'x'.repeat(3_000) }] },
  ],
  maxOutputTokens: 500,
  parse,
});

test('a stopped streamed call is settled at its prompt and the words written so far', async () => {
  const { caller, p } = await setup();
  const stop = new AbortController();
  const qwen: AiProvider = {
    complete: () => Promise.reject(new Error('a text reply streams')),
    stream(_model, _call, signal, onText) {
      onText('y'.repeat(300));
      stop.abort();
      return Promise.reject(
        signal.aborted ? new AiProviderError('network: aborted', true) : new Error('not aborted'),
      );
    },
  };
  await expect(
    gateway({ qwen }).run(caller, 'assistant', longAsk(), {
      onText: () => undefined,
      signal: stop.signal,
    }),
  ).rejects.toBeInstanceOf(AiAbortedError);
  // 1.000 in × $0.40/M + 100 out × $1.60/M = $0.00056 → Rp 8,96.
  expect(await calls(p.tenantId)).toMatchObject([{ status: 'settled', costMrp: '8960' }]);
});

test('a call stopped before any reply is settled at its prompt', async () => {
  const { caller, p } = await setup();
  const stop = new AbortController();
  const qwen: AiProvider = {
    complete(_model, _call, signal) {
      stop.abort();
      return Promise.reject(
        signal.aborted ? new AiProviderError('network: aborted', true) : new Error('not aborted'),
      );
    },
  };
  await expect(
    gateway({ qwen }).run(caller, 'assistant', longAsk(), { signal: stop.signal }),
  ).rejects.toBeInstanceOf(AiAbortedError);
  // 1.000 in × $0.40/M = $0.0004 → Rp 6,4.
  expect(await calls(p.tenantId)).toMatchObject([{ status: 'settled', costMrp: '6400' }]);
});

test('a refused call that wrote nothing costs nothing', async () => {
  const { caller, p } = await setup();
  const deepseek = scripted(() => new AiProviderError('HTTP 503', true));
  const qwen = scripted(() => 'ok');
  await gateway({ deepseek, qwen }).run(caller, 'assistant', longAsk());
  const rows = await calls(p.tenantId);
  expect(rows.filter((r) => r.status === 'failed')).toMatchObject([{ costMrp: '0' }]);
});

test('a silent streamed call hands over before its whole timeout; a writing one is waited for', async () => {
  const { caller } = await setup();
  const tried: string[] = [];
  const stuck: AiProvider = {
    complete: () => Promise.reject(new Error('a text reply streams')),
    stream(model, _call, signal, onText) {
      tried.push(model.id);
      if (model.id === 'deepseek-flash') {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new AiProviderError('network: aborted', true));
          });
        });
      }
      onText('Ada 3.');
      return Promise.resolve({
        text: 'Ada 3.',
        calls: [],
        tokens: { input: 100, cachedInput: 0, output: 5 },
      });
    },
  };
  const started = Date.now();
  const result = await gateway({ deepseek: stuck, gemini: stuck }).run(
    caller,
    'assistant',
    ask((t) => t),
    { onText: () => undefined },
  );
  expect(result.model).toBe('gemini-3.5-flash-lite');
  expect(tried).toStrictEqual(['deepseek-flash', 'gemini-3.5-flash-lite']);
  expect(Date.now() - started).toBeLessThan(AI_ROUTES.assistant.timeoutMs);
}, 15_000);

test('a tool call the caller refuses goes back answered, then the corrected one is taken', async () => {
  const { caller } = await setup();
  const seen: AiCall[] = [];
  const deepseek: AiProvider = {
    complete(_model, call) {
      seen.push(call);
      return Promise.resolve({
        text: '',
        calls: [{ id: `c${String(seen.length)}`, name: 'count', args: { n: seen.length } }],
        tokens: { input: 100, cachedInput: 0, output: 5 },
      });
    },
  };
  const tools = { list: [{ name: 'count', description: 'd', parameters: { type: 'object' } }] };
  const result = await gateway({ deepseek }).run(caller, 'assistant', {
    system: 'rules',
    messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hello' }] }],
    tools,
    maxOutputTokens: 500,
    parse: (_text, asked) => {
      if ((asked[0]?.args as { n: number }).n === 1) throw new Error('n must be 2');
      return asked;
    },
  });
  expect(result.value).toMatchObject([{ id: 'c2' }]);
  expect(seen[0]).toMatchObject({ tools, thinking: 'least' });
  expect(seen[1]?.messages.slice(1)).toMatchObject([
    { role: 'model', parts: [{ kind: 'toolCall', id: 'c1', name: 'count' }] },
    { role: 'user', parts: [{ kind: 'toolResult', id: 'c1', name: 'count' }] },
  ]);
});

test('an identity document is never sent on a free key', async () => {
  const { caller } = await setup();
  const free = scripted(() => '{"free":true}');
  const qwen = scripted(() => '{"paid":true}');
  const request = { ...ask(), paidOnly: true as const };
  const result = await gateway({ qwen }, { gemini: free }).run(caller, 'assistant', request);
  expect(result.value).toStrictEqual({ paid: true });
  // With no paid key there is no reading at all.
  await expect(
    gateway({}, { gemini: free }).run(caller, 'assistant', request),
  ).rejects.toBeInstanceOf(AiUnavailableError);
  expect(free.calls).toHaveLength(0);
});

test('a question goes to DeepSeek, then GLM, before any free key; a photo still goes free first', async () => {
  const { caller } = await setup();
  let down: readonly string[] = [];
  const answer = (id: string) => (down.includes(id) ? new AiProviderError('HTTP 402', true) : '{}');
  const paid = { deepseek: scripted(answer), glm: scripted(answer), qwen: scripted(answer) };
  const free = { gemini: scripted(answer) };
  const g = gateway(paid, free);
  const asked = async () => (await g.run(caller, 'assistant', ask())).model;
  expect(await asked()).toBe('deepseek-flash');
  down = ['deepseek-flash'];
  expect(await asked()).toBe('glm-5.3-flash');
  down = ['deepseek-flash', 'glm-5.3-flash'];
  expect(await asked()).toBe('gemini-3.5-flash-lite');
  // Every other feature keeps its free keys first.
  down = [];
  expect((await g.run(caller, 'scan', ask())).costMilliRp).toBe(0);
  // Pay and the like still never reach a free key.
  down = ['deepseek-flash', 'glm-5.3-flash'];
  free.gemini.calls.length = 0;
  const kept = await g.run(caller, 'assistant', { ...ask(), paidOnly: true });
  expect(kept.model).toBe('qwen3.7-plus');
  expect(free.gemini.calls).toHaveLength(0);
});

test('with no room left for a paid question a free key answers it; with none, the limit is said', async () => {
  const { caller, p } = await setup();
  // Rp 1 left is less than any paid call may cost.
  await setLimit(p.tenantId, 'user', p.ownerUserId, 1);
  const deepseek = scripted(() => '{}');
  const free = scripted(() => '{"free":true}');
  const result = await gateway({ deepseek }, { gemini: free }).run(caller, 'assistant', ask());
  expect(result).toMatchObject({ value: { free: true }, costMilliRp: 0 });
  expect(deepseek.calls).toHaveLength(0);
  await expect(gateway({ deepseek }).run(caller, 'assistant', ask())).rejects.toBeInstanceOf(
    AiBudgetError,
  );
});
