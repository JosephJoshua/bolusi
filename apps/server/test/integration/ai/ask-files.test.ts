// Files sent with a question (docs/ai.md, "Files in a question"): read once, on a paid key only,
// kept for the person who sent them alone, and their prices held against what they may see.
import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ASK_FILE_MAX_BYTES } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AiRequest } from '../../../src/ai/gateway.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  toolResults,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

const DAY = 86_400_000;

let h: IdentityHarness;
let model: ScriptedAi;
let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ask-files-'));
  process.env['MEDIA_STORAGE_DIR'] = dir;
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
});
afterEach(async () => {
  await h.close();
  delete process.env['MEDIA_STORAGE_DIR'];
  await fs.rm(dir, { recursive: true, force: true });
});

const sample = (name: string) => ({
  name,
  data: readFileSync(new URL(`../../fixtures/files/${name}`, import.meta.url)).toString('base64'),
});
const LIST = sample('price-list.xlsx');
const csv = (text: string) => ({ name: 'daftar.csv', data: Buffer.from(text).toString('base64') });

const ask = (
  token: string,
  userId: string,
  files?: readonly { readonly name: string; readonly data: string }[],
  conversationId?: string,
  question = 'Mana yang naik?',
) => askIn(h, token, userId, question, conversationId, false, undefined, files);

const wordsSent = (request: AiRequest<unknown>) =>
  request.messages
    .flatMap(({ parts }) => parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])))
    .join('\n');
/** What the model calls the first file it was sent. */
const refIn = (request: AiRequest<unknown>) => /FILE (F-\w+)/.exec(wordsSent(request))![1]!;
const toolsOf = (request: AiRequest<unknown>) => request.tools!.list.map(({ name }) => name);
const kept = async () =>
  (await fs.readdir(dir, { recursive: true, withFileTypes: true })).filter((one) => one.isFile());

/** Asks about the file, then lets the model use a tool on it by its name. */
async function askWith(
  token: string,
  userId: string,
  file: { readonly name: string; readonly data: string },
  name: string,
  args: object,
) {
  const first = await ask(token, userId, [file]);
  const ref = refIn(model.calls.at(-1)!);
  model.script.push([[name, { file: ref, ...args }]]);
  const next = await ask(token, userId, undefined, first.body.conversationId, 'Bandingkan');
  return { result: toolResults(model.calls.at(-1)!).at(-1) as never as Told, body: next.body };
}
interface Told {
  readonly error?: string;
  readonly surelyOurs: { readonly higher: number; readonly lower: number; readonly same: number };
  readonly maybeOurs: number;
  readonly oursWithoutAPrice: number;
  readonly notOurs: number;
  readonly found: number;
  readonly listed?: number;
  readonly rows: readonly Record<string, unknown>[];
}
const PRICES = { nameColumns: [2, 3], priceColumn: 4, against: 'bought' };

/** An item of the business, delivered at these prices. */
async function goods(
  at: { readonly tenantId: string; readonly owner: string },
  name: string,
  deliveries: readonly {
    readonly storeId: string;
    readonly rp: number;
    readonly daysAgo: number;
    readonly voided?: true;
    readonly useKind?: string;
  }[],
) {
  const { tenantId, owner: userId } = at;
  const itemId = uuidv7();
  const stamp = String(NOV30 - 90 * DAY);
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId,
      name,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: stamp,
      createdBy: userId,
      updatedAt: stamp,
      updatedBy: userId,
    })
    .execute();
  for (const { storeId, rp, daysAgo, voided, useKind = 'purchase_receipt' } of deliveries) {
    const movementId = uuidv7();
    const useId = uuidv7();
    const when = String(NOV30 - daysAgo * DAY);
    const moved = { tenantId, storeId, itemId, qty: 5, at: when, userId, useKind, useId };
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({ ...moved, id: movementId, kind: 'received' })
      .execute();
    await h.idb.db
      .insertInto('inventoryCosts')
      .values({ movementId, tenantId, storeId, itemId, unitCost: String(rp), userId, at: when })
      .execute();
    if (voided === true) {
      await h.idb.db
        .insertInto('inventoryMovements')
        .values({ ...moved, id: uuidv7(), kind: 'reversed', qty: -5 })
        .execute();
    }
  }
  return itemId;
}

test('a file is read with its question on a paid key, and again by a follow-up', async () => {
  const { owner, device } = await askShop(h);
  const { status, body } = await ask(device.token, owner, [LIST]);
  expect(status).toBe(200);
  const [first] = model.calls;
  expect(first!.paidOnly).toBe(true);
  expect(wordsSent(first!)).toContain('5: 1 | LCD Samsung A14 | OEM | 185000');
  expect(toolsOf(first!)).toContain('compare_prices');

  const next = await ask(device.token, owner, undefined, body.conversationId, 'yang termurah?');
  expect(next.status).toBe(200);
  const again = model.calls.at(-1)!;
  expect(again.paidOnly).toBe(true);
  expect(refIn(again)).toBe(refIn(first!));
  expect(wordsSent(again)).toContain('LCD Samsung A14');

  const opened = (await conversations(h, device.token, owner, `/${body.conversationId!}`))
    .body as Conversation;
  expect(opened.turns.map((turn) => turn.files)).toEqual([
    [expect.objectContaining({ name: 'price-list.xlsx', kind: 'sheet' })],
    undefined,
  ]);

  // Without a file its tools are not offered.
  await askIn(h, device.token, owner, 'Berapa penjualan hari ini?');
  expect(toolsOf(model.calls.at(-1)!)).not.toContain('compare_prices');
});

test('the person is told of the file by its own name', async () => {
  const { owner, device } = await askShop(h);
  const { body } = await ask(device.token, owner, [LIST]);
  const ref = refIn(model.calls.at(-1)!);
  model.script.push(`Di daftar itu (${ref}) ada 4 LCD. ${ref} tidak memuat baterai.`);
  const next = await ask(device.token, owner, undefined, body.conversationId, 'Ada baterai?');
  expect(next.body.answer).toBe('Di daftar itu ada 4 LCD. price-list.xlsx tidak memuat baterai.');
});

test('a scan goes as a picture, and its figures are not held to the results', async () => {
  const { owner, device } = await askShop(h);
  model.script.push('LCD A14 Rp 185.000.');
  const { body } = await ask(device.token, owner, [sample('scan.pdf')]);
  expect(body.answer).toContain('185.000');
  expect(model.calls).toHaveLength(1);
  const images = model.calls[0]!.messages.flatMap(({ parts }) =>
    parts.filter((part) => part.kind === 'image'),
  );
  expect(images).toHaveLength(1);
});

test('prices are held against the last delivery that stands, in the stores the person may see', async () => {
  const shop = await askShop(h);
  const { owner, device, storeA, storeB } = shop;
  await goods(shop, 'LCD Samsung A14 OEM', [
    { storeId: storeA, rp: 150_000, daysAgo: 40 },
    { storeId: storeB, rp: 170_000, daysAgo: 9 },
    { storeId: storeA, rp: 999_000, daysAgo: 5, voided: true },
    { storeId: storeA, rp: 160_000, daysAgo: 2, useKind: 'transfer_arrival' },
    { storeId: storeB, rp: 120_000, daysAgo: 1, useKind: 'return_replacement' },
    { storeId: storeB, rp: 120_000, daysAgo: 1, useKind: 'return_refused' },
  ]);
  await goods(shop, 'LCD iPhone 11 Original', [{ storeId: storeA, rp: 700_000, daysAgo: 3 }]);
  await goods(shop, 'LCD Oppo A58', [{ storeId: storeA, rp: 1, daysAgo: 3 }]);

  const { result, body } = await askWith(device.token, owner, LIST, 'compare_prices', {
    ...PRICES,
    part: 1,
  });
  expect(result).toMatchObject({
    surelyOurs: { higher: 1, lower: 1, same: 0 },
    maybeOurs: 0,
    notOurs: 1,
    found: 2,
  });
  expect(result.rows[0]).toMatchObject({
    ours: 'LCD Samsung A14 OEM',
    fileRp: 185_000,
    lastBoughtRp: 170_000,
    differenceRp: 15_000,
    status: 'Naik 8,8%',
    boughtAt: 'Sentani',
  });
  expect(result.rows[1]).toMatchObject({ lastBoughtRp: 700_000, status: 'Turun 7,1%' });
  expect(body.sources).toEqual([
    expect.objectContaining({ kind: 'filePrices', about: 'price-list.xlsx', found: 2 }),
  ]);
});

test('the price is the one on the nota, a piece, without its ongkir', async () => {
  const shop = await askShop(h);
  const { tenantId, owner, device, storeA } = shop;
  const itemId = await goods(shop, 'LCD Samsung A14 OEM', [
    { storeId: storeA, rp: 189_500, daysAgo: 4 },
  ]);
  const { useId } = await h.idb.db
    .selectFrom('inventoryMovements')
    .select('useId')
    .where('itemId', '=', itemId)
    .executeTakeFirstOrThrow();
  const orderId = uuidv7();
  const stamp = String(NOV30 - 4 * DAY);
  await h.idb.db
    .insertInto('purchasingReceipts')
    .values({ id: useId!, tenantId, storeId: storeA, orderId, at: stamp, userId: owner })
    .execute();
  const bill = async (voidedAt: string | null, unitPrice: number, billedOn: number) => {
    const billId = uuidv7();
    await h.idb.db
      .insertInto('purchasingBills')
      .values({
        id: billId,
        tenantId,
        storeId: storeA,
        orderId,
        billNumber: `TG-${String(unitPrice)}`,
        supplierId: uuidv7(),
        billedOn: String(billedOn),
        charges: '45000',
        status: voidedAt === null ? 'open' : 'voided',
        voidedAt,
        createdAt: stamp,
        createdBy: owner,
        updatedAt: stamp,
        updatedBy: owner,
      })
      .execute();
    await h.idb.db
      .insertInto('purchasingBillLines')
      .values({
        billId,
        position: 0,
        tenantId,
        itemId,
        itemName: 'LCD',
        qty: 1,
        packSize: 10,
        unitPrice: String(unitPrice),
      })
      .execute();
  };
  await bill(null, 1_850_000, NOV30 - 4 * DAY);
  await bill(stamp, 990_000, NOV30 - 3 * DAY);

  const { result } = await askWith(device.token, owner, LIST, 'compare_prices', PRICES);
  expect(result.rows).toEqual([
    expect.objectContaining({ lastBoughtRp: 185_000, status: 'Harga sama' }),
  ]);
});

test('what may be another item is said to be so, and not counted as ours', async () => {
  const shop = await askShop(h);
  await goods(shop, 'LCD Samsung A55', [{ storeId: shop.storeA, rp: 200_000, daysAgo: 3 }]);
  const list = csv('Nama;Harga\nKaca LCD Samsung A55;50.000');
  const { result, body } = await askWith(shop.device.token, shop.owner, list, 'compare_prices', {
    ...PRICES,
    nameColumns: [1],
    priceColumn: 2,
  });
  expect(result).toMatchObject({ surelyOurs: { higher: 0, lower: 0, same: 0 }, maybeOurs: 1 });
  expect(result.rows[0]).toMatchObject({ maybeAnotherItem: true });
  expect(body.sources![0]).toMatchObject({
    rows: [{ status: { text: 'Turun 75%, jika barangnya sama', alert: false } }],
  });
});

test('a row whose price is no price is told, not dropped', async () => {
  const shop = await askShop(h);
  const list = csv('Nama;Harga\nLCD Samsung A14 OEM;185.000\nLCD Samsung A15;tanya dahulu');
  const { result } = await askWith(shop.device.token, shop.owner, list, 'compare_prices', {
    ...PRICES,
    nameColumns: [1],
    priceColumn: 2,
  });
  expect(result).toMatchObject({
    rowsWithAPrice: 1,
    rowsLeftOut: 2,
    leftOutFirst: [
      ['Nama', 'Harga'],
      ['LCD Samsung A15', 'tanya dahulu'],
    ],
  });
});

test('who may not see buying prices is told none', async () => {
  const shop = await askShop(h);
  const lcd = await goods(shop, 'LCD Samsung A14 OEM', [
    { storeId: shop.storeA, rp: 150_000, daysAgo: 4 },
  ]);
  const { result } = await askWith(shop.device.token, shop.manager, LIST, 'compare_prices', PRICES);
  expect(result).toEqual({
    error: 'Bolusi records this, but this person is not allowed to read it.',
  });

  // What it sells for, they may.
  await h.idb.db
    .insertInto('salesPrices')
    .values({
      tenantId: shop.tenantId,
      itemId: lcd,
      categoryId: shop.tenantId,
      price: '250000',
      setBy: shop.owner,
      setAt: String(NOV30),
    })
    .execute();
  const sold = await askWith(shop.device.token, shop.manager, LIST, 'compare_prices', {
    ...PRICES,
    against: 'sold',
  });
  expect(sold.result.rows).toEqual([
    expect.objectContaining({ soldForRp: 250_000, differenceRp: 65_000, status: 'Untung 35,1%' }),
  ]);
});

test('rows of a long file are found by their words, wherever they stand', async () => {
  const { owner, device } = await askShop(h);
  const rows = Array.from({ length: 2_000 }, (_, i) => `LCD Tipe ${String(i)},${String(i)}000`);
  const { result } = await askWith(device.token, owner, csv(rows.join('\n')), 'read_file', {
    words: 'tipe 1987',
  });
  expect(result).toMatchObject({ found: 1, rows: expect.stringContaining('1988: LCD Tipe 1987') });
  // The question carries only how it starts.
  expect(wordsSent(model.calls[0]!).length).toBeLessThan(8_000);
  expect(wordsSent(model.calls[0]!)).not.toContain('Tipe 1987');
});

test('another person’s file is never read, not by its name either', async () => {
  const { owner, manager, device } = await askShop(h);
  const mine = await ask(device.token, owner, [LIST]);
  const ref = refIn(model.calls.at(-1)!);
  expect((await ask(device.token, manager, undefined, mine.body.conversationId)).status).toBe(404);
  const { result } = await askWith(device.token, manager, csv('Nama,Harga\nA,5000'), 'read_file', {
    file: ref,
  });
  expect(result.error).toMatch(/no such file/);
});

test('what cannot be read says why, and nothing is kept of it', async () => {
  const { owner, device } = await askShop(h);
  const refused = async (files: Parameters<typeof ask>[2]) => {
    const { status, body } = await ask(device.token, owner, files);
    return [status, (body as unknown as { error: { details?: object } }).error.details];
  };
  expect(await refused([sample('locked.pdf')])).toEqual([422, { file: 'locked' }]);
  expect(await refused([LIST, csv('')].slice(0, 1).concat(csv('\n')))).toEqual([
    422,
    { file: 'empty' },
  ]);
  const data = Buffer.from('MZ\0\0').toString('base64');
  expect(await refused([{ name: 'a.xlsx', data }])).toEqual([422, { file: 'unreadable' }]);
  expect((await refused([LIST, LIST, LIST, LIST]))[0]).toBe(422);
  const half = { name: 'a.csv', data: 'QUFB'.repeat(ASK_FILE_MAX_BYTES / 6 + 10) };
  expect((await refused([half, half]))[0]).toBe(422);
  expect(model.calls).toEqual([]);
  expect(await kept()).toEqual([]);

  model.paid = false;
  expect((await ask(device.token, owner, [LIST])).status).not.toBe(200);
  expect(await kept()).toEqual([]);
});

test('only what was read is kept, and it goes with the conversation', async () => {
  const { owner, manager, device } = await askShop(h);
  const { conversationId } = (await ask(device.token, owner, [LIST, sample('price-list.pdf')]))
    .body;
  const files = await kept();
  expect(files).toHaveLength(2);
  const bytes = await fs.readFile(path.join(files[0]!.parentPath, files[0]!.name), 'utf8');
  expect(JSON.parse(bytes)).toHaveProperty('parts');
  const remove = (userId: string) =>
    conversations(h, device.token, userId, `/${conversationId!}`, 'DELETE');
  expect((await remove(manager)).status).toBe(404);
  expect(await kept()).toHaveLength(2);
  expect((await remove(owner)).status).toBe(204);
  expect(await kept()).toEqual([]);
  expect(await h.idb.db.selectFrom('aiTurnFiles').select('id').execute()).toEqual([]);
});
