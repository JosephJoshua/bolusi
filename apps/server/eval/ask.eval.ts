// Asks Tanya AI real questions with the real models and checks each answer against what the seeded
// business holds (docs/ai.md, "Measuring the answers"). Prints a line per question: right or not,
// seconds to the first word and to the end, and what it cost.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from 'vitest';

import type { AskEvent, AskRes } from '@bolusi/schemas';

import { CircuitBreakers } from '../src/ai/breaker.js';
import { createAiGateway } from '../src/ai/gateway.js';
import { AI_MODELS, AI_ROUTES, type AiModelId, type AiRoute } from '../src/ai/models.js';
import { geminiProvider, openAiFormatProvider, type AiProviders } from '../src/ai/providers.js';
import { uuidv7 } from '../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  type IdentityHarness,
} from '../test/helpers/identity-app.js';
import { candidate } from './candidates.js';
import { FRESH_QUESTIONS } from './fresh.js';
import { clockWithoutLostTime, patient, withLostTime, type Try } from './patient.js';
import { FILE_QUESTIONS, fileOf } from './files.js';
import { PHOTO_QUESTIONS, photoOf } from './photos.js';
import { QUESTIONS, SAVE, TAP, type Question } from './questions.js';
import { SHOP_QUESTIONS } from './shop-questions.js';
import { seedShopRecords } from './shop-records.js';
import { FRESH_SHOP, SHOP, seedWorld } from './world.js';

const RP_PER_USD = 17_000;
/** Questions asked at the same time. */
const AT_ONCE = Number(process.env['AI_EVAL_AT_ONCE'] ?? 8);

const env = (...names: string[]): string | undefined =>
  names.map((name) => process.env[name]).find((value) => value !== undefined && value !== '');
const gemini = env('AI_GEMINI_API_KEY', 'GEMINI_API_KEY');
const deepseek = env('AI_DEEPSEEK_API_KEY', 'DEEPSEEK_API_KEY');
const qwen = env('AI_QWEN_API_KEY');
const keyed: AiProviders = {
  ...(gemini === undefined ? {} : { gemini: geminiProvider(gemini) }),
  ...(deepseek === undefined
    ? {}
    : { deepseek: openAiFormatProvider('https://api.deepseek.com', deepseek) }),
  ...(qwen === undefined
    ? {}
    : {
        qwen: openAiFormatProvider('https://dashscope-intl.aliyuncs.com/compatible-mode/v1', qwen),
      }),
};

/** `AI_EVAL_MODEL=gemini-3.8-flash` judges that model alone, waiting out a busy provider; `AI_EVAL_ONLY=stok` picks questions. */
const only = process.env['AI_EVAL_ONLY'];
/**
 * `AI_EVAL_SET=fresh` asks another shop's questions, never tuned against: the honest score; `shop`
 * asks about bank money, outside repairs, THR, hours and more, in the first shop with those added.
 */
const set = process.env['AI_EVAL_SET'];
const fresh = set === 'fresh';
const questions = fresh
  ? FRESH_QUESTIONS
  : set === 'shop'
    ? SHOP_QUESTIONS
    : [...QUESTIONS, ...PHOTO_QUESTIONS, ...FILE_QUESTIONS];
const first = process.env['AI_EVAL_MODEL'] as AiModelId | undefined;
const tries: Try[] = [];
const outside = first === undefined ? null : candidate(first);
if (first !== undefined) {
  if (outside !== null) Object.assign(AI_MODELS, { [first]: outside.model });
  if (!(first in AI_MODELS)) throw new Error(`no such model: ${first}`);
  (AI_ROUTES as { assistant: AiRoute }).assistant = {
    models: [first],
    economy: [first],
    timeoutMs: 900_000,
  };
  Date.now = clockWithoutLostTime();
}
const providers: AiProviders =
  first === undefined
    ? keyed
    : Object.fromEntries(
        Object.entries(
          outside === null ? keyed : { [outside.model.provider]: outside.provider },
        ).map(([id, provider]) => [id, patient(provider, tries)]),
      );

interface Asked {
  readonly id: string;
  readonly question: string;
  readonly ok: boolean;
  readonly why: string;
  readonly firstWordS: number | null;
  readonly totalS: number;
  readonly res: AskRes | null;
  readonly steps: readonly unknown[];
}

interface Reply {
  readonly res: AskRes | null;
  readonly firstWordS: number | null;
  readonly totalS: number;
  readonly steps: unknown[];
  readonly error?: string;
}

async function askOnce(
  h: IdentityHarness,
  token: string,
  userId: string,
  question: string,
  conversationId: string | undefined,
  sent: Pick<Question, 'photo' | 'file'>,
): Promise<Reply> {
  return withLostTime((lostMs) => read(h, token, userId, question, conversationId, sent, lostMs));
}

async function read(
  h: IdentityHarness,
  token: string,
  userId: string,
  question: string,
  conversationId: string | undefined,
  sent: Pick<Question, 'photo' | 'file'>,
  lostMs: () => number,
): Promise<Reply> {
  const started = performance.now();
  const response = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify({
      question,
      ...(conversationId === undefined ? {} : { conversationId }),
      ...(sent.photo === undefined ? {} : { photos: [photoOf(sent.photo)] }),
      ...(sent.file === undefined ? {} : { files: [fileOf(sent.file)] }),
    }),
  });
  const seconds = () => (performance.now() - started - lostMs()) / 1000;
  if (response.status !== 200) {
    return {
      res: null,
      firstWordS: null,
      totalS: seconds(),
      steps: [],
      error: await response.text(),
    };
  }
  let firstWordS: number | null = null;
  let res: AskRes | null = null;
  let error: string | undefined;
  const steps: unknown[] = [];
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.startsWith('data:')) continue;
      const event = JSON.parse(line.slice(5)) as AskEvent;
      if (event.type === 'text' && event.text !== '') firstWordS ??= seconds();
      if (event.type === 'step') steps.push(event.step);
      if (event.type === 'done') res = event.res;
      if (event.type === 'error') error = event.error.code;
    }
  }
  return { res, firstWordS, totalS: seconds(), steps, ...(error === undefined ? {} : { error }) };
}

test('Tanya AI answers the shop’s questions', async () => {
  const kept = mkdtempSync(path.join(os.tmpdir(), 'ai-eval-'));
  process.env['MEDIA_STORAGE_DIR'] = kept;
  const h = await makeIdentityHarness({
    deps: (clock) => {
      const deps = {
        providers,
        rpPerUsd: RP_PER_USD,
        now: () => clock.now(),
        newId: () => uuidv7(clock.now()),
      };
      // The database is the harness's own, made after its deps: read when the first call is made.
      return {
        ai: createAiGateway({
          ...deps,
          // The harness's clock stands still; a model that failed is tried again in real time.
          breakers: new CircuitBreakers(() => performance.now()),
          forTenant: (tenantId, run) => h.idb.forTenant(tenantId, run),
        }),
      };
    },
  });
  try {
    const world = await seedWorld(h, fresh ? FRESH_SHOP : SHOP);
    if (set === 'shop') {
      const [first, second] = SHOP.technicians[0]!;
      const item = 'LCD Samsung A55';
      await seedShopRecords(h.idb.db, {
        tenantId: world.tenantId,
        stores: [world.storeIds[0]!, world.storeIds[1]!],
        storeNames: [SHOP.stores[0]!, SHOP.stores[1]!],
        owner: world.owner,
        staff: [first, second].map(
          (name) => [...world.users].find(([, known]) => known === name)![0],
        ) as [string, string],
        item: { id: world.items.get(item)!, name: item },
        now: SHOP.now,
      });
    }
    await h.idb.db
      .insertInto('aiLimits')
      .values({
        tenantId: world.tenantId,
        scope: 'business',
        scopeId: world.tenantId,
        monthlyRp: '100000000',
        updatedBy: world.owner,
        updatedAt: '0',
      })
      .execute();
    const asked: Asked[] = [];
    const wanted = questions.filter(
      (one) => only === undefined || only.split(',').some((part) => one.id.includes(part)),
    );
    const askAll = async (waiting: Question[]) => {
      for (let one = waiting.shift(); one !== undefined; one = waiting.shift()) {
        const person = one.as === 'manager' ? world.manager : world.owner;
        if (one.knows !== undefined) {
          await h.idb.db.deleteFrom('aiMemories').execute();
          for (const { text, shared = false, topic = null } of one.knows) {
            await h.idb.db
              .insertInto('aiMemories')
              .values({
                id: uuidv7(h.clock.now()),
                tenantId: world.tenantId,
                userId: person,
                text,
                shared,
                proposed: false,
                topic,
                times: topic === null ? null : 4,
                until: topic === null ? null : '2027-02-01',
                createdAt: String(h.clock.now()),
              })
              .execute();
          }
        }
        let conversationId: string | undefined;
        let last: Awaited<ReturnType<typeof askOnce>> | undefined;
        const turns = typeof one.ask === 'string' ? [one.ask] : one.ask;
        for (const [at, turn] of turns.entries()) {
          if (turn === SAVE) {
            const draft = last?.res?.drafts?.[0];
            if (draft?.kind !== 'money.cost' || last?.res?.turnId === undefined) continue;
            await h.idb.db
              .insertInto('moneyEntries')
              .values({
                id: last.res.turnId,
                tenantId: world.tenantId,
                storeId: world.storeIds[0]!,
                kind: 'cash_moved',
                amount: String(draft.amountRp),
                reason: draft.reason,
                createdAt: String(h.clock.now()),
                createdBy: person,
              })
              .execute();
            continue;
          }
          // TAP: the first choice of the question it asked back.
          const question =
            turn === TAP ? (last?.res?.choices?.[0]?.label ?? '(nothing asked back)') : turn;
          const sent = at === 0 ? one : {};
          last = await askOnce(h, world.token, person, question, conversationId, sent);
          conversationId = last.res?.conversationId;
        }
        const why =
          last!.res === null ? `failed: ${last!.error ?? ''}` : (one.check(last!.res, world) ?? '');
        asked.push({
          id: one.id,
          question: turns.join(' → '),
          ok: why === '',
          why,
          firstWordS: last!.firstWordS,
          totalS: last!.totalS,
          res: last!.res,
          steps: last!.steps,
        });
      }
    };
    const sharing = wanted.filter((one) => one.knows === undefined);
    await Promise.all(Array.from({ length: AT_ONCE }, () => askAll(sharing)));
    await askAll(wanted.filter((one) => one.knows !== undefined));
    const calls = await h.idb.db
      .selectFrom('aiCalls')
      .select([
        'model',
        'listMrp',
        'inputTokens',
        'cachedTokens',
        'outputTokens',
        'error',
        'latencyMs',
      ])
      .execute();
    asked.sort(
      (a, b) =>
        questions.findIndex((q) => q.id === a.id) - questions.findIndex((q) => q.id === b.id),
    );
    const median = (values: number[]) =>
      values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const rupiah = calls.reduce((sum, call) => sum + Number(call.listMrp), 0) / 1000;
    const lines = asked.map(
      (one) =>
        `${one.ok ? 'ok  ' : 'MISS'} ${one.id.padEnd(22)} ${(one.firstWordS ?? 0).toFixed(1)}s ${one.totalS.toFixed(1)}s  ${one.question}\n       ${(one.res?.answer ?? '(none)').replace(/\n/g, '\n       ')}${one.ok ? '' : `\n     ! ${one.why}`}`,
    );
    const summary = `${String(asked.filter((one) => one.ok).length)}/${String(asked.length)} right, first word ${median(asked.flatMap((one) => (one.firstWordS === null ? [] : [one.firstWordS]))).toFixed(1)}s, whole answer ${median(asked.map((one) => one.totalS)).toFixed(1)}s (medians), Rp ${(rupiah / asked.length).toFixed(0)} a question over ${String(calls.length)} calls${first === undefined ? '' : `; ${String(tries.filter((one) => one.error !== null).length)} of ${String(tries.length)} tries refused or silent`}`;
    console.log(`${lines.join('\n')}\n\n${summary}`);
    writeFileSync(
      process.env['AI_EVAL_OUT'] ?? '/tmp/ai-eval.json',
      JSON.stringify({ summary, asked, calls, tries }, null, 1),
    );
    expect(asked.length).toBeGreaterThan(0);
  } finally {
    await h.close();
    rmSync(kept, { recursive: true, force: true });
  }
});
