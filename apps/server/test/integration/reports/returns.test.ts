// Laporan › Kembali garansi: why phones came back, and which repairs, parts, suppliers and
// technicians they came back from; a Manajer reads no costs and no technicians.
import type { OftenFaultyRes, ReportRes, ReportTableId } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const DAY = 86_400_000;
/** 1 Nov 2026, 10.00 WIT. */
const NOV1 = Date.UTC(2026, 10, 1, 1);
const nov = (day: number) => NOV1 + (day - 1) * DAY;
const NOVEMBER = { report: 'returns', from: '2026-11-01', to: '2026-11-30' } as const;

const LCD = { item: 'lcd', label: 'Ganti LCD', warrantyDays: 30, needsVideo: false };
const BATTERY = { item: 'battery', label: null, warrantyDays: 30, needsVideo: false };

async function shop() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const { tenantId, ownerUserId: by } = p;
  const device = await seedDevice(h, { tenantId, storeId: storeA });
  const person = (name: string, roleKey: string) =>
    seedUser(h, { tenantId, name, storeIds: [storeA], roleKeys: [roleKey] });
  const manager = await person('Manajer', 'manager');
  const yohanis = await person('Yohanis', 'technician');
  const db = h.idb.db;
  const stamp = (at: number) => ({
    createdAt: String(at),
    createdBy: by,
    updatedAt: String(at),
    updatedBy: by,
  });

  const item = async (name: string) => {
    const id = uuidv7();
    await db
      .insertInto('inventoryItems')
      .values({ id, tenantId, name, nameAuto: 0, archived: 0, fieldValues: '{}', ...stamp(NOV1) })
      .execute();
    return id;
  };
  const move = async (
    itemId: string,
    kind: string,
    qty: number,
    at: number,
    use: readonly [string, string] | null,
    place = 'stock',
    rusak: { readonly cause?: 'supplier' | 'store'; readonly fromPlace?: string } = {},
    storeId = storeA,
  ) => {
    const id = uuidv7();
    await db
      .insertInto('inventoryMovements')
      .values({
        id,
        tenantId,
        storeId,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: by,
        place,
        rusakCause: rusak.cause ?? null,
        fromPlace: rusak.fromPlace ?? null,
        useKind: use?.[0] ?? null,
        useId: use?.[1] ?? null,
      })
      .execute();
    return id;
  };
  const supplier = async (name: string) => {
    const id = uuidv7();
    await db
      .insertInto('purchasingSuppliers')
      .values({ id, tenantId, name, archived: 0, ...stamp(NOV1) })
      .execute();
    return id;
  };
  /** A delivery of a part, at a buy price. */
  const delivered = async (
    supplierId: string,
    itemId: string,
    qty: number,
    at: number,
    cost: number,
  ) => {
    const orderId = uuidv7();
    const receiptId = uuidv7();
    await db
      .insertInto('purchasingOrders')
      .values({
        id: orderId,
        tenantId,
        storeId: storeA,
        orderNumber: `PO-${orderId.slice(-5)}`,
        supplierId,
        status: 'ordered',
        createdAt: String(at),
        createdBy: by,
        updatedAt: String(at),
      })
      .execute();
    await db
      .insertInto('purchasingReceipts')
      .values({ id: receiptId, tenantId, storeId: storeA, orderId, userId: by, at: String(at) })
      .execute();
    const movementId = await move(itemId, 'received', qty, at, ['purchase_receipt', receiptId]);
    await db
      .insertInto('inventoryCosts')
      .values({
        movementId,
        tenantId,
        storeId: storeA,
        itemId,
        unitCost: String(cost),
        userId: by,
        at: String(at),
      })
      .execute();
  };
  const ticket = async (over: {
    readonly at: number;
    readonly customer?: string;
    readonly model?: string;
    readonly imei?: string;
    readonly types?: readonly unknown[];
    readonly claimOf?: string;
    readonly outcome?: string;
    readonly returnedAt?: number;
    readonly storeId?: string;
    /** Closed as Tidak bisa diperbaiki, or cancelled by the customer. */
    readonly closed?: 'unrepairable' | 'cancelled';
  }) => {
    const id = uuidv7();
    await db
      .insertInto('repairTickets')
      .values({
        id,
        tenantId,
        storeId: over.storeId ?? storeA,
        ticketNumber: `K-${id.slice(-5)}`,
        customerId: over.customer ?? uuidv7(),
        deviceBrand: 'Samsung',
        deviceModel: over.model ?? 'Galaxy A55',
        deviceColor: 'Hitam',
        deviceImei: over.imei ?? null,
        complaint: 'LCD',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location: over.returnedAt === undefined ? 'in_store' : 'returned',
        outcome: over.closed === undefined ? (over.outcome ?? 'repaired') : 'cancelled',
        cancelledAt: over.closed === undefined ? null : String(over.at),
        unrepairableReason: over.closed === 'unrepairable' ? 'board' : null,
        quoteTotal: '0',
        createdAt: String(over.at),
        createdBy: by,
        updatedAt: String(over.at),
        technicianId: yohanis,
        returnedAt: over.returnedAt === undefined ? null : String(over.returnedAt),
        claimOfTicketId: over.claimOf ?? null,
        repairTypesJson: JSON.stringify(over.types ?? []),
      })
      .execute();
    return id;
  };
  const said = (
    ticketId: string,
    kind: string,
    at: number,
    reason: string,
    part: { itemId: string; name: string } | null = null,
    actorId = yohanis,
  ) =>
    db
      .insertInto('repairTicketEvents')
      .values({
        id: uuidv7(),
        tenantId,
        storeId: storeA,
        ticketId,
        kind: `repair.${kind}`,
        actorId,
        at: String(at),
        detailJson: JSON.stringify({ claimReason: { reason, part } }),
      })
      .execute();
  const ask = async (userId: string, body: Record<string, unknown>) => {
    const res = await h.app.request('http://srv.test/v1/ai/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as ReportRes };
  };
  /** What an order form asks: the parts and suppliers that keep failing. */
  const askFaulty = async (userId: string) => {
    const res = await h.app.request('http://srv.test/v1/ai/stock/often-faulty', {
      headers: {
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
    });
    return { status: res.status, body: (await res.json()) as OftenFaultyRes };
  };
  /** A servisan of this store repaired by store B, on a servisan of its own there. */
  const repairedAtB = async (ticketId: string, at: number) => {
    const taken = await ticket({ at, returnedAt: at, types: [LCD], storeId: storeB });
    await db
      .insertInto('repairStoreJobs')
      .values({
        id: uuidv7(),
        tenantId,
        storeId: storeA,
        toStoreId: storeB,
        ticketId,
        takenTicketId: taken,
      })
      .execute();
    return taken;
  };
  return {
    tenantId,
    repairedAtB,
    askFaulty,
    owner: by,
    manager,
    yohanis,
    person,
    storeA,
    storeB,
    item,
    move,
    supplier,
    delivered,
    ticket,
    said,
    ask,
  };
}

/** A table's rows as `[name, values]`. */
function rowsOf(res: ReportRes, id: ReportTableId) {
  const table = res.tables.find((one) => one.id === id);
  return table?.rows.map((row) => [row.term ?? (row.label || row.key), row.values]);
}

async function november() {
  const s = await shop();
  const lcd = await s.item('LCD Samsung A55');
  const jaya = await s.supplier('Jaya Cell');
  await s.delivered(jaya, lcd, 10, nov(1), 100_000);
  const customer = uuidv7();
  const first = await s.ticket({ at: nov(2), returnedAt: nov(5), types: [LCD] });
  await s.move(lcd, 'taken', -1, nov(3), ['repair_ticket', first]);
  const second = await s.ticket({ at: nov(2), returnedAt: nov(6), types: [LCD], customer });
  await s.move(lcd, 'taken', -1, nov(3) + 1, ['repair_ticket', second]);
  const third = await s.ticket({ at: nov(3), returnedAt: nov(7), types: [BATTERY] });

  // The first came back with its LCD gone bad: a new one fitted, the old one put into Rusak.
  const faulty = await s.ticket({ at: nov(15), claimOf: first });
  await s.move(lcd, 'taken', -1, nov(16), ['repair_ticket', faulty]);
  await s.move(lcd, 'put_back', 1, nov(16) + 1, ['repair_ticket', faulty], 'rusak');
  await s.said(faulty, 'marked_repaired', nov(16) + 2, 'part', { itemId: lcd, name: 'LCD' });
  // The second was called poor work, then put right: the customer dropped it.
  const dropped = await s.ticket({ at: nov(15), claimOf: second });
  await s.said(dropped, 'marked_repaired', nov(16), 'work');
  await s.said(dropped, 'claim_reason_changed', nov(17), 'damage');
  // The third is still being worked on.
  await s.ticket({ at: nov(18), claimOf: third, outcome: 'in_repair' });
  return { ...s, lcd, jaya, customer, first, second, faulty, dropped };
}

test('counts why phones came back, and against which repairs, parts, suppliers and technicians', async () => {
  const s = await november();
  const { status, body } = await s.ask(s.owner, NOVEMBER);
  expect(status).toBe(200);
  // Claims, share, what their new parts cost: the old LCD in Rusak does not make the new one free.
  expect(rowsOf(body, 'returnReasons')).toStrictEqual([
    ['return.part', [1, 333, 100_000]],
    ['return.work', [0, 0, 0]],
    ['return.damage', [1, 333, 0]],
    ['return.none', [0, 0, 0]],
    ['return.open', [1, 333, 0]],
  ]);
  expect(body.tables[0]!.total!.values).toStrictEqual([3, 1000, 100_000]);
  // Caused by part or work, handed back, return rate, claims, back without a claim.
  expect(rowsOf(body, 'returnTypes')).toStrictEqual([
    ['Ganti LCD', [1, 2, 500, 2, 0]],
    ['battery', [0, 1, 0, 1, 0]],
  ]);
  expect(rowsOf(body, 'returnParts')).toStrictEqual([['LCD Samsung A55', [1, 3, 333, 0]]]);
  expect(rowsOf(body, 'returnSuppliers')).toStrictEqual([['Jaya Cell', [1, 3, 333, 0]]]);
  const technicians = body.tables.find((table) => table.id === 'returnTechnicians')!;
  expect(technicians.rows).toMatchObject([
    { key: `${s.yohanis}|lcd`, label: 'Yohanis', detail: 'Ganti LCD', values: [1, 2, 500] },
  ]);

  const open = async (table: string, column: string, row: string) => {
    const res = await s.ask(s.owner, { ...NOVEMBER, open: { table, column, row } });
    expect(res.status).toBe(200);
    return res.body.tables[0]!.rows.map((one) => one.key).sort();
  };
  // Behind a repair type, each servisan says why it came back.
  const behind = await s.ask(s.owner, {
    ...NOVEMBER,
    open: { table: 'returnTypes', column: 'blamed', row: 'lcd' },
  });
  expect(behind.body.tables[0]!.rows).toMatchObject([{ key: s.faulty, term: 'return.part' }]);
  expect(await open('returnReasons', 'claims', 'damage')).toStrictEqual([s.dropped]);
  expect(await open('returnReasons', 'claims', '')).toHaveLength(3);
  expect(await open('returnTypes', 'claims', 'lcd')).toStrictEqual([s.faulty, s.dropped].sort());
  expect(await open('returnTypes', 'blamed', 'lcd')).toStrictEqual([s.faulty]);
  expect(await open('returnParts', 'faulty', s.lcd)).toStrictEqual([s.faulty]);
  expect(await open('returnSuppliers', 'faulty', s.jaya)).toStrictEqual([s.faulty]);
  expect(await open('returnTechnicians', 'blamed', `${s.yohanis}|lcd`)).toStrictEqual([s.faulty]);
});

test('work done outside the store counts for no technician of its own', async () => {
  const s = await november();
  await h.idb.db
    .insertInto('repairOutsideJobs')
    .values({
      id: uuidv7(),
      tenantId: s.tenantId,
      storeId: s.storeA,
      ticketId: s.first,
      technician: 'Pak Budi',
      backBy: s.owner,
      backAt: String(nov(4)),
      price: null,
    })
    .execute();
  // Whoever marked it finished once it was back did not repair it.
  await s.said(s.first, 'marked_repaired', nov(4), '');
  const technicians = async () =>
    (await s.ask(s.owner, NOVEMBER)).body.tables.find((table) => table.id === 'returnTechnicians')
      ?.rows ?? [];
  const { body } = await s.ask(s.owner, NOVEMBER);
  // Of Yohanis's own two only the one that is left; the repair type still counts both.
  expect(rowsOf(body, 'returnTypes')![0]).toStrictEqual(['Ganti LCD', [1, 2, 500, 2, 0]]);
  expect(await technicians()).toStrictEqual([]);
  // Back free, it was not repaired there: the store's technician did it after all.
  await h.idb.db
    .updateTable('repairOutsideJobs')
    .set({ price: 0n })
    .where('ticketId', '=', s.first)
    .execute();
  expect(await technicians()).not.toStrictEqual([]);
});

test('a Manajer sees repairs, parts and suppliers of their own store, no cost and no technician', async () => {
  const s = await november();
  const { status, body } = await s.ask(s.manager, NOVEMBER);
  expect(status).toBe(200);
  expect(body.tables.map((table) => table.id)).toStrictEqual([
    'returnReasons',
    'returnTypes',
    'returnParts',
    'returnSuppliers',
  ]);
  expect(body.tables[0]!.columns.map((column) => column.id)).toStrictEqual([
    'reason',
    'claims',
    'share',
  ]);
  const refused = await s.ask(s.manager, {
    ...NOVEMBER,
    open: { table: 'returnTechnicians', column: 'blamed', row: `${s.yohanis}|lcd` },
  });
  expect(refused.status).toBe(403);
});

test('the same phone back within 30 days for the same repair counts apart from claims', async () => {
  const s = await november();
  // The second's customer again, their A55 written without "Galaxy": counted once.
  const again = await s.ticket({
    at: nov(20),
    customer: s.customer,
    model: 'A55',
    types: [LCD],
    outcome: 'received',
  });
  // Another repair on it, another phone of theirs, and one IMEI against another: none count.
  await s.ticket({ at: nov(21), customer: s.customer, types: [BATTERY], outcome: 'received' });
  await s.ticket({ at: nov(21), customer: s.customer, model: 'A05', types: [LCD] });
  const known = uuidv7();
  await s.ticket({
    at: nov(2),
    returnedAt: nov(8),
    customer: known,
    imei: '350000000000001',
    types: [LCD],
  });
  await s.ticket({ at: nov(22), customer: known, imei: '350000000000002', types: [LCD] });
  // The same IMEI is the same phone whoever brings it, but not after 30 days.
  const other = await s.ticket({ at: nov(23), imei: '350000000000001', types: [LCD] });
  await s.ticket({ at: nov(2), returnedAt: nov(1) - 5 * DAY, imei: '35001', types: [LCD] });
  await s.ticket({ at: nov(27), imei: '35001', types: [LCD] });

  const { body } = await s.ask(s.owner, NOVEMBER);
  const lcd = body.tables.find((table) => table.id === 'returnTypes')!.rows[0]!;
  expect(lcd.key).toBe('lcd');
  expect(lcd.values.at(-1)).toBe(2);
  const opened = await s.ask(s.owner, {
    ...NOVEMBER,
    open: { table: 'returnTypes', column: 'repeats', row: 'lcd' },
  });
  expect(opened.body.tables[0]!.rows.map((row) => row.key)).toStrictEqual([other, again]);
});

test('a claim closed as Tidak bisa diperbaiki counts with no reason; a cancelled one does not', async () => {
  const s = await november();
  const done = () => s.ticket({ at: nov(3), returnedAt: nov(8), types: [LCD] });
  const hopeless = await s.ticket({ at: nov(19), claimOf: await done(), closed: 'unrepairable' });
  await s.ticket({ at: nov(19), claimOf: await done(), closed: 'cancelled' });
  const { body } = await s.ask(s.owner, NOVEMBER);
  expect(rowsOf(body, 'returnReasons')).toContainEqual(['return.unsaid', [1, 250, 0]]);
  expect(body.tables[0]!.total!.values[0]).toBe(4);
  const opened = await s.ask(s.owner, {
    ...NOVEMBER,
    open: { table: 'returnReasons', column: 'claims', row: 'unsaid' },
  });
  expect(opened.body.tables[0]!.rows.map((row) => row.key)).toStrictEqual([hopeless]);
});

test('a bad repair counts against who first finished it, not who took the phone over', async () => {
  const s = await shop();
  const budi = await s.person('Budi', 'technician');
  // The servisan now names Yohanis, who took it over after Budi had finished it.
  const first = await s.ticket({ at: nov(2), returnedAt: nov(5), types: [LCD] });
  await s.said(first, 'marked_repaired', nov(3), '', null, budi);
  await s.said(first, 'marked_repaired', nov(4), '');
  await s.said(await s.ticket({ at: nov(15), claimOf: first }), 'marked_repaired', nov(16), 'work');
  const { body } = await s.ask(s.owner, NOVEMBER);
  const technicians = body.tables.find((table) => table.id === 'returnTechnicians')!;
  expect(technicians.rows).toMatchObject([{ key: `${budi}|lcd`, values: [1, 1, 1000] }]);
});

test('a part from stock of two suppliers names neither', async () => {
  const s = await shop();
  const lcd = await s.item('LCD Oppo A3s');
  await s.delivered(await s.supplier('Jaya Cell'), lcd, 2, nov(1), 100_000);
  await s.delivered(await s.supplier('Maju Part'), lcd, 2, nov(2), 90_000);
  const first = await s.ticket({ at: nov(3), returnedAt: nov(5), types: [LCD] });
  await s.move(lcd, 'taken', -1, nov(4), ['repair_ticket', first]);
  const claim = await s.ticket({ at: nov(15), claimOf: first });
  await s.said(claim, 'marked_repaired', nov(16), 'part', { itemId: lcd, name: 'LCD' });
  const { body } = await s.ask(s.owner, NOVEMBER);
  expect(rowsOf(body, 'returnSuppliers')).toStrictEqual([['supplierUnsure', [1, 1, 1000, 0]]]);
});

test('an order form is told which part and supplier keep failing, and only who may order asks', async () => {
  const s = await shop();
  const now = h.clock.now();
  const ago = (days: number) => now - days * DAY;
  const kw = await s.item('LCD A55 KW');
  const original = await s.item('LCD A55 Original');
  const jaya = await s.supplier('Jaya Cell');
  const mitra = await s.supplier('Mitra');
  await s.delivered(jaya, kw, 20, ago(80), 90_000);
  await s.delivered(mitra, original, 20, ago(80), 200_000);
  const repaired = async (itemId: string, day: number) => {
    const id = await s.ticket({ at: ago(day), returnedAt: ago(day - 1), types: [LCD] });
    await s.move(itemId, 'taken', -1, ago(day), ['repair_ticket', id]);
    return id;
  };
  const failed = async (first: string, itemId: string, day: number) => {
    const claim = await s.ticket({ at: ago(day), claimOf: first });
    await s.said(claim, 'marked_repaired', ago(day) + 1, 'part', { itemId, name: 'LCD' });
  };
  for (let n = 0; n < 6; n += 1) {
    const cheap = await repaired(kw, 60 - n);
    await repaired(original, 60 - n);
    if (n < 2) await failed(cheap, kw, 30 - n);
  }
  expect((await s.askFaulty(s.owner)).body).toEqual({ days: 90, items: [], suppliers: [] });
  await failed(await repaired(kw, 50), kw, 20);

  const { status, body } = await s.askFaulty(s.owner);
  expect(status).toBe(200);
  expect(body).toEqual({
    days: 90,
    items: [{ id: kw, faulty: 3, used: 7 }],
    suppliers: [{ id: jaya, faulty: 3, used: 7 }],
  });
  // A Manajer does not order parts.
  expect((await s.askFaulty(s.manager)).status).toBe(403);
});

test('pieces dead before they served count too: on the shelf, on the bench or brought back', async () => {
  const s = await shop();
  const now = h.clock.now();
  const ago = (days: number) => now - days * DAY;
  const cable = await s.item('Kabel Type-C');
  const good = await s.item('LCD A55 Original');
  const jaya = await s.supplier('Jaya Cell');
  const mitra = await s.supplier('Mitra');
  await s.delivered(jaya, cable, 60, ago(80), 10_000);
  await s.delivered(mitra, good, 20, ago(80), 200_000);
  for (let n = 0; n < 10; n += 1) {
    const id = await s.ticket({ at: ago(60), returnedAt: ago(59), types: [LCD] });
    await s.move(good, 'taken', -1, ago(60), ['repair_ticket', id]);
  }
  const supplier = { cause: 'supplier' } as const;
  const shelf = { ...supplier, fromPlace: 'stock' } as const;
  // Two found dead on the shelf, one of which works after all, and one broken by the store.
  await s.move(cable, 'moved', 2, ago(50), null, 'rusak', shelf);
  await s.move(cable, 'moved', 1, ago(49), null, 'stock', { fromPlace: 'rusak' });
  await s.move(cable, 'moved', 1, ago(48), null, 'rusak', { cause: 'store', fromPlace: 'stock' });
  // One tried on a servisan and put straight into Rusak.
  const bench = await s.ticket({ at: ago(40), types: [BATTERY] });
  await s.move(cable, 'taken', -1, ago(40), ['repair_ticket', bench]);
  await s.move(cable, 'put_back', 1, ago(39), ['repair_ticket', bench], 'rusak', supplier);
  // Four sold, none back: two dead say nothing yet.
  await s.move(cable, 'sold', -4, ago(38), ['sale', uuidv7()]);
  expect((await s.askFaulty(s.owner)).body).toEqual({ days: 90, items: [], suppliers: [] });

  // A buyer brings a dead one back.
  const sale = uuidv7();
  await s.move(cable, 'sold', -1, ago(30), ['sale', sale]);
  await s.move(cable, 'sold', 1, ago(29), ['sale', sale], 'rusak', supplier);
  // Three dead, and four that sold and stayed sold.
  expect((await s.askFaulty(s.owner)).body).toEqual({
    days: 90,
    items: [{ id: cable, faulty: 3, used: 7 }],
    suppliers: [{ id: jaya, faulty: 3, used: 7 }],
  });

  // Hundreds that sold well make three dead ones nothing unusual.
  await s.move(cable, 'sold', -200, ago(20), ['sale', uuidv7()]);
  expect((await s.askFaulty(s.owner)).body).toEqual({ days: 90, items: [], suppliers: [] });
});

test('a claim’s old part in Rusak is counted by its claim alone, and Kembali garansi shows the dead', async () => {
  const s = await shop();
  const lcd = await s.item('LCD Samsung A55');
  const jaya = await s.supplier('Jaya Cell');
  await s.delivered(jaya, lcd, 10, nov(1), 100_000);
  const first = await s.ticket({ at: nov(2), returnedAt: nov(3), types: [LCD] });
  await s.move(lcd, 'taken', -1, nov(2), ['repair_ticket', first]);
  const claim = await s.ticket({ at: nov(9), claimOf: first });
  await s.move(lcd, 'taken', -1, nov(10), ['repair_ticket', claim]);
  await s.move(lcd, 'put_back', 1, nov(10), ['repair_ticket', claim], 'rusak', {
    cause: 'supplier',
  });
  await s.said(claim, 'marked_repaired', nov(11), 'part', { itemId: lcd, name: 'LCD' });
  await s.move(lcd, 'moved', 2, nov(12), null, 'rusak', { cause: 'supplier', fromPlace: 'stock' });
  const { body } = await s.ask(s.owner, { ...NOVEMBER });
  expect(rowsOf(body, 'returnParts')).toStrictEqual([['LCD Samsung A55', [1, 2, 500, 2]]]);
  expect(rowsOf(body, 'returnSuppliers')).toStrictEqual([['Jaya Cell', [1, 2, 500, 2]]]);
});

test('a claim on a phone another own store repaired names the one part that store fitted', async () => {
  const s = await shop();
  const lcd = await s.item('LCD Samsung A55');
  const battery = await s.item('Baterai A55');
  const fitAtB = (itemId: string, ticketId: string, at: number) =>
    s.move(itemId, 'taken', -1, at, ['repair_ticket', ticketId], 'stock', {}, s.storeB);
  const first = await s.ticket({ at: nov(2), returnedAt: nov(4), types: [LCD] });
  const taken = await s.repairedAtB(first, nov(3));
  await fitAtB(lcd, taken, nov(3));
  const claim = await s.ticket({ at: nov(9), claimOf: first });
  await s.said(claim, 'marked_repaired', nov(10), 'part');
  expect(rowsOf((await s.ask(s.owner, NOVEMBER)).body, 'returnParts')).toStrictEqual([
    ['LCD Samsung A55', [1, 1, 1000, 0]],
  ]);
  // Two were fitted, so nobody can say which failed.
  await fitAtB(battery, taken, nov(3));
  expect(rowsOf((await s.ask(s.owner, NOVEMBER)).body, 'returnParts') ?? []).toStrictEqual([]);
});

test('a claim sent on to the store that repaired it counts there, once', async () => {
  const s = await shop();
  const lcd = await s.item('LCD Samsung A55');
  const first = await s.ticket({ at: nov(2), returnedAt: nov(4), types: [LCD] });
  const taken = await s.repairedAtB(first, nov(3));
  await s.move(lcd, 'taken', -1, nov(3), ['repair_ticket', taken], 'stock', {}, s.storeB);
  const claim = await s.ticket({ at: nov(9), claimOf: first });
  await s.repairedAtB(claim, nov(9));
  await s.said(claim, 'marked_repaired', nov(10), 'part');
  expect(rowsOf((await s.ask(s.owner, NOVEMBER)).body, 'returnParts') ?? []).toStrictEqual([]);
});
