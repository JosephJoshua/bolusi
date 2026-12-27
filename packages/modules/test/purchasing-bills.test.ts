// Supplier bills ("Tagihan supplier", transfers-bills-returns.md): an owner records a supplier's
// nota against an order or on its own, corrects it or voids it. Each part's price is the bill's;
// how it compares with what was ordered and what arrived is read, never refused. Store staff
// without "Tagihan supplier" never see a bill, even when they buy.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeDayOf, storeTime, type SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import {
  billLineCheck,
  type BillDetailRow,
  type BillRow,
} from '../src/purchasing/bills/queries.js';
import {
  EMPTY_BILL,
  billCheckKey,
  billDraftFromOrder,
  billDraftOf,
  billedBeforeText,
  billedOnOf,
} from '../src/purchasing/bills/bill-form.js';
import { billDraftForOrder } from '../src/purchasing/bills/open-bill.js';
import type { PurchasingRuntime } from '../src/purchasing/runtime.js';
import { landedCosts } from '../src/purchasing/bills/landed.js';
import type { OrderDetailRow, ReceiptCostRow } from '../src/purchasing/queries.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(
  seed: number,
  readHere?: (permissionId: string) => boolean,
  pinRefused = false,
): Promise<RepairHarness> {
  const h = await openRepairHarness(
    seed,
    undefined,
    readHere === undefined ? {} : { readHere, pinRefused },
  );
  open.push(h);
  return h;
}

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

const DAY = 86_400_000;
const BILLED_ON = Date.UTC(2026, 10, 20);

async function addItem(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
      itemId: string;
    }
  ).itemId;
}

async function addSupplier(h: RepairHarness, name = 'Sumber Jaya'): Promise<string> {
  return (
    (await h.purchasing('addSupplier', { name, phone: null, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

/** A placed order for 3 LCDs and 2 batteries, of which 2 LCDs have arrived. */
async function partlyArrived(h: RepairHarness) {
  const supplierId = await addSupplier(h);
  const lcd = await addItem(h, 'LCD Redmi Note 10');
  const battery = await addItem(h, 'Baterai Redmi Note 10');
  const { orderId } = (await h.purchasing(
    'draftOrder',
    {
      supplierId,
      note: null,
      lines: [
        { itemId: lcd, qty: 3 },
        { itemId: battery, qty: 2 },
      ],
      place: true,
    },
    h.storeOwnerId,
  )) as { orderId: string };
  await h.purchasing('receiveOrder', { orderId, lines: [{ itemId: lcd, qty: 2 }] }, h.storeOwnerId);
  return { supplierId, lcd, battery, orderId };
}

async function bill(h: RepairHarness, billId: string): Promise<BillDetailRow> {
  return (await h.purchasingQuery('getBill', { billId }, h.storeOwnerId)).rows[0] as BillDetailRow;
}

describe('recording a bill', () => {
  test('against an order: numbered here, totalled, and compared with what arrived', async () => {
    const h = await harness(7301);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const { billId, billNumber } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        supplierRef: ' INV-889 ',
        billedOn: BILLED_ON,
        dueOn: BILLED_ON + 14 * DAY,
        charges: 25_000,
        note: null,
        lines: [
          { itemId: lcd, qty: 3, unitPrice: 350_000 },
          { itemId: battery, qty: 2, unitPrice: 120_000 },
        ],
      },
      h.ownerId,
    )) as { billId: string; billNumber: string };
    expect(billNumber).toMatch(/^TG-[0-9A-Z]{3}-0001$/);

    const row = await bill(h, billId);
    expect(row).toMatchObject({
      billNumber,
      supplierName: 'Sumber Jaya',
      supplierRef: 'INV-889',
      status: 'open',
      charges: 25_000,
      total: 3 * 350_000 + 2 * 120_000 + 25_000,
    });
    expect(row.lines.map((line) => [line.name, line.ordered, line.received])).toEqual([
      ['LCD Redmi Note 10', 3, 2],
      ['Baterai Redmi Note 10', 2, 0],
    ]);
    // Billed ahead of the parts: shown for the owner to check, not refused.
    expect(row.lines.map(billLineCheck)).toEqual([
      { kind: 'notArrived', count: 1 },
      { kind: 'notArrived', count: 2 },
    ]);
  });

  test('without an order, paid at once: no due date and nothing to compare', async () => {
    const h = await harness(7302);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        billedOn: BILLED_ON,
        lines: [{ itemId: glass, qty: 10, unitPrice: 5_000 }],
      },
      h.storeOwnerId,
    )) as { billId: string };
    const row = await bill(h, billId);
    expect(row).toMatchObject({ orderId: null, dueOn: null, charges: 0, total: 50_000 });
    expect(row.lines.map(billLineCheck)).toEqual([null]);
  });

  test('the first and last days the form takes are saved in any time zone', async () => {
    const h = await harness(7310);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    // 1 January 2020 starts at 15:00 UTC the day before in WIT (UTC+9), the screens' local day.
    const firstDay = Date.UTC(2019, 11, 31, 15);
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        billedOn: firstDay,
        lines: [{ itemId: glass, qty: 1, unitPrice: 5_000 }],
      },
      h.storeOwnerId,
    )) as { billId: string };
    expect((await bill(h, billId)).billedOn).toBe(firstDay);
    // A nota of 31 December 2099 due a year later, in a time zone west of UTC.
    const lastDay = Date.UTC(2099, 11, 31, 10);
    await expect(
      h.purchasing(
        'recordBill',
        {
          supplierId,
          supplierRef: 'LAST',
          billedOn: lastDay,
          dueOn: lastDay + 365 * DAY,
          lines: [{ itemId: glass, qty: 1, unitPrice: 5_000 }],
        },
        h.storeOwnerId,
      ),
    ).resolves.toBeDefined();
  });

  test('a part billed on two bills of one order counts against what arrived once', async () => {
    const h = await harness(7303);
    const { supplierId, lcd, orderId } = await partlyArrived(h);
    const record = (qty: number) =>
      h.purchasing(
        'recordBill',
        { supplierId, orderId, billedOn: BILLED_ON, lines: [{ itemId: lcd, qty, unitPrice: 1 }] },
        h.ownerId,
      ) as Promise<{ billId: string }>;
    await record(2);
    const { billId } = await record(1);
    expect(billLineCheck((await bill(h, billId)).lines[0]!)).toEqual({
      kind: 'notArrived',
      count: 1,
    });
  });

  test('a part never ordered is flagged', async () => {
    const h = await harness(7304);
    const { supplierId, orderId } = await partlyArrived(h);
    const other = await addItem(h, 'Konektor cas');
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        billedOn: BILLED_ON,
        lines: [{ itemId: other, qty: 1, unitPrice: 15_000 }],
      },
      h.ownerId,
    )) as { billId: string };
    expect(billLineCheck((await bill(h, billId)).lines[0]!)).toEqual({ kind: 'notOrdered' });
  });

  test('the same supplier nota twice, a due date before the bill, or a part twice is refused', async () => {
    const h = await harness(7305);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    const input = {
      supplierId,
      supplierRef: 'INV-1',
      billedOn: BILLED_ON,
      lines: [{ itemId: glass, qty: 1, unitPrice: 5_000 }],
    };
    await h.purchasing('recordBill', input, h.ownerId);
    await expectRefused(
      h.purchasing('recordBill', { ...input, supplierRef: 'inv-1' }, h.ownerId),
      'VALIDATION_FAILED',
    );
    // Another supplier may print the same number.
    const other = await addSupplier(h, 'Mitra Sel');
    await h.purchasing('recordBill', { ...input, supplierId: other }, h.ownerId);
    await expectRefused(
      h.purchasing(
        'recordBill',
        { ...input, supplierRef: null, dueOn: BILLED_ON - DAY },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing(
        'recordBill',
        {
          ...input,
          supplierRef: null,
          lines: [input.lines[0]!, input.lines[0]!],
        },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
  });
});

describe('who sees bills', () => {
  test('staff without "Tagihan supplier" can neither record nor read one', async () => {
    const h = await harness(7306);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    const input = {
      supplierId,
      billedOn: BILLED_ON,
      lines: [{ itemId: glass, qty: 1, unitPrice: 5_000 }],
    };
    await expectRefused(h.purchasing('recordBill', input, h.managerId), 'PERMISSION_DENIED');
    await expectRefused(h.purchasingQuery('listBills', {}, h.managerId), 'PERMISSION_DENIED');
    await expectRefused(h.purchasingQuery('listBills', {}, h.cashierId), 'PERMISSION_DENIED');
  });
});

describe('the server rules', () => {
  test('an order from another supplier, a draft, or an unknown supplier is refused', async () => {
    const h = await harness(7307);
    const { lcd, orderId } = await partlyArrived(h);
    const other = await addSupplier(h, 'Mitra Sel');
    await h.purchasing(
      'recordBill',
      {
        supplierId: other,
        billedOn: BILLED_ON,
        lines: [{ itemId: lcd, qty: 1, unitPrice: 1 }],
      },
      h.ownerId,
    );
    const recorded = (await h.ownOps()).find((op) => op.type === 'purchasing.bill_recorded')!;
    const payload = recorded.payload as Record<string, unknown>;
    const forged = (n: number, change: Record<string, unknown>) =>
      ({
        ...recorded,
        entityId: `01900000-0000-7000-8000-00000000020${String(n)}`,
        payload: {
          ...payload,
          billNumber: `${String(payload.billNumber).slice(0, 7)}000${String(n)}`,
          ...change,
        },
      }) as SignedOperation;
    await expectRefused(
      h.checkRule(forged(2, { orderId })),
      'VALIDATION_FAILED',
      'purchasing.refusal.orderOtherSupplier',
    );
    await expectRefused(
      h.checkRule(forged(3, { supplierId: '01900000-0000-7000-8000-0000000002ff' })),
      'ENTITY_NOT_FOUND',
      'purchasing.refusal.supplierNotFound',
    );

    const { orderId: draftId } = (await h.purchasing(
      'draftOrder',
      { supplierId: other, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    )) as { orderId: string };
    await expectRefused(
      h.checkRule(forged(4, { orderId: draftId })),
      'INVALID_TRANSITION',
      'purchasing.refusal.orderNotPlaced',
    );
  });

  test('a bill number is the recording device’s own, used once', async () => {
    const h = await harness(7308);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    await h.purchasing(
      'recordBill',
      { supplierId, billedOn: BILLED_ON, lines: [{ itemId: glass, qty: 1, unitPrice: 1 }] },
      h.ownerId,
    );
    const recorded = (await h.ownOps()).find((op) => op.type === 'purchasing.bill_recorded')!;
    const payload = recorded.payload as { billNumber: string };
    const code = payload.billNumber.slice(3, 6);
    const otherCode = code === 'ZZZ' ? 'YYY' : 'ZZZ';
    const fresh = (billNumber: string, n: number) =>
      ({
        ...recorded,
        entityId: `01900000-0000-7000-8000-00000000030${String(n)}`,
        payload: { ...payload, billNumber },
      }) as SignedOperation;
    await expectRefused(
      h.checkRule(fresh(`TG-${otherCode}-0009`, 1)),
      'VALIDATION_FAILED',
      'purchasing.refusal.billNumberNotThisDevice',
    );
    await expectRefused(
      h.checkRule(fresh(payload.billNumber, 2)),
      'VALIDATION_FAILED',
      'purchasing.refusal.billNumberUsed',
    );
  });

  test('a supplier nota recorded on another device while offline is refused at push', async () => {
    const h = await harness(7311);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    await h.purchasing(
      'recordBill',
      {
        supplierId,
        supplierRef: 'INV-889',
        billedOn: BILLED_ON,
        lines: [{ itemId: glass, qty: 1, unitPrice: 1 }],
      },
      h.ownerId,
    );
    const recorded = (await h.ownOps()).find((op) => op.type === 'purchasing.bill_recorded')!;
    const payload = recorded.payload as { billNumber: string; supplierRef: string };
    const counter = Number(payload.billNumber.slice(7)) + 1;
    // Typed again here, it says so.
    await expectRefused(
      h.purchasing(
        'recordBill',
        {
          supplierId,
          supplierRef: 'inv-889',
          billedOn: BILLED_ON,
          lines: [{ itemId: glass, qty: 1, unitPrice: 1 }],
        },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'purchasing.refusal.notaUsed',
    );
    // The same nota, typed in another case, on a second bill.
    const twice = {
      ...recorded,
      entityId: '01900000-0000-7000-8000-000000000311',
      payload: {
        ...payload,
        supplierRef: 'inv-889',
        billNumber: `${payload.billNumber.slice(0, 7)}${String(counter).padStart(4, '0')}`,
      },
    } as SignedOperation;
    await expectRefused(h.checkRule(twice), 'VALIDATION_FAILED', 'purchasing.refusal.notaUsed');
    // Its own bill, edited, keeps its nota.
    const billId = recorded.entityId;
    await expect(
      h.purchasing(
        'editBill',
        {
          billId,
          supplierId,
          supplierRef: 'INV-889',
          billedOn: BILLED_ON,
          note: 'cek',
          lines: [{ itemId: glass, qty: 1, unitPrice: 1 }],
        },
        h.ownerId,
      ),
    ).resolves.toBeDefined();
  });
});

describe('correcting and voiding', () => {
  test('an edit replaces the lines; a void keeps the bill in the history, closed', async () => {
    const h = await harness(7309);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    const lens = await addItem(h, 'Lensa kamera');
    const { billId } = (await h.purchasing(
      'recordBill',
      { supplierId, billedOn: BILLED_ON, lines: [{ itemId: glass, qty: 10, unitPrice: 5_000 }] },
      h.ownerId,
    )) as { billId: string };
    const details = {
      billId,
      supplierId,
      billedOn: BILLED_ON,
      lines: [{ itemId: glass, qty: 10, unitPrice: 5_000 }],
    };
    await expectRefused(h.purchasing('editBill', details, h.ownerId), 'VALIDATION_FAILED');
    await h.purchasing(
      'editBill',
      {
        ...details,
        charges: 10_000,
        lines: [
          { itemId: lens, qty: 1, unitPrice: 40_000 },
          { itemId: glass, qty: 8, unitPrice: 5_000 },
        ],
      },
      h.ownerId,
    );
    let row = await bill(h, billId);
    // Corrected in the form, the prices read as they are typed: grouped.
    expect(billDraftOf(row, Date.now()).lines.every((line) => !/\d{4}/.test(line.price))).toBe(
      true,
    );
    expect(row.lines.map((line) => [line.name, line.qty])).toEqual([
      ['Lensa kamera', 1],
      ['Tempered glass', 8],
    ]);
    expect(row.total).toBe(40_000 + 40_000 + 10_000);

    await h.purchasing('voidBill', { billId, reason: 'Salah supplier' }, h.ownerId);
    row = await bill(h, billId);
    expect(row).toMatchObject({ status: 'void', voidReason: 'Salah supplier' });
    expect(row.voidedAt).not.toBeNull();
    const openBills = (await h.purchasingQuery('listBills', {}, h.ownerId)).rows as BillRow[];
    expect(openBills).toHaveLength(0);
    const all = (await h.purchasingQuery('listBills', { filter: 'all' }, h.ownerId))
      .rows as BillRow[];
    expect(all.map((one) => one.id)).toEqual([billId]);

    await expectRefused(h.purchasing('editBill', details, h.ownerId), 'VALIDATION_FAILED');
    const voided = (await h.ownOps()).find((op) => op.type === 'purchasing.bill_voided')!;
    await expectRefused(
      h.checkRule({ ...voided, id: '01900000-0000-7000-8000-0000000004aa' } as SignedOperation),
      'INVALID_TRANSITION',
      'purchasing.refusal.billVoid',
    );
  });

  test('open bills list the soonest due first, those without a due date last', async () => {
    const h = await harness(7310);
    const supplierId = await addSupplier(h);
    const glass = await addItem(h, 'Tempered glass');
    const record = async (supplierRef: string, dueOn: number | null) =>
      h.purchasing(
        'recordBill',
        {
          supplierId,
          supplierRef,
          billedOn: BILLED_ON,
          dueOn,
          lines: [{ itemId: glass, qty: 1, unitPrice: 1 }],
        },
        h.ownerId,
      );
    await record('A', null);
    await record('B', BILLED_ON + 30 * DAY);
    await record('C', BILLED_ON + 7 * DAY);
    const rows = (await h.purchasingQuery('listBills', {}, h.ownerId)).rows as BillRow[];
    expect(rows.map((row) => row.supplierRef)).toEqual(['C', 'B', 'A']);
  });
});

describe('the check a bill asks for', () => {
  const line = (pieces: number, ordered: number | null, received: number | null) => ({
    pieces,
    ordered,
    received,
    billedElsewhere: 0,
  });
  test('names only what is off: not arrived, not ordered, or both', () => {
    expect(billCheckKey([line(2, 2, 2)])).toBeNull();
    expect(billCheckKey([line(2, null, null)])).toBeNull();
    expect(billCheckKey([line(3, 3, 1)])).toBe('purchasing.bill.checkArrived');
    expect(billCheckKey([line(1, null, 0), line(2, 2, 2)])).toBe('purchasing.bill.checkOrdered');
    expect(billCheckKey([line(3, 3, 1), line(1, null, 0)])).toBe('purchasing.bill.checkBoth');
  });
});

describe('what a part cost, by its bills', () => {
  test('the charges go by value, or by pieces on a bill of free parts', () => {
    expect(
      landedCosts([
        {
          charges: 40_000,
          lines: [
            { itemId: 'lcd', qty: 3, unitPrice: 100_000 },
            { itemId: 'battery', qty: 2, unitPrice: 50_000 },
          ],
        },
      ]),
    ).toEqual(
      new Map([
        ['lcd', 110_000],
        ['battery', 55_000],
      ]),
    );
    expect(
      landedCosts([
        {
          charges: 9_000,
          lines: [
            { itemId: 'glass', qty: 2, unitPrice: 0 },
            { itemId: 'lens', qty: 1, unitPrice: 0 },
          ],
        },
      ]),
    ).toEqual(
      new Map([
        ['glass', 3_000],
        ['lens', 3_000],
      ]),
    );
  });

  test('a discount larger than the ongkir lowers each part by its share of the value', () => {
    expect(
      landedCosts([
        {
          charges: 10_000,
          discount: 50_000,
          lines: [
            { itemId: 'lcd', qty: 3, unitPrice: 100_000 },
            { itemId: 'battery', qty: 2, unitPrice: 50_000 },
          ],
        },
      ]),
    ).toEqual(
      new Map([
        ['lcd', 90_000],
        ['battery', 45_000],
      ]),
    );
  });

  test('two bills for one part count by how many each billed, rounded half up', () => {
    expect(
      landedCosts([
        { charges: 0, lines: [{ itemId: 'lcd', qty: 3, unitPrice: 110_000 }] },
        { charges: 1, lines: [{ itemId: 'lcd', qty: 1, unitPrice: 130_000 }] },
      ]),
    ).toEqual(new Map([['lcd', 115_000]]));
    expect(landedCosts([{ charges: 0, lines: [{ itemId: 'lcd', qty: 2, unitPrice: 0 }] }])).toEqual(
      new Map([['lcd', 0]]),
    );
    expect(landedCosts([{ charges: 1, lines: [{ itemId: 'lcd', qty: 2, unitPrice: 0 }] }])).toEqual(
      new Map([['lcd', 1]]),
    );
  });
});

describe('the bill prices what arrived', () => {
  /** Each delivery as [part, pieces, price], sorted: deliveries in one moment have no order. */
  async function receipts(
    h: RepairHarness,
    orderId: string,
  ): Promise<[string, number, number | null][]> {
    const rows = (await h.purchasingQuery('orderCosts', { orderId }, h.storeOwnerId))
      .rows as ReceiptCostRow[];
    return rows
      .map((row): [string, number, number | null] => [row.name, row.qty, row.unitCost])
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  }
  const lines = (lcd: string, battery: string) => [
    { itemId: lcd, qty: 3, unitPrice: 100_000 },
    { itemId: battery, qty: 2, unitPrice: 50_000 },
  ];

  test('recorded, edited, joined by another bill and voided, the price follows', async () => {
    const h = await harness(7331);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const details = { supplierId, orderId, billedOn: BILLED_ON, charges: 40_000 };
    const { billId } = (await h.purchasing(
      'recordBill',
      { ...details, lines: lines(lcd, battery) },
      h.ownerId,
    )) as { billId: string };
    // The 2 LCDs that came before the bill: the nota's price plus their share of the ongkir.
    expect(await receipts(h, orderId)).toEqual([['LCD Redmi Note 10', 2, 110_000]]);
    const average = async (itemId: string) =>
      (
        (await h.queryInventory('itemCost', { itemId }, h.storeOwnerId)).rows[0] as {
          average: number | null;
        }
      ).average;
    expect(await average(lcd)).toBe(110_000);

    // Arriving after the bill, the batteries take its price; a price typed at receipt stands.
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: battery, qty: 2 }] },
      h.storeOwnerId,
    );
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: lcd, qty: 1, unitCost: 120_000 }] },
      h.storeOwnerId,
    );
    expect(await receipts(h, orderId)).toEqual([
      ['Baterai Redmi Note 10', 2, 55_000],
      ['LCD Redmi Note 10', 1, 120_000],
      ['LCD Redmi Note 10', 2, 110_000],
    ]);

    // The ongkir corrected away: every delivery comes back to the nota's price.
    await h.purchasing(
      'editBill',
      { ...details, billId, charges: 0, lines: lines(lcd, battery) },
      h.ownerId,
    );
    expect(await receipts(h, orderId)).toEqual([
      ['Baterai Redmi Note 10', 2, 50_000],
      ['LCD Redmi Note 10', 1, 100_000],
      ['LCD Redmi Note 10', 2, 100_000],
    ]);

    // A second nota for one more LCD weighs in by how many it billed.
    const second = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        billedOn: BILLED_ON,
        lines: [{ itemId: lcd, qty: 1, unitPrice: 140_000 }],
      },
      h.ownerId,
    )) as { billId: string };
    expect(await receipts(h, orderId)).toEqual([
      ['Baterai Redmi Note 10', 2, 50_000],
      ['LCD Redmi Note 10', 1, 110_000],
      ['LCD Redmi Note 10', 2, 110_000],
    ]);

    // Voided, the first bill leaves the second; voiding that too keeps the prices they set.
    await h.purchasing('voidBill', { billId, reason: 'Dobel' }, h.ownerId);
    expect(await receipts(h, orderId)).toEqual([
      ['Baterai Redmi Note 10', 2, 50_000],
      ['LCD Redmi Note 10', 1, 140_000],
      ['LCD Redmi Note 10', 2, 140_000],
    ]);
    await h.purchasing('voidBill', { billId: second.billId, reason: 'Salah' }, h.ownerId);
    expect(await receipts(h, orderId)).toEqual([
      ['Baterai Redmi Note 10', 2, 50_000],
      ['LCD Redmi Note 10', 1, 140_000],
      ['LCD Redmi Note 10', 2, 140_000],
    ]);
  });

  test('moved to another order, the bill stops pricing the first one', async () => {
    const h = await harness(7332);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const { orderId: otherId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: lcd, qty: 1 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    const details = {
      supplierId,
      billedOn: BILLED_ON,
      charges: 40_000,
      lines: lines(lcd, battery),
    };
    const { billId } = (await h.purchasing('recordBill', { ...details, orderId }, h.ownerId)) as {
      billId: string;
    };
    await h.purchasing(
      'receiveOrder',
      { orderId: otherId, lines: [{ itemId: lcd, qty: 1 }] },
      h.storeOwnerId,
    );
    await h.purchasing('editBill', { ...details, billId, orderId: otherId }, h.ownerId);
    // The first order's LCDs keep the price they had; the other order's take the bill's.
    expect(await receipts(h, orderId)).toEqual([['LCD Redmi Note 10', 2, 110_000]]);
    expect(await receipts(h, otherId)).toEqual([['LCD Redmi Note 10', 1, 110_000]]);
  });

  test('a discount on the nota comes off what is owed and off what each part cost, by value', async () => {
    const h = await harness(7336);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const details = { supplierId, orderId, billedOn: BILLED_ON };
    // Rp 400.000 of parts, Rp 10.000 ongkir, Rp 50.000 off: Rp 40.000 comes off the parts in all.
    const { billId } = (await h.purchasing(
      'recordBill',
      { ...details, charges: 10_000, discount: 50_000, lines: lines(lcd, battery) },
      h.ownerId,
    )) as { billId: string };
    expect(await bill(h, billId)).toMatchObject({
      charges: 10_000,
      discount: 50_000,
      total: 360_000,
      balance: 360_000,
    });
    expect(await receipts(h, orderId)).toEqual([['LCD Redmi Note 10', 2, 90_000]]);

    // Corrected to no discount, the parts cost the nota's price and their ongkir again.
    await h.purchasing(
      'editBill',
      { billId, ...details, charges: 10_000, discount: 0, lines: lines(lcd, battery) },
      h.ownerId,
    );
    expect(await bill(h, billId)).toMatchObject({ charges: 10_000, discount: 0, total: 410_000 });
    expect(await receipts(h, orderId)).toEqual([['LCD Redmi Note 10', 2, 102_500]]);

    // A discount is taken off the parts: more than they come to is refused, ongkir or not.
    await expectRefused(
      h.purchasing(
        'editBill',
        { billId, ...details, charges: 10_000, discount: 400_001, lines: lines(lcd, battery) },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('a bill whose ongkir would lift a part past any stock price is refused', async () => {
    const h = await harness(7334);
    const { supplierId, lcd, orderId } = await partlyArrived(h);
    const details = { supplierId, orderId, billedOn: BILLED_ON };
    await expectRefused(
      h.purchasing(
        'recordBill',
        {
          ...details,
          charges: 1_000_000_000,
          lines: [{ itemId: lcd, qty: 1, unitPrice: 1_000_000_000 }],
        },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    await h.purchasing(
      'recordBill',
      { ...details, charges: 1, lines: [{ itemId: lcd, qty: 1, unitPrice: 999_999_999 }] },
      h.ownerId,
    );
    expect(await receipts(h, orderId)).toEqual([['LCD Redmi Note 10', 2, 1_000_000_000]]);
  });

  test.each([
    ['offline', false, 7333],
    ['with the PIN refused by the server', true, 7334],
  ])(
    'on a device without bills or costs (%s), a receipt and a bill still go through',
    async (_, pinRefused, seed) => {
      let billsHere = true;
      let costsHere = true;
      const h = await harness(
        seed,
        (read) =>
          (read !== 'purchasing.bills' || billsHere) &&
          (read !== 'inventory.read_cost' || costsHere),
        pinRefused,
      );
      const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
      // Bills here, costs not: the bill is recorded and leaves the prices to a device that has them.
      costsHere = false;
      await h.purchasing(
        'recordBill',
        { supplierId, orderId, billedOn: BILLED_ON, charges: 40_000, lines: lines(lcd, battery) },
        h.ownerId,
      );
      // Neither here: the batteries come in, unpriced.
      billsHere = false;
      await h.purchasing(
        'receiveOrder',
        { orderId, lines: [{ itemId: battery, qty: 2 }] },
        h.storeOwnerId,
      );
      costsHere = true;
      expect(await receipts(h, orderId)).toEqual([
        ['Baterai Redmi Note 10', 2, null],
        ['LCD Redmi Note 10', 2, null],
      ]);
    },
  );
});

describe('a bill opened on an order', () => {
  const order = {
    id: 'o-1',
    orderNumber: 'PO-1',
    supplierId: 's-1',
    lines: [
      {
        itemId: 'lcd',
        name: 'LCD',
        qty: 3,
        received: 3,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
      {
        itemId: 'battery',
        name: 'Baterai',
        qty: 2,
        received: 2,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
      {
        itemId: 'camera',
        name: 'Kamera',
        qty: 1,
        received: 1,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
      {
        itemId: 'button',
        name: 'Tombol',
        qty: 4,
        received: 0,
        returned: 0,
        inPack: null,
        itemPack: null,
      },
    ],
    unordered: [],
    notaPhotos: [],
  } as unknown as OrderDetailRow;

  test('starts each part at the one price typed when it arrived', () => {
    const draft = billDraftFromOrder(order, [
      { itemId: 'lcd', unitCost: 850_000 },
      { itemId: 'lcd', unitCost: 850_000 },
      // Two deliveries at different prices: the bill's own price is not guessed.
      { itemId: 'battery', unitCost: 50_000 },
      { itemId: 'battery', unitCost: 55_000 },
      { itemId: 'camera', unitCost: null },
    ]);
    expect(draft.lines.map((line) => [line.itemId, line.qty, line.price])).toEqual([
      ['lcd', 3, '850.000'],
      ['battery', 2, ''],
      ['camera', 1, ''],
      ['button', 4, ''],
    ]);
  });

  test('the second bill of an order starts at what the first left out, and says so', async () => {
    const h = await harness(7331);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const runtime = {
      hasPermission: () => true,
      query: (name: string, input: unknown) =>
        h.purchasingQuery(name as never, input as never, h.ownerId),
    } as unknown as PurchasingRuntime;
    const opened = async () => {
      const order = (await h.purchasingQuery('getOrder', { orderId }, h.ownerId))
        .rows[0] as OrderDetailRow;
      return billDraftForOrder(runtime, order);
    };
    const record = (lines: readonly { itemId: string; qty: number }[]) =>
      h.purchasing(
        'recordBill',
        {
          supplierId,
          orderId,
          billedOn: BILLED_ON,
          lines: lines.map((line) => ({ ...line, unitPrice: 100_000 })),
        },
        h.ownerId,
      );
    expect(billedBeforeText(await opened())).toBeNull();
    await record([{ itemId: lcd, qty: 1 }]);
    const second = await opened();
    // Two of three LCDs came and one is billed.
    expect(second.lines.map((line) => [line.itemId, line.qty])).toEqual([
      [lcd, 1],
      [battery, 2],
    ]);
    expect(billedBeforeText(second)).toMatch(/hanya barang yang belum ditagih/);
    await record([
      { itemId: lcd, qty: 1 },
      { itemId: battery, qty: 2 },
    ]);
    // The LCD still to come is all that is left to bill.
    expect((await opened()).lines.map((line) => [line.itemId, line.qty])).toEqual([[lcd, 1]]);
    await record([{ itemId: lcd, qty: 1 }]);
    const last = await opened();
    expect(last.lines).toEqual([]);
    expect(billedBeforeText(last)).toMatch(/sudah ada di tagihan lain/);
  });

  test('a bill after one voided or moved away never starts at a price with its ongkir in', async () => {
    const h = await harness(7336);
    const { supplierId, lcd, battery, orderId } = await partlyArrived(h);
    const runtime = {
      hasPermission: () => true,
      query: (name: string, input: unknown) =>
        h.purchasingQuery(name as never, input as never, h.ownerId),
    } as unknown as PurchasingRuntime;
    const opened = async () => {
      const order = (await h.purchasingQuery('getOrder', { orderId }, h.ownerId))
        .rows[0] as OrderDetailRow;
      const { lines, charges, discount } = await billDraftForOrder(runtime, order);
      return {
        charges,
        discount,
        lines: lines.map((line) => [line.itemId, line.qty, line.price]),
      };
    };
    const details = {
      supplierId,
      orderId,
      billedOn: BILLED_ON,
      charges: 40_000,
      lines: [
        { itemId: lcd, qty: 2, unitPrice: 100_000 },
        { itemId: battery, qty: 2, unitPrice: 50_000 },
      ],
    };
    const record = async () =>
      ((await h.purchasing('recordBill', details, h.ownerId)) as { billId: string }).billId;

    const moved = await record();
    await h.purchasing('editBill', { ...details, billId: moved, orderId: null }, h.ownerId);
    const empty = await opened();
    expect(empty.lines.map(([, , price]) => price)).toEqual(['', '']);

    const voided = await record();
    await h.purchasing('voidBill', { billId: voided, reason: 'Salah nota' }, h.ownerId);
    expect(await opened()).toEqual({
      charges: '40.000',
      discount: '',
      lines: [
        [lcd, 2, '100.000'],
        [battery, 2, '50.000'],
      ],
    });
  });

  test('a nota page photographed twice brings its ongkir and discount once', async () => {
    const page = (at: string) => ({
      kind: 'read' as const,
      result: {
        reading: {
          supplier: null,
          number: null,
          date: null,
          // "close": the end of the first page taken closer, whose top shows no ongkir.
          lines: (at === 'top' ? ['LCD A', 'Baterai B', 'Kamera C'] : ['LCD A', 'Baterai B']).map(
            (text) => ({
              text: at === 'other' ? `${text} lain` : text,
              qty: 1,
              unitRp: 1_000,
              lineRp: 1_000,
              sure: true,
            }),
          ),
          totalRp: null,
          shippingRp: at === 'top' ? null : 25_000,
          discountRp: at === 'top' ? null : 10_000,
        },
        lineChecks: [true, true],
        totalCheck: null,
      },
    });
    const opened = (pages: readonly string[]) =>
      billDraftForOrder(
        {
          hasPermission: () => true,
          query: () => Promise.resolve({ rows: [] }),
          readNota: (mediaId: string) => Promise.resolve(page(mediaId)),
        } as unknown as PurchasingRuntime,
        {
          ...order,
          notaPhotos: pages.map((mediaId) => ({ mediaId })),
        } as unknown as OrderDetailRow,
      );
    expect(await opened(['one', 'again'])).toMatchObject({ charges: '25.000', discount: '10.000' });
    expect(await opened(['top', 'close'])).toMatchObject({ charges: '25.000', discount: '10.000' });
    expect(await opened(['one', 'other'])).toMatchObject({ charges: '50.000', discount: '20.000' });
  });

  test('the number and the date come off the nota when every page that prints them agrees', async () => {
    const now = Date.now();
    const daysAgo = (days: number) => storeDayOf(now - days * 86_400_000);
    const opened = (pages: readonly (readonly [number: string | null, date: string | null])[]) =>
      billDraftForOrder(
        {
          hasPermission: () => true,
          query: () => Promise.resolve({ rows: [] }),
          readNota: (at: string) =>
            Promise.resolve({
              kind: 'read' as const,
              result: {
                reading: {
                  supplier: null,
                  number: pages[Number(at)]![0],
                  date: pages[Number(at)]![1],
                  lines: [],
                  totalRp: null,
                },
                lineChecks: [],
                totalCheck: null,
              },
            }),
        } as unknown as PurchasingRuntime,
        {
          ...order,
          notaPhotos: pages.map((_, at) => ({ mediaId: String(at) })),
        } as unknown as OrderDetailRow,
      );
    expect(await opened([['SJ-01', daysAgo(1)]])).toMatchObject({
      supplierRef: 'SJ-01',
      billedDay: 'yesterday',
      fromPhoto: { number: true, day: true },
      notaPhotos: [{ mediaId: '0' }],
    });
    const older = await opened([
      ['SJ-01', daysAgo(5)],
      [null, null],
    ]);
    expect(older).toMatchObject({
      supplierRef: 'SJ-01',
      billedDay: 'other',
      fromPhoto: { number: true, day: true },
      // The order keeps the newest first; the bill shows the first page first.
      notaPhotos: [{ mediaId: '1' }, { mediaId: '0' }],
    });
    expect(storeDayOf(billedOnOf(older, now)!)).toBe(daysAgo(5));
    // Two notas, a day to come, or a year misread: left to type.
    expect(
      await opened([
        ['SJ-01', daysAgo(-3)],
        ['SJ-02', null],
      ]),
    ).toMatchObject({
      supplierRef: '',
      billedDay: 'today',
      billedOther: null,
      fromPhoto: { number: false, day: false },
    });
    // Only what was read is asked to be checked.
    expect(await opened([['SJ-01', daysAgo(400)]])).toMatchObject({
      billedDay: 'today',
      fromPhoto: { number: true, day: false },
    });
  });

  test('without costs every price starts empty', () => {
    expect(billDraftFromOrder(order).lines.every((line) => line.price === '')).toBe(true);
  });
});

describe('the nota date on the form', () => {
  const now = storeTime(2026, 12, 17, 8);
  test('another day is picked on the calendar; until one is, the form has no date', () => {
    const other = { ...EMPTY_BILL, billedDay: 'other' as const };
    expect(billedOnOf(other, now)).toBeNull();
    expect(billedOnOf({ ...other, billedOther: storeTime(2026, 12, 2) }, now)).toBe(
      storeTime(2026, 12, 2),
    );
    expect(billedOnOf(EMPTY_BILL, now)).toBe(storeTime(2026, 12, 17));
  });

  test('a bill dated before yesterday opens on that day, picked', () => {
    const row = { billedOn: storeTime(2026, 12, 2) } as BillDetailRow;
    const draft = billDraftOf({ ...row, dueOn: null, lines: [], charges: 0, discount: 0 }, now);
    expect(draft.billedDay).toBe('other');
    expect(draft.billedOther).toBe(storeTime(2026, 12, 2));
  });
});
