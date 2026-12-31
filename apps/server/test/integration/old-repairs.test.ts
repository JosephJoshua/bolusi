// Old servisan loaded once from the system before Bolusi (docs/production.md, "Old servisan"), over
// real Postgres: what the weekly check and the warning of fewer servisan learn from them, who finds an
// old nota, and that they reach nothing else. The shop and everything in it is made up.
import { storeDayOf } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { importOldRepairs } from '../../src/cli/import-old-repairs.js';
import { readMissedRepairs } from '../../src/missed-repairs/service.js';
import { END, madeUpYear, type MadeUpOp } from '../../src/unusual/made-up-shop.js';
import { lookOver } from '../../src/unusual/read.js';
import { makeIdentityHarness, provision, type IdentityHarness } from '../helpers/identity-app.js';
import { writeLog } from '../helpers/made-up-log.js';
import {
  askIn,
  askShop,
  scriptedAi,
  seedServisan,
  toolResults,
  type ScriptedAi,
} from './ai/asking.js';

const DAY = 86_400_000;
/** The stores moved to Bolusi two weeks before the week looked at ended. */
const MOVED = END - 14 * DAY;
const UNTIL = storeDayOf(MOVED);

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(END + 9 * 3_600_000);
  shop = await askShop(h);
  await h.idb.db
    .insertInto('phoneModels')
    .values(
      (
        [
          ['Samsung', 'Galaxy A15'],
          ['Samsung', 'Galaxy A55'],
          ['Apple', 'iPhone 11'],
          ['Xiaomi', 'Redmi Note 13'],
          ['Vivo', 'Y21'],
          ['Oppo', 'A58'],
        ] as const
      ).map(([brand, name], at) => ({
        id: 900_000 + at,
        brand,
        name,
        kind: 'phone',
        pagePath: `made_up-${String(900_000 + at)}.php`,
        revision: String(900_000 + at),
        createdAt: '1',
        updatedAt: '1',
      })),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
});
afterEach(async () => {
  await h.close();
});

const OLD_WORDS: Readonly<Record<string, string>> = {
  screen: 'LAYAR',
  battery: 'BATT',
  chargingPort: 'TCAS',
  software: 'SOFTWARE',
};
interface Opened {
  readonly device: { readonly brand: string; readonly model: string };
  readonly quoteLines: readonly { readonly amount: number }[];
  readonly repairTypes: readonly { readonly item: string }[];
}

/** A made-up servisan taken in, as a line of the old system's file. */
const oldLine = (op: MadeUpOp, at: number): string => {
  const { device, quoteLines, repairTypes } = op.payload as unknown as Opened;
  return JSON.stringify({
    number: String(at + 1),
    enteredAt: Math.round(op.at),
    returnedAt: Math.round(op.at) + DAY,
    status: 'Jadi (Sudah diambil)',
    customerName: `PELANGGAN ${String(at + 1)}`,
    phone: `0812${String(at).padStart(8, '0')}`,
    device: `${device.brand} ${device.model}`.toUpperCase(),
    repair: `GANTI ${repairTypes.map((one) => OLD_WORDS[one.item]).join('+ ')}`,
    condition: '',
    note: '',
    technician: 'Tono',
    takenBy: 'Sari',
    price: quoteLines[0]!.amount,
    downPayment: 0,
    parts: [{ name: 'LCD', cost: 100_000 }],
  });
};

const load = (storeName: string, text: string, save = true, tenantId = shop.tenantId) => {
  const said: string[] = [];
  return importOldRepairs(
    h.idb.forTenant,
    { tenantId, storeName, file: { text, until: UNTIL }, save },
    (line) => said.push(line),
  ).then(() => said);
};
const saved = async (): Promise<number> =>
  Number(
    (
      await h.idb.db
        .selectFrom('oldRepairs')
        .select((eb) => eb.fn.countAll().as('count'))
        .executeTakeFirstOrThrow()
    ).count,
  );

/** A year at two stores: the old system until they moved, Bolusi since. `change` plants a problem. */
async function openYear(change: (op: MadeUpOp) => readonly MadeUpOp[] = (op) => [op]) {
  const all = madeUpYear(5, change, [
    { id: shop.storeA, daily: 20, people: [shop.manager] },
    { id: shop.storeB, daily: 12, people: [shop.owner] },
  ]).map((op) =>
    op.type === 'repair.ticket_opened'
      ? {
          ...op,
          payload: {
            ...op.payload,
            repairTypes: (op.payload as unknown as Opened).repairTypes.map((one) => ({
              ...one,
              item: one.item === 'charging_port' ? 'chargingPort' : one.item,
            })),
          },
        }
      : op,
  );
  await writeLog(
    h,
    { tenantId: shop.tenantId, deviceId: shop.device.deviceId },
    all.filter((op) => op.at >= MOVED),
  );
  for (const [storeId, name] of [
    [shop.storeA, 'Sorong Kota'],
    [shop.storeB, 'Sentani'],
  ] as const) {
    const old = all.filter(
      (op) => op.at < MOVED && op.storeId === storeId && op.type === 'repair.ticket_opened',
    );
    await load(name, old.map(oldLine).join('\n'));
  }
}
const start = (storeId: string) =>
  seedServisan(h, {
    tenantId: shop.tenantId,
    storeId,
    by: shop.owner,
    number: 'S1',
    customer: 'Yosef',
    createdAt: END - DAY,
  });
const look = () => lookOver(h.idb.forTenant, shop.tenantId, END);

describe('the weekly check of stores two weeks on Bolusi', () => {
  test('finds nothing by itself in a quiet week, and nothing at all before a store starts', async () => {
    await openYear();
    // No servisan in Bolusi yet: what stopped in the old system is no silence.
    expect(await look()).toBeNull();
    await start(shop.storeA);
    await start(shop.storeB);
    const found = await look();
    expect(found?.withOld).toBe(true);
    // Every field the old system did not have is new, and none of it is news.
    expect(found?.cases).toEqual([]);
  }, 60_000);

  test('finds far fewer servisan and lower prices than the old system had', async () => {
    await openYear((op) => {
      if (op.type !== 'repair.ticket_opened' || op.at < END - 7 * DAY) return [op];
      if (op.storeId === shop.storeB) return Math.round(op.at) % 5 === 0 ? [op] : [];
      const { quoteLines } = op.payload as unknown as Opened;
      const cheaper = [{ ...quoteLines[0], amount: Math.round(quoteLines[0]!.amount * 0.6) }];
      return [{ ...op, payload: { ...op.payload, quoteLines: cheaper } }];
    });
    await start(shop.storeA);
    await start(shop.storeB);
    const cases = (await look())!.cases;
    const kinds = cases.map(({ kind, whom, what, type }) => ({
      kind,
      type,
      what,
      store: whom.storeId,
    }));
    const type = 'repair.ticket_opened';
    expect(kinds).toContainEqual({ kind: 'volume', type, what: ['fewer'], store: shop.storeB });
    const cheaper = cases.find((one) => one.kind === 'level' && one.whom.storeId === shop.storeA);
    expect(cheaper?.what).toEqual(['quoteLines[].amount', 'lower']);
    // Behind it are Bolusi's own records alone, which the owner can open.
    expect(cheaper?.ids.length).toBeGreaterThan(20);
    expect(cases.flatMap((one) => one.ids).filter((id) => id.startsWith('old:'))).toEqual([]);
  }, 60_000);
});

const few = (from: number, count: number, over: object = {}): string =>
  Array.from({ length: count }, (_, at) =>
    JSON.stringify({
      ...(JSON.parse(
        oldLine(
          {
            type: '',
            storeId: '',
            userId: '',
            entityId: '',
            at: from + at * (DAY / 4),
            payload: {
              device: { brand: 'Vivo', model: 'Y21' },
              quoteLines: [{ amount: 300_000 }],
              repairTypes: [{ item: 'screen' }],
            },
          },
          at,
        ),
      ) as object),
      ...over,
    }),
  ).join('\n');

test('fewer servisan than usual is known from the first week, without the ones entered twice', async () => {
  await load('Sorong Kota', few(END - 70 * DAY, 56 * 4));
  const fewer = () =>
    h.idb.forTenant(shop.tenantId, async (db) => (await readMissedRepairs(db, END)).fewer);
  expect(await fewer()).toEqual([]);
  await start(shop.storeA);
  expect(await fewer()).toMatchObject([{ storeId: shop.storeA, count: 1 }]);
  const twice = { status: 'Tidak jadi (Belum diambil)', note: 'KETAMBAH 2X' };
  await load('Sorong Kota', few(END - 70 * DAY, 56 * 4, twice));
  expect(await fewer()).toEqual([]);
});

describe('loading a file', () => {
  test('saves only when asked, replaces what was there, and touches nothing else', async () => {
    const others = async () =>
      Promise.all(
        (['operations', 'repairTickets', 'repairCustomers', 'moneyEntries'] as const).map(
          async (table) =>
            Number(
              (
                await h.idb.db
                  .selectFrom(table)
                  .select((eb) => eb.fn.countAll().as('count'))
                  .executeTakeFirstOrThrow()
              ).count,
            ),
        ),
      );
    const before = await others();
    const said = await load('Sorong Kota', few(MOVED - 10 * DAY, 8), false);
    expect(await saved()).toBe(0);
    expect(said.join('\n')).toContain('prices that can be compared: 8 (100%)');
    // It is read on a screen, or by a model: no customer is in it.
    expect(said.join('\n')).not.toMatch(/PELANGGAN|0812/);

    await load('Sorong Kota', few(MOVED - 10 * DAY, 8));
    await load('Sentani', few(MOVED - 10 * DAY, 3));
    await load('Sorong Kota', few(MOVED - 10 * DAY, 5));
    expect(await saved()).toBe(8);
    await expect(load('Sorong Kota', `${few(MOVED - 10 * DAY, 2)}\n{}`)).rejects.toThrow('line 3');
    await expect(load('Sorong', few(MOVED - DAY, 1))).rejects.toThrow('0 open stores');
    expect(await saved()).toBe(8);
    expect(await others()).toEqual(before);

    await importOldRepairs(
      h.idb.forTenant,
      { tenantId: shop.tenantId, storeName: 'Sorong Kota', file: null, save: true },
      () => undefined,
    );
    expect(await saved()).toBe(3);
  });

  test("never reaches another business's store", async () => {
    const other = await provision(h, {
      tenantName: 'Lain',
      storeNames: ['Toko Lain'],
      ownerName: 'Lain',
      ownerLogin: 'lain',
    });
    await expect(load('Toko Lain', few(MOVED - DAY, 1))).rejects.toThrow('0 open stores');
    await load('Sorong Kota', few(MOVED - 10 * DAY, 4));
    const seen = await h.idb.forTenant(other.tenantId, (db) =>
      db.selectFrom('oldRepairs').select('number').execute(),
    );
    expect(seen).toEqual([]);
  });
});

interface Found {
  readonly found: number;
  readonly hint?: string;
  readonly beforeBolusi?: { readonly found: number; readonly rows: Record<string, unknown>[] };
}
const ask = async (userId: string, args: object): Promise<Found> => {
  model.script.push([['find_repairs', args]]);
  const { status } = await askIn(h, shop.device.token, userId, 'x');
  expect(status).toBe(200);
  return toolResults(model.calls.at(-1)!).at(-1) as Found;
};

test('Tanya AI finds an old nota for who reads that store, with no customer name or number', async () => {
  await load('Sorong Kota', few(MOVED - 40 * DAY, 12, { note: 'kata PELANGGAN 0812-3456-7890' }));
  await load('Sentani', few(MOVED - 40 * DAY, 12));
  const read = await ask(shop.owner, { words: '7', storeIds: [shop.storeA], written: true });
  expect(read).toMatchObject({ found: 0 });
  expect(read.hint).toBeUndefined();
  expect(read.beforeBolusi?.rows[0]).toMatchObject({
    number: '7',
    store: 'Sorong Kota',
    price: 300_000,
    receivedFromCustomer: storeDayOf(MOVED - 40 * DAY + 6 * (DAY / 4)),
  });
  const sent = JSON.stringify(model.calls.at(-1)!.messages);
  expect(sent).not.toMatch(/PELANGGAN 7|0812-3456-7890/);

  // A Manajer of one store finds nothing of the other, nor does a question about work in the shop.
  const theirs = await ask(shop.manager, { words: 'vivo' });
  expect(new Set(theirs.beforeBolusi?.rows.map((row) => row['store']))).toEqual(
    new Set(['Sorong Kota']),
  );
  expect((await ask(shop.owner, { words: 'vivo', state: 'in_shop' })).beforeBolusi).toBeUndefined();
});
