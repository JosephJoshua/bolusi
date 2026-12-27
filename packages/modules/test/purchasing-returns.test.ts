// Supplier returns ("Retur ke supplier", transfers-bills-returns.md, agreed 2026-11-25): an owner
// sends parts back to a supplier from stock or Rusak with a reason, and they leave at once. What
// comes of them closes the return: the supplier's replacement into stock, parts refused back where
// they were kept, or a credit note that lowers a bill or is held as the supplier's credit.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import inventoryEn from '../src/inventory/i18n/en.json' with { type: 'json' };
import inventoryId from '../src/inventory/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { foldCost, OWN_ITEM, type CostMovement } from '../src/inventory/cost.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { movementChange, movementTitle } from '../src/inventory/labels.js';
import type { ItemCostRow, ItemDetailRow } from '../src/inventory/queries.js';
import { serverStockCost } from '../src/index.js';
import type { BillDetailRow } from '../src/purchasing/bills/queries.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import type {
  ReturnCreditRow,
  ReturnDetailRow,
  ReturnRow,
} from '../src/purchasing/returns/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
  registerInventoryCatalog({ id: inventoryId, en: inventoryEn });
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

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(refusal);
}

/** A supplier, and an LCD with 5 on the shelf and 2 of them set aside in Rusak. */
async function setUp(h: RepairHarness) {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 7 }] }, h.storeOwnerId);
  await h.runInventory(
    'moveToRusak',
    { itemId, qty: 2, note: 'Layar bergaris', cause: 'store' },
    h.storeOwnerId,
  );
  return { supplierId, itemId };
}

async function part(h: RepairHarness, itemId: string): Promise<ItemDetailRow> {
  return (await h.queryInventory('getItem', { itemId }, h.ownerId)).rows[0] as ItemDetailRow;
}

async function returned(h: RepairHarness, returnId: string): Promise<ReturnDetailRow> {
  return (await h.purchasingQuery('getReturn', { returnId }, h.ownerId)).rows[0] as ReturnDetailRow;
}

async function send(
  h: RepairHarness,
  supplierId: string,
  lines: { itemId: string; qty: number; place?: 'stock' | 'rusak' }[],
  userId = h.ownerId,
) {
  return (await h.purchasing(
    'sendReturn',
    { supplierId, reason: 'Layar bergaris dari pabrik', lines },
    userId,
  )) as { returnId: string; returnNumber: string };
}

describe('sending parts back', () => {
  test('from Rusak by default: they leave at once, and the history names the return', async () => {
    const h = await harness(7601);
    const { supplierId, itemId } = await setUp(h);
    const { returnId, returnNumber } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    expect(returnNumber).toMatch(/^RT-[0-9A-Z]{3}-0001$/);

    const row = await part(h, itemId);
    expect([row.onHand, row.rusak]).toEqual([5, 0]);
    const out = row.movements[0]!;
    expect([movementTitle(out), movementChange(out)]).toEqual([
      `Retur ke supplier, ${returnNumber}`,
      '−2 Rusak',
    ]);

    const detail = await returned(h, returnId);
    expect(detail.lines).toMatchObject([{ itemId, place: 'rusak', sent: 2, open: 2 }]);
    expect([detail.sent, detail.open, detail.reason]).toEqual([2, 2, 'Layar bergaris dari pabrik']);
    const list = await h.purchasingQuery('listReturns', {}, h.ownerId);
    expect((list.rows as ReturnRow[]).map((r) => r.returnNumber)).toEqual([returnNumber]);
    // The Retur table finds it by its number or reason, and a supplier facet keeps it to theirs.
    const found = async (input: Record<string, unknown>) =>
      ((await h.purchasingQuery('listReturns', input, h.ownerId)).rows as ReturnRow[]).length;
    expect(await found({ text: returnNumber })).toBe(1);
    expect(await found({ text: 'bergaris' })).toBe(1);
    expect(await found({ text: 'baterai kembung' })).toBe(0);
    expect(await found({ supplierIds: [supplierId] })).toBe(1);
    expect(await found({ supplierIds: ['someone-else'] })).toBe(0);
  });

  test('never more than the place holds, never without a reason, and only with the permission', async () => {
    const h = await harness(7602);
    const { supplierId, itemId } = await setUp(h);
    await expectRefused(send(h, supplierId, [{ itemId, qty: 3 }]), 'VALIDATION_FAILED');
    await expectRefused(
      send(h, supplierId, [{ itemId, qty: 6, place: 'stock' }]),
      'VALIDATION_FAILED',
    );
    await expectRefused(
      h.purchasing(
        'sendReturn',
        { supplierId, reason: '  ', lines: [{ itemId, qty: 1 }] },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    // A Manajer buys and receives, but returns are the owner's unless a role is given them.
    expect(h.hasPermission(h.managerId, 'inventory.return_parts')).toBe(false);
    await expectRefused(
      send(h, supplierId, [{ itemId, qty: 1 }], h.managerId),
      'PERMISSION_DENIED',
    );
  });

  test('stock leaves only as the return lists it, once', async () => {
    const h = await harness(7603);
    const { supplierId, itemId } = await setUp(h);
    await send(h, supplierId, [{ itemId, qty: 2 }]);
    const moved = (await h.ownOps()).find((op) => op.type === 'inventory.stock_returned')!;
    // Again: refused, so the parts leave once.
    await expectRefused(
      h.checkRule(moved),
      'VALIDATION_FAILED',
      'inventory.refusal.alreadyRecorded',
    );
    const fresh = (change: Record<string, unknown>) =>
      ({
        ...moved,
        entityId: '01900000-0000-7000-8000-0000000006aa',
        payload: { ...(moved.payload as object), ...change },
      }) as SignedOperation;
    await h.db.deleteFrom('inventoryMovements').where('id', '=', moved.entityId).execute();
    // More than listed, from the other place, or by someone else.
    await expectRefused(
      h.checkRule(fresh({ qty: 3 })),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnMismatch',
    );
    await expectRefused(
      h.checkRule(fresh({ place: 'stock' })),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnMismatch',
    );
    await expectRefused(
      h.checkRule({ ...fresh({}), userId: h.managerId } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnMismatch',
    );
    await expect(h.checkRule(fresh({}))).resolves.toBeUndefined();
  });
  test('the server refuses more out of Rusak than it held then, whatever the device checked', async () => {
    const h = await harness(7604);
    const { supplierId, itemId } = await setUp(h);
    await send(h, supplierId, [{ itemId, qty: 2 }]);
    const moved = (await h.ownOps()).find((op) => op.type === 'inventory.stock_returned')!;
    // Rusak's 2 went back to stock first, as another phone may have done offline.
    await h.db.deleteFrom('inventoryMovements').where('id', '=', moved.entityId).execute();
    await h.runInventory('moveFromRusak', { itemId, qty: 2, note: 'Masih bagus' }, h.storeOwnerId);
    const restored = (await h.ownOps()).at(-1)!;
    const late = {
      ...moved,
      entityId: '01900000-0000-7000-8000-0000000006ab',
      timestamp: restored.timestamp + 1,
    } as SignedOperation;
    await expectRefused(
      h.checkRule(late),
      'VALIDATION_FAILED',
      'inventory.refusal.moreThanInRusak',
    );
  });
});

describe('settling a return', () => {
  test('only parts that really left come back', async () => {
    const h = await harness(7611);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    // A device that recorded the return but never took the parts out of stock.
    const moved = (await h.ownOps()).find((op) => op.type === 'inventory.stock_returned')!;
    await h.db.deleteFrom('inventoryMovements').where('id', '=', moved.entityId).execute();
    const before = await part(h, itemId);
    for (const outcome of ['refused', 'replaced'] as const) {
      await expectRefused(
        h.purchasing(
          'settleReturn',
          { returnId, outcome, lines: [{ itemId, qty: 1 }], note: null },
          h.ownerId,
        ),
        'VALIDATION_FAILED',
        'purchasing.refusal.moreThanOut',
      );
    }
    const after = await part(h, itemId);
    expect([after.onHand, after.rusak]).toEqual([before.onHand, before.rusak]);
  });

  test('replaced parts come into stock, refused ones go back to Rusak; the return closes', async () => {
    const h = await harness(7604);
    const { supplierId, itemId } = await setUp(h);
    const { returnId, returnNumber } = await send(h, supplierId, [{ itemId, qty: 2 }]);

    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'replaced', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    let row = await part(h, itemId);
    expect([row.onHand, row.rusak]).toEqual([6, 0]);
    expect(movementTitle(row.movements[0]!)).toBe(`Pengganti retur ${returnNumber}`);
    expect((await returned(h, returnId)).open).toBe(1);

    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: 'Garansi habis' },
      h.ownerId,
    );
    row = await part(h, itemId);
    expect([row.onHand, row.rusak]).toEqual([6, 1]);
    expect([movementTitle(row.movements[0]!), movementChange(row.movements[0]!)]).toEqual([
      `Ditolak supplier, ${returnNumber}`,
      '+1 Rusak',
    ]);

    const detail = await returned(h, returnId);
    expect(detail.open).toBe(0);
    expect(detail.lines).toMatchObject([{ replaced: 1, refused: 1, credited: 0, open: 0 }]);
    expect(detail.settlements.map((s) => [s.outcome, s.note, s.lines[0]!.qty])).toEqual([
      ['refused', 'Garansi habis', 1],
      ['replaced', null, 1],
    ]);
    expect((await h.purchasingQuery('listReturns', {}, h.ownerId)).rows).toEqual([]);
    expect(
      (await h.purchasingQuery('listReturns', { filter: 'all' }, h.ownerId)).rows,
    ).toHaveLength(1);

    // Nothing is out any more.
    await expectRefused(
      h.purchasing(
        'settleReturn',
        { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: null },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
  });

  test('credited parts close with the credit note, which pays down the bill it names', async () => {
    const h = await harness(7605);
    const { supplierId, itemId } = await setUp(h);
    const { billId } = (await h.purchasing(
      'recordBill',
      {
        supplierId,
        supplierRef: 'INV-1',
        billedOn: Date.UTC(2026, 10, 20),
        dueOn: null,
        lines: [{ itemId, qty: 7, unitPrice: 150_000 }],
      },
      h.ownerId,
    )) as { billId: string };
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);

    // Credit needs its note; and a note only goes with credited parts.
    await expectRefused(
      h.purchasing(
        'settleReturn',
        { returnId, outcome: 'credited', lines: [{ itemId, qty: 2 }], note: null },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
    );
    await h.purchasing(
      'settleReturn',
      {
        returnId,
        outcome: 'credited',
        lines: [{ itemId, qty: 2 }],
        note: null,
        credit: { amount: 300_000, billId, reference: 'CN-7' },
      },
      h.ownerId,
    );
    const bill = (await h.purchasingQuery('getBill', { billId }, h.ownerId))
      .rows[0] as BillDetailRow;
    expect([bill.total, bill.paid, bill.balance]).toEqual([1_050_000, 300_000, 750_000]);
    expect((await returned(h, returnId)).open).toBe(0);
    const credits = (await h.purchasingQuery('returnCredits', { returnId }, h.ownerId))
      .rows as ReturnCreditRow[];
    expect(credits).toMatchObject([{ amount: 300_000, billId, reference: 'CN-7' }]);
    // The parts stay gone: credit moves no stock.
    expect((await part(h, itemId)).rusak).toBe(0);
  });

  test('credit with no bill is held as the supplier’s credit', async () => {
    const h = await harness(7606);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 1 }]);
    await h.purchasing(
      'settleReturn',
      {
        returnId,
        outcome: 'credited',
        lines: [{ itemId, qty: 1 }],
        note: null,
        credit: { amount: 150_000, billId: null, reference: null },
      },
      h.ownerId,
    );
    const { rows } = await h.purchasingQuery('supplierCredit', { supplierId }, h.ownerId);
    expect(rows[0]).toEqual({ credit: 150_000, owed: 0 });
  });

  test('parts are credited only by whoever records bills, and a credit note needs its settlement', async () => {
    const h = await harness(7607);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    const settled = (await h.ownOps()).find((op) => op.type === 'purchasing.return_settled')!;
    const forged = {
      ...settled,
      entityId: '01900000-0000-7000-8000-0000000006bb',
      payload: { ...(settled.payload as object), outcome: 'credited' },
    } as SignedOperation;
    await expectRefused(
      h.checkRule(forged, undefined, { holdsPermission: () => Promise.resolve(false) }),
      'PERMISSION_DENIED',
      'purchasing.refusal.creditNotAllowed',
    );
    await expect(h.checkRule(forged)).resolves.toBeUndefined();
    // More than is still out: refused, as two owners settling offline would be.
    await expectRefused(
      h.checkRule({
        ...forged,
        payload: { ...(settled.payload as object), lines: [{ itemId, qty: 2 }] },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.moreThanOut',
    );
    // A credit note for a return follows its credited settlement: the later of two owners
    // crediting offline has its settlement refused, so its credit finds none and is refused too.
    const credit = (entityId: string) =>
      ({
        ...settled,
        type: 'purchasing.supplier_credited',
        entityType: 'purchasing_credit',
        entityId,
        payload: {
          supplierId,
          billId: null,
          returnId,
          amount: 50_000,
          reference: null,
          note: null,
        },
      }) as SignedOperation;
    for (const entityId of [forged.entityId, settled.entityId]) {
      await expectRefused(
        h.checkRule(credit(entityId)),
        'VALIDATION_FAILED',
        'purchasing.refusal.creditMissing',
      );
    }
  });

  test('a refused part comes back to Rusak only from a return; a replacement never does', async () => {
    const h = await harness(7608);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'replaced', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    const received = (await h.ownOps()).find((op) => op.type === 'inventory.stock_received')!;
    const into = (payload: Record<string, unknown>) =>
      ({
        ...received,
        entityId: '01900000-0000-7000-8000-0000000006cc',
        payload: { ...(received.payload as object), ...payload },
      }) as SignedOperation;
    await h.db.deleteFrom('inventoryMovements').where('id', '=', received.entityId).execute();
    await expectRefused(
      h.checkRule(into({ place: 'rusak' })),
      'VALIDATION_FAILED',
      'inventory.refusal.wrongSource',
    );
    await expectRefused(
      h.checkRule(
        into({
          source: { ...(received.payload as { source: object }).source, kind: 'return_refused' },
        }),
      ),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnMismatch',
    );
    await expect(h.checkRule(into({}))).resolves.toBeUndefined();
  });
});

describe('voiding a wrong credit note', () => {
  async function creditedReturn(h: RepairHarness, amount: number) {
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await h.purchasing(
      'settleReturn',
      {
        returnId,
        outcome: 'credited',
        lines: [{ itemId, qty: 2 }],
        note: null,
        credit: { amount, billId: null, reference: 'CN-9' },
      },
      h.ownerId,
    );
    const [credit] = (await h.purchasingQuery('returnCredits', { returnId }, h.ownerId))
      .rows as ReturnCreditRow[];
    const held = async () =>
      (
        (await h.purchasingQuery('supplierCredit', { supplierId }, h.ownerId)).rows[0] as {
          credit: number;
        }
      ).credit;
    return { supplierId, itemId, returnId, creditId: credit!.id, held };
  }

  test('the credit and its result go together, the parts are out again and settle anew', async () => {
    const h = await harness(7621);
    const { itemId, returnId, creditId, held } = await creditedReturn(h, 3_000_000);
    expect(await held()).toBe(3_000_000);

    await h.purchasing(
      'voidSupplierCredit',
      { creditId, reason: 'Salah ketik, seharusnya 300.000' },
      h.ownerId,
    );
    expect(await held()).toBe(0);
    let detail = await returned(h, returnId);
    expect([detail.open, detail.settlements]).toEqual([2, []]);
    const credits = (await h.purchasingQuery('returnCredits', { returnId }, h.ownerId))
      .rows as ReturnCreditRow[];
    expect(credits).toMatchObject([
      { id: creditId, amount: 3_000_000, voidReason: 'Salah ketik, seharusnya 300.000' },
    ]);
    expect(credits[0]!.voidedAt).not.toBeNull();
    // The parts stayed with the supplier: voiding moves no stock.
    expect((await part(h, itemId)).rusak).toBe(0);
    await expectRefused(
      h.purchasing('voidSupplierCredit', { creditId, reason: 'Lagi' }, h.ownerId),
      'VALIDATION_FAILED',
      'purchasing.refusal.creditVoided',
    );

    await h.purchasing(
      'settleReturn',
      {
        returnId,
        outcome: 'credited',
        lines: [{ itemId, qty: 2 }],
        note: null,
        credit: { amount: 300_000, billId: null, reference: 'CN-9' },
      },
      h.ownerId,
    );
    expect(await held()).toBe(300_000);
    detail = await returned(h, returnId);
    expect(detail.open).toBe(0);
  });

  test('refused once the supplier gave that credit back, and only for whoever records bills', async () => {
    const h = await harness(7622);
    const { supplierId, creditId } = await creditedReturn(h, 300_000);
    await expectRefused(
      h.purchasing('voidSupplierCredit', { creditId, reason: 'Salah' }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.purchasing(
      'receiveSupplierRefund',
      { supplierId, amount: 100_000, account: 'cash' },
      h.ownerId,
    );
    await expectRefused(
      h.purchasing('voidSupplierCredit', { creditId, reason: 'Salah' }, h.ownerId),
      'VALIDATION_FAILED',
      'purchasing.refusal.creditRefunded',
    );
  });

  test('a result is voided only as a credit’s, and a credit only once it stands', async () => {
    const h = await harness(7623);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    const settled = (await h.ownOps()).find((op) => op.type === 'purchasing.return_settled')!;
    await expectRefused(
      h.checkRule({
        ...settled,
        type: 'purchasing.return_settlement_voided',
        payload: { reason: 'Salah' },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.settlementNotCredit',
    );
    await expectRefused(
      h.checkRule({
        ...settled,
        type: 'purchasing.supplier_credit_voided',
        entityType: 'purchasing_credit',
        payload: { reason: 'Salah' },
      } as SignedOperation),
      'ENTITY_NOT_FOUND',
      'purchasing.refusal.creditNotFound',
    );
  });
});

describe('undoing an answer entered wrong', () => {
  const answered = async (
    h: RepairHarness,
    outcome: 'replaced' | 'refused',
    place: 'stock' | 'rusak' = 'rusak',
  ) => {
    const { supplierId, itemId } = await setUp(h);
    const { returnId, returnNumber } = await send(h, supplierId, [{ itemId, qty: 2, place }]);
    const { settlementId } = (await h.purchasing(
      'settleReturn',
      { returnId, outcome, lines: [{ itemId, qty: 2 }], note: null },
      h.ownerId,
    )) as { settlementId: string };
    const undo = (userId = h.ownerId, reason = 'Salah pilih') =>
      h.purchasing('undoReturnAnswer', { returnId, settlementId, reason }, userId);
    const held = async () => {
      const row = await part(h, itemId);
      return [row.onHand, row.rusak];
    };
    return { supplierId, itemId, returnId, returnNumber, settlementId, undo, held };
  };

  test('a replacement leaves stock, the parts are out again, and the history keeps it', async () => {
    const h = await harness(7650);
    const { itemId, returnId, returnNumber, settlementId, undo, held } = await answered(
      h,
      'replaced',
    );
    expect(await held()).toEqual([7, 0]);
    expect((await returned(h, returnId)).settlements).toMatchObject([{ reversible: true }]);
    await undo();
    expect(await held()).toEqual([5, 0]);
    const last = (await part(h, itemId)).movements[0]!;
    expect([movementTitle(last), movementChange(last)]).toEqual([
      `Hasil retur ${returnNumber} dibatalkan`,
      '−2',
    ]);
    const detail = await returned(h, returnId);
    expect([detail.open, detail.settlements]).toEqual([2, []]);
    expect(detail.undone).toMatchObject([
      {
        id: settlementId,
        outcome: 'replaced',
        reason: 'Salah pilih',
        lines: [{ itemId, qty: 2, name: 'LCD Redmi Note 10' }],
      },
    ]);
    await expectRefused(undo(), 'VALIDATION_FAILED', 'purchasing.refusal.answerUndone');
    // The right answer is then recorded as usual.
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 2 }], note: null },
      h.ownerId,
    );
    expect(await held()).toEqual([5, 2]);
  });

  test('refused parts leave the place they went back to', async () => {
    const h = await harness(7651);
    const rusak = await answered(h, 'refused');
    expect(await rusak.held()).toEqual([5, 2]);
    await rusak.undo();
    expect(await rusak.held()).toEqual([5, 0]);
    const h2 = await harness(7652);
    const stock = await answered(h2, 'refused', 'stock');
    expect(await stock.held()).toEqual([5, 2]);
    await stock.undo();
    expect(await stock.held()).toEqual([3, 2]);
  });

  test('owners only, and not once the parts moved on', async () => {
    const h = await harness(7653);
    const { itemId, returnId, undo } = await answered(h, 'replaced');
    await expectRefused(undo(h.managerId), 'PERMISSION_DENIED');
    await h.runInventory(
      'countStock',
      // Of 7, one is missing: 2 are still there, but a wrong answer's pieces already left with it.
      { counts: [{ itemId, counted: 6 }], note: 'Hilang' },
      h.storeOwnerId,
    );
    expect((await returned(h, returnId)).settlements).toMatchObject([{ reversible: false }]);
    await expectRefused(undo(), 'VALIDATION_FAILED', 'inventory.refusal.stockMovedOn');
  });

  test('an undo dated before its answer is refused: read in clock order it would undo nothing', async () => {
    const h = await harness(7655);
    const { settlementId, undo } = await answered(h, 'replaced');
    await undo();
    const ops = await h.ownOps();
    const undone = ops.find((op) => op.type === 'purchasing.return_answer_voided')!;
    const settled = ops.find((op) => op.type === 'purchasing.return_settled')!;
    // As the server judges it: the answer stands, its parts taken back out.
    const { at, ...answer } = await h.db
      .selectFrom('purchasingReturnUndone')
      .selectAll()
      .executeTakeFirstOrThrow()
      .then((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        storeId: row.storeId,
        returnId: row.returnId,
        outcome: row.outcome,
        note: row.note,
        userId: row.settledBy,
        at: row.settledAt,
      }));
    await h.db.deleteFrom('purchasingReturnUndone').execute();
    await h.db
      .insertInto('purchasingReturnSettlements')
      .values({ ...answer, at })
      .execute();
    await expectRefused(
      h.checkRule({ ...undone, timestamp: settled.timestamp - 1 } as SignedOperation),
      'VALIDATION_FAILED',
      'purchasing.refusal.answerBackdated',
    );
    await expect(h.checkRule(undone)).resolves.toBeUndefined();
    expect(settlementId).toBe(answer.id);
  });

  test('a device that sends the undo without its stock, or stock from the wrong place, is refused', async () => {
    const h = await harness(7654);
    const { itemId, settlementId, returnNumber } = await answered(h, 'refused');
    const settled = (await h.ownOps()).find((op) => op.type === 'purchasing.return_settled')!;
    await expectRefused(
      h.checkRule({
        ...settled,
        timestamp: settled.timestamp + 1,
        type: 'purchasing.return_answer_voided',
        payload: { reason: 'Salah' },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'inventory.refusal.notReversed',
    );
    const received = (await h.ownOps()).find((op) => op.type === 'inventory.stock_received')!;
    await expectRefused(
      h.checkRule({
        ...received,
        entityId: '01920000-0000-7000-8000-00000000beef',
        type: 'inventory.receipt_reversed',
        payload: {
          itemId,
          qty: 2,
          source: { kind: 'return_refused', id: settlementId, label: returnNumber },
        },
      } as SignedOperation),
      'VALIDATION_FAILED',
      'inventory.refusal.wrongSource',
    );
  });
});

describe('cancelling a return recorded by mistake', () => {
  const cancel = (
    h: RepairHarness,
    returnId: string,
    userId = h.ownerId,
    reason = 'Salah barang',
  ) => h.purchasing('cancelReturn', { returnId, reason }, userId);

  test('everything is back where it was kept, and the return stays as cancelled', async () => {
    const h = await harness(7660);
    const { supplierId, itemId } = await setUp(h);
    const second = (await h.runInventory(
      'addItem',
      { name: 'Baterai A12', code: null, fits: [] },
      h.ownerId,
    )) as { itemId: string };
    await h.runInventory(
      'countStock',
      { counts: [{ itemId: second.itemId, counted: 3 }] },
      h.storeOwnerId,
    );
    const { returnId, returnNumber } = await send(h, supplierId, [
      { itemId, qty: 2 },
      { itemId: second.itemId, qty: 1, place: 'stock' },
    ]);
    await cancel(h, returnId);
    const row = await part(h, itemId);
    expect([row.onHand, row.rusak]).toEqual([5, 2]);
    expect((await part(h, second.itemId)).onHand).toBe(3);
    expect(movementTitle(row.movements[0]!)).toBe(`Retur ${returnNumber} dibatalkan`);
    const detail = await returned(h, returnId);
    expect([detail.open, detail.cancelled]).toEqual([0, true]);
    expect(detail.settlements).toMatchObject([
      { outcome: 'cancelled', note: 'Salah barang', reversible: false },
    ]);
    const listed = async (filter: string) =>
      ((await h.purchasingQuery('listReturns', { filter }, h.ownerId)).rows as ReturnRow[]).map(
        (r) => r.cancelled,
      );
    expect([await listed('open'), await listed('all')]).toEqual([[], [true]]);
    // It is final: neither again, nor answered, nor undone.
    await expectRefused(
      cancel(h, returnId),
      'INVALID_TRANSITION',
      'purchasing.refusal.returnCancelled',
    );
    await expectRefused(
      h.purchasing(
        'undoReturnAnswer',
        { returnId, settlementId: detail.settlements[0]!.id, reason: 'Salah' },
        h.ownerId,
      ),
      'VALIDATION_FAILED',
      'purchasing.refusal.returnCancelled',
    );
  });

  test('only for whoever settles returns, with a reason, before any answer', async () => {
    const h = await harness(7661);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await expectRefused(cancel(h, returnId, h.managerId), 'PERMISSION_DENIED');
    await expectRefused(cancel(h, returnId, h.ownerId, '  '), 'VALIDATION_FAILED');
    const { settlementId } = (await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    )) as { settlementId: string };
    await expectRefused(
      cancel(h, returnId),
      'INVALID_TRANSITION',
      'purchasing.refusal.returnAnswered',
    );
    // Once that answer is undone, none of it is answered again.
    await h.purchasing(
      'undoReturnAnswer',
      { returnId, settlementId, reason: 'Salah pilih' },
      h.ownerId,
    );
    await cancel(h, returnId);
    expect((await returned(h, returnId)).cancelled).toBe(true);
  });

  test('a device that cancels part of a return, without why, or after an answer is refused', async () => {
    const h = await harness(7662);
    const { supplierId, itemId } = await setUp(h);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2 }]);
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    const settled = (await h.ownOps()).find((op) => op.type === 'purchasing.return_settled')!;
    const forged = (payload: object) =>
      ({
        ...settled,
        entityId: '01920000-0000-7000-8000-00000000beef',
        payload: {
          ...(settled.payload as object),
          outcome: 'cancelled',
          note: 'Salah',
          ...payload,
        },
      }) as SignedOperation;
    await expectRefused(
      h.checkRule(forged({})),
      'INVALID_TRANSITION',
      'purchasing.refusal.returnAnswered',
    );
    const other = await send(h, supplierId, [{ itemId, qty: 2, place: 'stock' }]);
    for (const payload of [
      { returnId: other.returnId },
      { returnId: other.returnId, note: null, lines: [{ itemId, qty: 2 }] },
    ]) {
      await expectRefused(
        h.checkRule(forged(payload)),
        'VALIDATION_FAILED',
        'purchasing.refusal.cancelIncomplete',
      );
    }
  });

  test('the parts come back at what they left at', async () => {
    const h = await harness(7663);
    const { supplierId, itemId } = await setUp(h);
    await h.runInventory('setOpeningCost', { itemId, unitCost: 100_000 }, h.ownerId);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2, place: 'stock' }]);
    await cancel(h, returnId);
    const back = (await h.ownOps()).filter((op) => op.type === 'inventory.stock_received').at(-1)!;
    expect(
      await serverStockCost(h.db, { tenantId: h.tenantId, storeId: h.storeId }, back.entityId),
    ).toEqual({ itemId, unitCost: 100_000, totalCost: null });
  });

  test('its order counts the pieces as here again', async () => {
    const h = await harness(7664);
    const { supplierId, itemId } = await setUp(h);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId, qty: 2 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing('receiveOrder', { orderId, lines: [{ itemId, qty: 3 }] }, h.storeOwnerId);
    const { returnId } = (await h.purchasing(
      'sendReturn',
      { supplierId, orderId, reason: 'Lebih', lines: [{ itemId, qty: 1, place: 'stock' }] },
      h.ownerId,
    )) as { returnId: string };
    const sentBack = async () =>
      (
        (await h.purchasingQuery('getOrder', { orderId, now: null }, h.ownerId)).rows[0] as {
          lines: { returned: number }[];
        }
      ).lines[0]!.returned;
    expect(await sentBack()).toBe(1);
    await cancel(h, returnId);
    expect(await sentBack()).toBe(0);
  });
});

describe('what returned parts cost', () => {
  const SYSTEM_USER = '01920000-0000-7000-8000-00000000c0de';
  test('refused or replaced, they come back at what they left at, not the average of that day', async () => {
    const h = await harness(7640);
    const { supplierId } = (await h.purchasing(
      'addSupplier',
      { name: 'Sumber Jaya', phone: null, note: null },
      h.ownerId,
    )) as { supplierId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD Redmi Note 10', code: null, fits: [] },
      h.ownerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 4 }] }, h.storeOwnerId);
    await h.runInventory('setOpeningCost', { itemId, unitCost: 100_000 }, h.ownerId);
    const { returnId } = await send(h, supplierId, [{ itemId, qty: 2, place: 'stock' }]);
    // A dearer delivery while they are away: 2 at Rp 100.000 and 2 at Rp 160.000.
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines: [{ itemId, qty: 2 }], place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'receiveOrder',
      { orderId, lines: [{ itemId, qty: 2, unitCost: 160_000 }] },
      h.storeOwnerId,
    );
    const average = async () =>
      ((await h.queryInventory('itemCost', { itemId }, h.storeOwnerId)).rows[0] as ItemCostRow)
        .average;
    expect(await average()).toBe(130_000);
    const scope = { tenantId: h.tenantId, storeId: h.storeId };
    const lastIn = async () =>
      (await h.ownOps()).filter((op) => op.type === 'inventory.stock_received').at(-1)!.entityId;
    // The server signs that price itself, and the rule takes it from the server alone.
    const serverPrices = async (movementId: string) => {
      const price = (await serverStockCost(h.db, scope, movementId))!;
      const op = {
        ...(await h.ownOps()).find((candidate) => candidate.entityId === movementId)!,
        type: 'inventory.stock_costed',
        entityType: 'inventory_cost',
        entityId: movementId,
        userId: SYSTEM_USER,
        payload: { ...price },
      } as SignedOperation;
      await expect(
        h.checkRule(op, undefined, {
          holdsPermission: () => Promise.resolve(false),
          bySystem: true,
        }),
      ).resolves.toBeUndefined();
    };

    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'refused', lines: [{ itemId, qty: 1 }], note: 'Garansi habis' },
      h.ownerId,
    );
    await serverPrices(await lastIn());
    expect(await serverStockCost(h.db, scope, await lastIn())).toEqual({
      itemId,
      unitCost: 100_000,
      totalCost: null,
    });
    await h.purchasing(
      'settleReturn',
      { returnId, outcome: 'replaced', lines: [{ itemId, qty: 1 }], note: null },
      h.ownerId,
    );
    await serverPrices(await lastIn());
    expect(await serverStockCost(h.db, scope, await lastIn())).toEqual({
      itemId,
      unitCost: 100_000,
      totalCost: null,
    });
  });

  const base = {
    qty: 0,
    place: 'stock',
    fromPlace: null,
    counted: null,
    unitCost: null,
    useId: null,
  } as const;
  const at = (n: number) => ({ id: `m${String(n)}`, at: n });

  test('parts back from a supplier come in at the average, not as a purchase waiting for its price', () => {
    const movements: CostMovement[] = [
      {
        ...base,
        ...at(1),
        kind: 'received',
        qty: 4,
        unitCost: 100_000,
        useKind: 'purchase_receipt',
      },
      { ...base, ...at(2), kind: 'sent', qty: -2, useKind: 'supplier_return' },
      { ...base, ...at(3), kind: 'received', qty: 1, useKind: 'return_replacement' },
      { ...base, ...at(4), kind: 'received', qty: 1, useKind: 'return_refused' },
      { ...base, ...at(5), kind: 'received', qty: 1, useKind: 'transfer_cancel' },
    ];
    const fold = foldCost(movements, OWN_ITEM);
    expect([fold.average, fold.unpriced]).toEqual([100_000, 0]);
    // A delivery still waits for its price.
    const unpriced = foldCost(
      [...movements, { ...base, ...at(6), kind: 'received', qty: 1, useKind: 'purchase_receipt' }],
      OWN_ITEM,
    );
    expect(unpriced.unpriced).toBe(1);
  });
});
