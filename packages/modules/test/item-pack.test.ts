// "Satuan beli": a part's supplier pack, and supplier bills written in packs while stock, costs and
// the order check stay in pieces.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import type { ItemDetailRow } from '../src/inventory/queries.js';
import {
  addLine,
  draftOf,
  EMPTY_ORDER,
  linePiecesText,
  orderedQtyText,
  orderInput,
  receiveHint,
  setLineUnit,
  setQty,
} from '../src/purchasing/order-form.js';
import { orderMessage } from '../src/purchasing/order-message.js';
import {
  addBillLine,
  billDraftFromOrder,
  billInput,
  billLinePiecesText,
  billLineText,
  EMPTY_BILL,
  setBillLine,
  setBillLineUnit,
} from '../src/purchasing/bills/bill-form.js';
import { billLineCheck, type BillDetailRow } from '../src/purchasing/bills/queries.js';
import { landedTotals } from '../src/purchasing/bills/landed.js';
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

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

const BILLED_ON = Date.UTC(2026, 10, 20);
const PAK = { name: 'Pak', size: 10 };

async function addItem(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
      itemId: string;
    }
  ).itemId;
}

async function item(h: RepairHarness, itemId: string): Promise<ItemDetailRow> {
  return (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as ItemDetailRow;
}

describe('a part’s Satuan beli', () => {
  test('set, changed and taken off by whoever keeps the part list; a cashier may not', async () => {
    const h = await harness(9101);
    const tg = await addItem(h, 'Tempered glass A14');
    expect((await item(h, tg)).pack).toBeNull();

    await h.runInventory('setItemPack', { itemId: tg, pack: PAK }, h.storeOwnerId);
    expect((await item(h, tg)).pack).toEqual(PAK);
    await h.runInventory(
      'setItemPack',
      { itemId: tg, pack: { name: ' Dus ', size: 50 } },
      h.storeOwnerId,
    );
    expect((await item(h, tg)).pack).toEqual({ name: 'Dus', size: 50 });

    const cashier = await h
      .runInventory('setItemPack', { itemId: tg, pack: null }, h.cashierId)
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(cashier).toBeInstanceOf(DomainError);
    expect((cashier as DomainError).code).toBe('PERMISSION_DENIED');

    await h.runInventory('setItemPack', { itemId: tg, pack: null }, h.storeOwnerId);
    expect((await item(h, tg)).pack).toBeNull();
  });

  test('a pack of one piece, or a nameless pack, is refused', async () => {
    const h = await harness(9102);
    const tg = await addItem(h, 'Tempered glass A14');
    for (const pack of [
      { name: 'Pak', size: 1 },
      { name: ' ', size: 10 },
    ]) {
      const err = await h.runInventory('setItemPack', { itemId: tg, pack }, h.storeOwnerId).then(
        () => null,
        (e: unknown) => e,
      );
      expect((err as DomainError).code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('a supplier bill written in packs', () => {
  test('counts pieces for the order check and prices each piece from the pack', async () => {
    const h = await harness(9103);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const tg = await addItem(h, 'Tempered glass A14');
    await h.runInventory('setItemPack', { itemId: tg, pack: PAK }, h.storeOwnerId);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: tg, qty: 30 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: tg, qty: 20 }] },
      h.storeOwnerId,
    );

    // 3 Pak at Rp 50.000 a Pak, with Rp 15.000 ongkir: 30 pieces at Rp 5.500.
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId,
        billedOn: BILLED_ON,
        charges: 15_000,
        lines: [{ itemId: tg, qty: 3, unitPrice: 50_000, pack: PAK }],
      },
      h.ownerId,
    )) as { billId: string };
    const row = (await h.purchasingQuery('getBill', { billId }, h.storeOwnerId))
      .rows[0] as BillDetailRow;
    expect(row.total).toBe(3 * 50_000 + 15_000);
    const [line] = row.lines;
    expect(line).toMatchObject({
      qty: 3,
      unitPrice: 50_000,
      amount: 150_000,
      pack: PAK,
      pieces: 30,
    });
    expect(billLineText(line!)).toBe('3 Pak × Rp 50.000 · 30 pcs');
    // 30 pieces billed, 20 arrived: 10 still to come.
    expect(billLineCheck(line!)).toEqual({ kind: 'notArrived', count: 10 });

    const costs = (await h.purchasingQuery('orderCosts', { orderId }, h.storeOwnerId))
      .rows as ReceiptCostRow[];
    expect(costs.map((c) => [c.qty, c.unitCost])).toEqual([[20, 5_500]]);

    // The pack written on the nota stays with it, even once the part's pack changes.
    await h.runInventory('setItemPack', { itemId: tg, pack: null }, h.storeOwnerId);
    const again = (await h.purchasingQuery('getBill', { billId }, h.storeOwnerId))
      .rows[0] as BillDetailRow;
    expect(again.lines[0]).toMatchObject({ pack: PAK, pieces: 30, itemPack: null });
  });

  test('more pieces than a line may hold is refused', async () => {
    const h = await harness(9104);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const tg = await addItem(h, 'Tempered glass A14');
    const err = await h
      .purchasing(
        'recordBill',
        {
          supplierId,
          orderId: null,
          billedOn: BILLED_ON,
          lines: [{ itemId: tg, qty: 10_000, unitPrice: 1, pack: { name: 'Dus', size: 100 } }],
        },
        h.ownerId,
      )
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect((err as DomainError).code).toBe('VALIDATION_FAILED');
  });
});

describe('a bill’s pack is one the part is bought in', () => {
  test('a size the part, its order or the bill never had is refused', async () => {
    const h = await harness(9105);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const tg = await addItem(h, 'Tempered glass A14');
    const bill = (pack: { name: string; size: number }, orderId: string | null = null) =>
      h
        .purchasing(
          'recordBill',
          {
            supplierId,
            orderId,
            billedOn: BILLED_ON,
            lines: [{ itemId: tg, qty: 1, unitPrice: 1_200_000, pack }],
          },
          h.ownerId,
        )
        .then(
          () => null,
          (e: unknown) => refusalKeyOf(e) ?? (e as DomainError).code,
        );
    // No pack on the part: a "Dus of 10.000" would make each piece cost Rp 120.
    expect(await bill({ name: 'Dus', size: 10_000 })).toBe('purchasing.refusal.wrongPack');
    await h.runInventory('setItemPack', { itemId: tg, pack: PAK }, h.storeOwnerId);
    expect(await bill({ name: 'Pak', size: 12 })).toBe('purchasing.refusal.wrongPack');
    expect(await bill(PAK)).toBeNull();
    // Ordered at Pak 10, then the part changes to Dus 12: a bill of that order may still be in Pak 10.
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId: tg, qty: 30, inPack: PAK }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.runInventory(
      'setItemPack',
      { itemId: tg, pack: { name: 'Dus', size: 12 } },
      h.storeOwnerId,
    );
    expect(await bill(PAK, orderId)).toBeNull();
    expect(await bill(PAK)).toBe('purchasing.refusal.wrongPack');
  });
});

describe('the bill form in packs', () => {
  const tg = { id: 'tg', name: 'Tempered glass A14', pack: PAK };

  test('a part with a pack is added in packs; switching keeps pieces and amount when they divide', () => {
    let draft = addBillLine(EMPTY_BILL, tg);
    expect(draft.lines[0]).toMatchObject({ qty: 1, inPacks: true, pack: PAK });
    draft = setBillLine(draft, 'tg', { qty: 3, price: '50.000' });
    expect(billLinePiecesText(draft.lines[0]!)).toBe('3 Pak = 30 pcs');
    expect(billInput(draft, BILLED_ON).lines).toEqual([
      { itemId: 'tg', qty: 3, unitPrice: 50_000, pack: PAK },
    ]);

    draft = setBillLineUnit(draft, 'tg', false);
    expect(draft.lines[0]).toMatchObject({ qty: 30, price: '5.000', inPacks: false });
    expect(billLinePiecesText(draft.lines[0]!)).toBeNull();
    expect(billInput(draft, BILLED_ON).lines[0]).toMatchObject({ qty: 30, pack: null });

    // 25 pieces are not whole packs: the count rounds and the price is typed again.
    draft = setBillLineUnit(setBillLine(draft, 'tg', { qty: 25 }), 'tg', true);
    expect(draft.lines[0]).toMatchObject({ qty: 3, price: '', inPacks: true });
  });

  test('a part bought by the piece offers no switch', () => {
    const draft = addBillLine(EMPTY_BILL, { id: 'lcd', name: 'LCD', pack: null });
    expect(draft.lines[0]).toMatchObject({ inPacks: false, pack: null });
    expect(setBillLineUnit(draft, 'lcd', true)).toEqual(draft);
  });
});

describe('landed cost in packs', () => {
  test('charges by value, pieces from the pack', () => {
    const costs = landedTotals([
      {
        charges: 10_000,
        lines: [
          { itemId: 'tg', qty: 2, unitPrice: 50_000, pack: { size: 10 } },
          { itemId: 'case', qty: 10, unitPrice: 10_000 },
        ],
      },
    ]);
    // Value 100.000 + 100.000: each takes half the ongkir.
    expect(costs.get('tg')).toEqual({ cost: 105_000, pieces: 20, unitCost: 5_250 });
    expect(costs.get('case')).toEqual({ cost: 105_000, pieces: 10, unitCost: 10_500 });
  });

  test('the parts add up to the nota to the rupiah', () => {
    const lines = ['lcd', 'baterai', 'konektor'].map((itemId) => ({
      itemId,
      qty: 1,
      unitPrice: 100_000,
    }));
    for (const adds of [{ charges: 10_000 }, { charges: 0, discount: 10_000 }]) {
      const costs = [...landedTotals([{ ...adds, lines }]).values()];
      expect(costs.reduce((sum, cost) => sum + cost.cost, 0)).toBe(
        300_000 + adds.charges - (adds.discount ?? 0),
      );
    }
  });
});

describe('a supplier order in packs', () => {
  test('keeps pieces, names the packs to the supplier, and a bill starts in packs', async () => {
    const h = await harness(9105);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: '081234567890', note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const tg = await addItem(h, 'Tempered glass A14');
    await h.runInventory('setItemPack', { itemId: tg, pack: PAK }, h.storeOwnerId);

    const notWhole = await h
      .purchasing(
        'draftOrder',
        { supplierId, note: null, lines: [{ itemId: tg, qty: 25, inPack: PAK }], place: true },
        h.storeOwnerId,
      )
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect((notWhole as DomainError).code).toBe('VALIDATION_FAILED');

    let draft = addLine(EMPTY_ORDER, { id: tg, name: 'Tempered glass A14', pack: PAK });
    draft = setQty({ ...draft, supplierId }, tg, 3);
    expect(linePiecesText(draft.lines[0]!)).toBe('3 Pak = 30 pcs');
    const { orderId } = (await h.purchasing(
      'draftOrder',
      orderInput(draft, true),
      h.storeOwnerId,
    )) as { orderId: string };
    const order = (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
      .rows[0] as OrderDetailRow;
    expect(order.lines[0]).toMatchObject({ qty: 30, inPack: PAK, itemPack: PAK });
    expect(orderedQtyText(order.lines[0]!)).toBe('3 Pak (30 pcs)');
    expect(orderMessage(order, null)).toContain('1. Tempered glass A14: 3 Pak (30 pcs)');
    // Reopened, the draft counts packs again; the receive hint names both.
    expect(draftOf(order).lines[0]).toMatchObject({ qty: 3, inPacks: true });
    expect(receiveHint(order.lines[0]!, 30)).toBe('Dipesan 3 Pak (30 pcs)');

    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId: tg, qty: 20 }] },
      h.storeOwnerId,
    );
    const arrived = (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
      .rows[0] as OrderDetailRow;
    expect(billDraftFromOrder(arrived).lines[0]).toMatchObject({ qty: 2, inPacks: true });
  });

  test('a draft switched from a pack to the same pieces is saved as pieces', async () => {
    const h = await harness(7461);
    const itemId = await addItem(h, 'Tempered glass A14');
    await h.runInventory('setItemPack', { itemId, pack: PAK }, h.storeOwnerId);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.storeOwnerId,
    )) as { supplierId: string };
    const draft = { supplierId, note: null, place: false };
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { ...draft, lines: [{ itemId, qty: 20, inPack: PAK }] },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'editOrder',
      { ...draft, orderId, lines: [{ itemId, qty: 20, inPack: null }] },
      h.storeOwnerId,
    );
    const saved = (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId))
      .rows[0] as OrderDetailRow;
    expect(saved.lines).toMatchObject([{ qty: 20, inPack: null }]);
  });

  test('a bill of an order whose part changed its pack starts in pieces, offering the pack now', () => {
    const order = {
      id: 'o',
      supplierId: 's',
      orderNumber: 'PO-K7Q-0001',
      lines: [{ itemId: 'tg', name: 'TG', qty: 30, received: 30, returned: 0, inPack: PAK }],
      unordered: [],
      notaPhotos: [],
    } as unknown as OrderDetailRow;
    const dus = { name: 'Dus', size: 12 };
    expect(billDraftFromOrder(order, [], new Map([['tg', dus]])).lines[0]).toMatchObject({
      qty: 30,
      inPacks: false,
      pack: dus,
    });
    expect(billDraftFromOrder(order, [], new Map([['tg', PAK]])).lines[0]).toMatchObject({
      qty: 3,
      inPacks: true,
      pack: PAK,
    });
  });

  test('a line never holds more pieces than an order or a bill takes', () => {
    const big = { name: 'Dus', size: 100 };
    const order = setQty(addLine(EMPTY_ORDER, { id: 'tg', name: 'TG', pack: big }), 'tg', 500);
    expect(order.lines[0]).toMatchObject({ qty: 100, inPacks: true });
    let bill = addBillLine(EMPTY_BILL, { id: 'tg', name: 'TG', pack: big });
    bill = setBillLine(bill, 'tg', { qty: 5_000 });
    expect(bill.lines[0]).toMatchObject({ qty: 1_000, inPacks: true });
    // 100.000 pieces are more than a line of pieces holds: it stays in packs.
    expect(setBillLineUnit(bill, 'tg', false).lines[0]).toMatchObject({
      qty: 1_000,
      inPacks: true,
    });
  });

  test('switching an order line keeps about the same pieces', () => {
    let draft = addLine(EMPTY_ORDER, { id: 'tg', name: 'TG', pack: PAK });
    draft = setLineUnit(setQty(draft, 'tg', 2), 'tg', false);
    expect(draft.lines[0]).toMatchObject({ qty: 20, inPacks: false });
    draft = setLineUnit(setQty(draft, 'tg', 24), 'tg', true);
    expect(draft.lines[0]).toMatchObject({ qty: 2, inPacks: true });
  });
});
