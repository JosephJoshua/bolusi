// Perkiraan uang as Tanya AI reads it (docs/ai.md, "Perkiraan uang"): the page's own count, what one
// more payment would do to it, and only for whoever keeps the books.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AskRes } from '@bolusi/schemas';

import { uuidv7 } from '../../../src/uuidv7.js';
import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { askShop, NOV30, scriptedAi, toolResults, type ScriptedAi } from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
const DAY = 86_400_000;

beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  // Eight weeks of 1.000.000 a day coming in at the counter and 900.000 going out again.
  const { storeA: storeId, tenantId } = shop;
  let n = 0;
  const id = () => uuidv7(NOV30 - 90 * DAY + (n += 1));
  for (let back = 60; back >= 1; back -= 1) {
    for (const [amount, other] of [
      [1_000_000, 'service_revenue'],
      [-900_000, 'expense'],
    ] as const) {
      const entryId = id();
      const side = (value: number) => ({
        debit: String(Math.max(0, value)),
        credit: String(Math.max(0, -value)),
      });
      await h.idb.db
        .insertInto('moneyLines')
        .values(
          [
            { account: 'cash', ...side(amount) },
            { account: other, ...side(-amount) },
          ].map((line) => ({
            id: id(),
            tenantId,
            storeId,
            entryId,
            at: String(NOV30 - back * DAY),
            ...line,
          })),
        )
        .execute();
    }
  }
});
afterEach(async () => {
  await h.close();
});

interface Told {
  readonly error?: string;
  readonly enough?: boolean;
  readonly moneyNowRp?: number;
  readonly ifTheyPay?: { readonly enough: boolean; readonly missingThatDayRp?: number };
}

async function asks(
  args: object,
  userId = shop.owner,
): Promise<{ readonly told: Told; readonly body: AskRes }> {
  model.script.push([['cash_forecast', args]], 'Uang diperkirakan cukup.');
  const before = model.calls.length;
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${shop.device.token}`,
      ...(await asPerson(h, shop.device.token, userId)),
    },
    body: JSON.stringify({ question: 'Uang cukup?', app: 'phone' }),
  });
  expect(res.status).toBe(200);
  return {
    told: toolResults(model.calls[before + 1]!)[0] as Told,
    body: (await res.json()) as AskRes,
  };
}

test('an owner is told whether the money is enough, and what one more payment would do', async () => {
  const { told, body } = await asks({ payRp: 20_000_000 });
  expect(told.enough).toBe(true);
  expect(told.moneyNowRp).toBeGreaterThan(0);
  // More than there is: the same page with that payment on it runs short.
  expect(told.ifTheyPay).toMatchObject({ enough: false });
  expect(told.ifTheyPay!.missingThatDayRp).toBeGreaterThanOrEqual(20_000_000 - told.moneyNowRp!);
  // The answer opens the page it was read from, whether or not it names it.
  expect(body.sources).toMatchObject([{ kind: 'screen', screen: 'ahead' }]);
});

test('a day already gone, or past the forecast, is refused', async () => {
  expect((await asks({ payRp: 1_000, payOn: '2026-11-01' })).told.error).toMatch(/payOn/);
  expect((await asks({ payRp: 1_000, payOn: '2027-03-01' })).told.error).toMatch(/payOn/);
});

test('a Manajer, who does not keep the books, is told nothing of it', async () => {
  const { told, body } = await asks({}, shop.manager);
  expect(told).toEqual({ error: expect.stringContaining('owner') });
  expect(body.sources).toEqual([]);
});
