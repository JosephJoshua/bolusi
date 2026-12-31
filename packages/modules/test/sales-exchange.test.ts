// "Tukar barang" through the real runtime (product-scope.md, "POS: selling goods"): pieces brought
// back and other goods sold for them in one step. What the pieces were worth pays the new sale, no
// money leaves the store, and whatever they were worth beyond it is a refund like any other.
import { sql } from 'kysely';
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { registerMoneyCatalog } from '../src/money/i18n.js';
import enMoney from '../src/money/i18n/en.json' with { type: 'json' };
import idMoney from '../src/money/i18n/id.json' with { type: 'json' };
import type { DocumentMoney } from '../src/money/queries.js';
import { refundMethods } from '../src/money/refund.js';
import { priceCategoriesBasisOf, type PriceCategoryRow } from '../src/sales/index.js';
import type { SaleRow } from '../src/sales/queries.js';
import { giveBackOf } from '../src/sales/sale-cancel.js';
import { exchangeWorth } from '../src/sales/sale-exchange.js';
import { saleExchangeWhole } from '../src/sales/rules.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const SWAP = 'exchanged_sale';
const DAY = 24 * 60 * 60 * 1000;

let h: RepairHarness;
afterEach(async () => {
  // The books balance, and an exchange's value never stays between its two sales.
  const { rows } = await sql<{ net: number; astray: number }>`
    SELECT SUM(debit) - SUM(credit) AS net,
      COALESCE(SUM(CASE WHEN account = ${SWAP} THEN debit - credit ELSE 0 END), 0) AS astray
    FROM money_lines
  `.execute(h.db);
  await h.close();
  expect(Number(rows[0]!.net)).toBe(0);
  expect(Number(rows[0]!.astray)).toBe(0);
});

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(refusal);
}

interface Shop {
  readonly softcase: string;
  readonly charger: string;
  readonly cable: string;
}

/** A softcase (Rp 35.000), a charger (Rp 120.000) and a cable (Rp 20.000), five of each. */
async function shop(): Promise<Shop> {
  const basis = priceCategoriesBasisOf(
    (await h.salesQuery('priceCategories', {}, h.ownerId)).rows as unknown as PriceCategoryRow[],
  );
  await h.sales(
    'setPriceCategories',
    { basis, umum: { name: 'Umum', bonLimit: 1_000_000 }, others: [] },
    h.ownerId,
  );
  const add = async (name: string, price: number) => {
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    await h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);
    return itemId;
  };
  return {
    softcase: await add('Softcase iPhone 13', 35_000),
    charger: await add('Charger Samsung 25W', 120_000),
    cable: await add('Kabel USB-C', 20_000),
  };
}

interface Sold {
  readonly saleId: string;
  readonly saleNumber: string;
  readonly total: number;
}

const cash = (amount: number) => ({ account: 'cash', amount });

const sell = async (input: Record<string, unknown>): Promise<Sold> =>
  (await h.sales('recordSale', { customerId: null, ...input }, h.cashierId)) as Sold;

const back = (saleId: string, itemId: string, extra: Record<string, unknown> = {}) => ({
  saleId,
  reason: 'Salah tipe HP',
  lines: [{ itemId, qty: 1, damaged: false, ...extra }],
});

const swap = async (
  from: Record<string, unknown>,
  sale: Record<string, unknown>,
  by = h.cashierId,
) =>
  (await h.sales(
    'exchangeSale',
    { back: from, sale: { customerId: null, ...sale } },
    by,
  )) as Sold & {
    left: number;
  };

const yohana = async (): Promise<string> =>
  (
    (await h.sales('addSaleCustomer', { name: 'Yohana', phone: '081234567890' }, h.cashierId)) as {
      customerId: string;
    }
  ).customerId;

const saleRow = async (saleId: string): Promise<SaleRow> =>
  (await h.salesQuery('sale', { saleId }, h.cashierId)).rows[0] as unknown as SaleRow;

const money = async (saleId: string) =>
  (await h.moneyQuery('documentMoney', { kind: 'sales.sale', id: saleId }, h.storeOwnerId))
    .rows[0] as { balance: number; charged: number; reduced: number };

const onHand = async (itemId: string): Promise<number> =>
  (
    (await h.queryInventory('getItem', { itemId }, h.cashierId)).rows[0] as unknown as {
      onHand: number;
    }
  ).onHand;

/** What the drawer should hold. */
const drawer = async (): Promise<number> =>
  Number(
    (
      await sql<{ net: number }>`
        SELECT COALESCE(SUM(debit - credit), 0) AS net FROM money_lines WHERE account = 'cash'
      `.execute(h.db)
    ).rows[0]!.net,
  );

const ops = async (type: string): Promise<SignedOperation[]> =>
  (await h.ownOps()).filter((op) => op.type === type);

const withPayload = (op: SignedOperation, patch: Record<string, unknown>): SignedOperation =>
  ({
    ...op,
    id: h.photo(1).mediaId,
    payload: { ...(op.payload as object), ...patch },
  }) as SignedOperation;

describe('Tukar barang', () => {
  test('a cashier swaps a piece for dearer goods: only the difference is paid', async () => {
    h = await openRepairHarness(7401);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const sale = await swap(back(old.saleId, s.softcase), {
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: [cash(85_000)],
    });
    expect(sale).toMatchObject({ total: 120_000, left: 0 });
    expect(await onHand(s.softcase)).toBe(5);
    expect(await onHand(s.charger)).toBe(4);
    expect(await drawer()).toBe(120_000);
    // Neither sale owes or is owed anything, and each names the other.
    expect((await money(old.saleId)).balance).toBe(0);
    expect((await money(sale.saleId)).balance).toBe(0);
    expect(await saleRow(old.saleId)).toMatchObject({
      returnedAmount: 35_000,
      returns: [{ exchange: { saleId: sale.saleId, saleNumber: sale.saleNumber } }],
      exchangedFrom: null,
    });
    expect((await saleRow(sale.saleId)).exchangedFrom).toEqual({
      saleId: old.saleId,
      saleNumber: old.saleNumber,
    });
    // The new sale is one like any other: cancelled, its pieces go back and its money waits.
    const [exchanged] = await ops('sales.sale_exchanged');
    await expect(saleExchangeWhole(exchanged!, h.db)).resolves.toBeUndefined();
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect((await money(sale.saleId)).balance).toBe(-120_000);
  });

  test('goods of the same worth need no payment, and a damaged piece goes to Rusak', async () => {
    h = await openRepairHarness(7402);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 2 }], payments: [cash(70_000)] });
    await swap(back(old.saleId, s.softcase, { damaged: true, cause: 'supplier' }), {
      lines: [{ itemId: s.softcase, qty: 1 }],
      payments: [],
    });
    expect(await onHand(s.softcase)).toBe(2);
    expect(await drawer()).toBe(70_000);
    const [moved] = await ops('inventory.item_exchanged');
    expect(moved!.payload).toMatchObject({ damaged: true, cause: 'supplier' });
  });

  test('what is still owed on bon comes down first; only what was paid pays the new goods', async () => {
    h = await openRepairHarness(7403);
    const s = await shop();
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Yohana', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    const old = await sell({
      customerId,
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: [cash(50_000)],
      bon: 70_000,
    });
    const sale = await swap(back(old.saleId, s.charger), {
      customerId,
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: [cash(70_000)],
    });
    expect((await money(old.saleId)).balance).toBe(0);
    expect((await money(sale.saleId)).balance).toBe(0);
    expect(await drawer()).toBe(120_000);
  });

  test('cheaper goods leave the rest for whoever may refund, never for the counter', async () => {
    h = await openRepairHarness(7404);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const cheaper = { lines: [{ itemId: s.cable, qty: 1 }], payments: [] };
    // Else a seller could take a piece back "to swap" and leave the rest of its price off the bill.
    await expectRefused(
      swap(back(old.saleId, s.softcase), cheaper),
      'sales.refusal.returnOverLimit',
    );
    const sale = await swap(back(old.saleId, s.softcase), cheaper, h.managerId);
    expect(sale.left).toBe(15_000);
    expect((await money(sale.saleId)).balance).toBe(0);
    expect((await money(old.saleId)).balance).toBe(-15_000);
    const refund = {
      document: { kind: 'sales.sale', id: old.saleId, label: old.saleNumber },
      account: 'cash',
      amount: 15_000,
      reason: 'Selisih tukar',
      reference: null,
    };
    await expectRefused(h.money('refund', refund, h.cashierId), 'money.refusal.refundAboveCredit');
    await h.money('refund', refund, h.managerId);
    expect((await money(old.saleId)).balance).toBe(0);
    expect(await drawer()).toBe(20_000);
  });

  test('a bon is never lowered by swapping its goods for cheaper ones at the counter', async () => {
    h = await openRepairHarness(7410, undefined, { managerLimits: { perRecord: 30_000 } });
    const s = await shop();
    const customerId = await yohana();
    const old = await sell({
      customerId,
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: [],
      bon: 120_000,
    });
    const cheap = (bon: number) => ({
      customerId,
      lines: [{ itemId: s.cable, qty: 1 }],
      payments: bon === 0 ? [cash(20_000)] : [],
      bon,
    });
    for (const by of [h.cashierId, h.managerId]) {
      await expectRefused(
        swap(back(old.saleId, s.charger), cheap(20_000), by),
        'sales.refusal.returnOverLimit',
      );
      await expectRefused(
        swap(back(old.saleId, s.charger), cheap(0), by),
        'sales.refusal.returnOverLimit',
      );
    }
    expect((await money(old.saleId)).balance).toBe(120_000);
    await swap(back(old.saleId, s.charger), cheap(20_000), h.storeOwnerId);
    expect((await money(old.saleId)).balance).toBe(0);
  });

  test('swaps for less count together against a manager’s limit', async () => {
    h = await openRepairHarness(7414, undefined, { managerLimits: { perRecord: 30_000 } });
    const s = await shop();
    const customerId = await yohana();
    const old = await sell({
      customerId,
      lines: [{ itemId: s.softcase, qty: 4 }],
      payments: [],
      bon: 140_000,
    });
    const one = () =>
      swap(
        back(old.saleId, s.softcase),
        { customerId, lines: [{ itemId: s.cable, qty: 1 }], payments: [], bon: 20_000 },
        h.managerId,
      );
    // Rp 15.000 less each, within Rp 30.000 twice.
    await one();
    await one();
    await expectRefused(one(), 'sales.refusal.returnOverLimit');
  });

  test('what the goods brought back were worth pays before any bon', async () => {
    h = await openRepairHarness(7415);
    const s = await shop();
    const customerId = await yohana();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const held = new Set((await h.ownOps()).map((op) => op.id));
    const made = await h.attempt(async () => {
      await swap(back(old.saleId, s.softcase), {
        customerId,
        lines: [{ itemId: s.softcase, qty: 1 }],
        payments: [],
      });
      return (await h.ownOps()).filter((op) => !held.has(op.id));
    });
    // A changed app leaves the worth on the old sale and puts the new one on bon, to have the
    // counter hand the "overpayment" out of the drawer.
    const forged = made
      .filter((op) => (op.payload as { account?: string }).account !== SWAP)
      .map((op) => (op.type === 'sales.sale_recorded' ? withPayload(op, { bon: 35_000 }) : op));
    expect(forged.length).toBeLessThan(made.length);
    const push = h.attempt(async () => {
      for (const [at, op] of forged.entries()) {
        const one = { ...op, seq: op.seq + 1_000 };
        await h.checkRule(one);
        await h.deliverPulled(one, 1_000 + at);
      }
    });
    await expectRefused(push, 'sales.refusal.notPaid');
  });

  test('a piece swapped for the same piece is nobody’s refund, though its sale was rounded up', async () => {
    h = await openRepairHarness(7416);
    const s = await shop();
    await h.sales('setCashRounding', { step: 100 }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      { itemId: s.softcase, prices: [{ categoryId: h.tenantId, price: 35_050 }] },
      h.ownerId,
    );
    const old = await sell({
      lines: [{ itemId: s.softcase, qty: 1 }],
      payments: [cash(35_100)],
      rounding: 50,
    });
    const sale = await swap(back(old.saleId, s.softcase), {
      lines: [{ itemId: s.softcase, qty: 1 }],
      payments: [],
    });
    expect(sale.total).toBe(35_050);
  });

  test('a cancelled swap gives back in cash what the goods brought back paid of it', async () => {
    initI18n({ locale: 'id' });
    registerMoneyCatalog({ id: idMoney, en: enMoney });
    h = await openRepairHarness(7413);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.cable, qty: 1 }], payments: [cash(20_000)] });
    const sale = await swap(back(old.saleId, s.cable), {
      lines: [{ itemId: s.cable, qty: 1 }],
      payments: [],
    });
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.managerId);
    const paid = (await money(sale.saleId)) as unknown as DocumentMoney;
    // No method holds the goods' worth: it is offered as cash of the drawer, never as "Tukar barang".
    expect(refundMethods(paid, [], [], true)).toMatchObject([{ account: 'cash', limit: 20_000 }]);
    expect(refundMethods(paid, [], [], false)).toEqual([]);
    const drawers = new Set(['cash']);
    expect(giveBackOf(paid, drawers, drawers, 'cash')).toMatchObject({
      cash: [{ account: 'cash', amount: 20_000 }],
      other: 0,
    });
    expect(giveBackOf(paid, drawers, drawers)).toMatchObject({ cash: [], other: 20_000 });
    // The manager's limit of Rp 30.000 counts it once: taken off the bill and handed out in cash.
    await h.money(
      'refund',
      {
        document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
        account: 'cash',
        amount: 20_000,
        reason: 'Batal',
        reference: null,
      },
      h.managerId,
    );
    expect((await money(sale.saleId)).balance).toBe(0);
    expect(await drawer()).toBe(0);
  });

  test('the counter gives back what a bon was overpaid, though its goods were once swapped', async () => {
    h = await openRepairHarness(7412);
    const s = await shop();
    const customerId = await yohana();
    const old = await sell({
      customerId,
      lines: [
        { itemId: s.charger, qty: 1 },
        { itemId: s.cable, qty: 1 },
      ],
      payments: [cash(50_000)],
      bon: 90_000,
    });
    await swap(back(old.saleId, s.cable), {
      customerId,
      lines: [{ itemId: s.cable, qty: 1 }],
      payments: [cash(20_000)],
    });
    const document = { kind: 'sales.sale', id: old.saleId, label: old.saleNumber };
    await h.money('receivePayments', { document, payments: [cash(80_000)] }, h.cashierId);
    expect((await money(old.saleId)).balance).toBe(-10_000);
    await h.money(
      'refund',
      { document, account: 'cash', amount: 10_000, reason: 'Kembalian', reference: null },
      h.cashierId,
    );
    expect((await money(old.saleId)).balance).toBe(0);
  });

  test('only within the return days, only pieces still out, and only with goods that exist', async () => {
    h = await openRepairHarness(7405);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const same = { lines: [{ itemId: s.softcase, qty: 1 }], payments: [] };
    await expect(
      swap({ ...back(old.saleId, s.softcase, { qty: 2 }) }, same),
    ).rejects.toBeInstanceOf(DomainError);
    // Paying less than the difference takes nothing back.
    await expect(
      swap(back(old.saleId, s.softcase), {
        lines: [{ itemId: s.charger, qty: 1 }],
        payments: [cash(10_000)],
      }),
    ).rejects.toBeInstanceOf(DomainError);
    expect((await saleRow(old.saleId)).returns).toEqual([]);
    h.advance(8 * DAY);
    await expectRefused(swap(back(old.saleId, s.softcase), same), 'sales.refusal.pastReturnDays');
    await swap(back(old.saleId, s.softcase), same, h.storeOwnerId);
    // Once swapped, the piece cannot come back again.
    await expect(swap(back(old.saleId, s.softcase), same, h.storeOwnerId)).rejects.toBeInstanceOf(
      DomainError,
    );
  });

  test('a swap made offline stands after another device cancelled what the sale was paid with', async () => {
    h = await openRepairHarness(7407);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const [paid] = await ops('money.payment_received');
    const held = new Set((await h.ownOps()).map((op) => op.id));
    const offline = await h.attempt(async () => {
      await swap(back(old.saleId, s.softcase), {
        lines: [{ itemId: s.softcase, qty: 1 }],
        payments: [],
      });
      return (await h.ownOps()).filter((op) => !held.has(op.id));
    });
    await h.money('voidPayment', { entryId: paid!.entityId, reason: 'Salah' }, h.storeOwnerId);

    const push = (heard: boolean) =>
      h.attempt(async () => {
        for (const [at, made] of offline.entries()) {
          // Another device's work, so numbered by itself.
          const op = { ...made, seq: made.seq + 1_000 };
          await h.checkRule(op, undefined, {
            unheard: (ids) =>
              Promise.resolve(new Set(heard ? [] : ids.filter((id) => id === paid!.entityId))),
          });
          await h.deliverPulled(op, 1_000 + at);
        }
        return money(old.saleId);
      });
    // The goods are swapped, and the first sale is still to be paid, as after the cancel alone.
    expect((await push(false)).balance).toBe(35_000);
    await expectRefused(push(true), 'money.refusal.notExchanged');
  });

  test('a swap cart set aside is worth what its sale stands at when it is taken up again', async () => {
    h = await openRepairHarness(7412);
    const s = await shop();
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Yohana', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    const old = await sell({
      customerId,
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: [],
      bon: 120_000,
    });
    const document = { kind: 'sales.sale', id: old.saleId, label: old.saleNumber };
    const { lines } = back(old.saleId, s.charger);
    const worth = async () =>
      exchangeWorth(
        lines,
        await saleRow(old.saleId),
        100,
        Math.max(0, (await money(old.saleId)).balance),
      );
    expect(await worth()).toEqual({ credit: 0, offBon: 120_000 });
    // The bon is lowered and paid while the cart waits: nothing is owed twice.
    await h.money(
      'reduceCharge',
      { document, amount: 20_000, reason: 'Pelanggan lama' },
      h.storeOwnerId,
    );
    await h.money('receivePayments', { document, payments: [cash(100_000)] }, h.cashierId);
    expect(await worth()).toEqual({ credit: 100_000, offBon: 0 });
    await swap(
      { saleId: old.saleId, reason: 'Salah tipe HP', lines },
      {
        customerId,
        lines: [{ itemId: s.charger, qty: 1 }],
        payments: [cash(20_000)],
      },
    );
  });

  test('goods an owner already lowered the price of pay only for what is still billed', async () => {
    h = await openRepairHarness(7408);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.charger, qty: 1 }], payments: [cash(120_000)] });
    const document = { kind: 'sales.sale', id: old.saleId, label: old.saleNumber };
    const same = (paid: number) => ({
      lines: [{ itemId: s.charger, qty: 1 }],
      payments: paid === 0 ? [] : [cash(paid)],
    });
    // A swap made before the owner's Rp 60.000 back was heard of, worth the full price.
    const held = new Set((await h.ownOps()).map((op) => op.id));
    const forged = await h.attempt(async () => {
      await swap(back(old.saleId, s.charger), same(0));
      return (await h.ownOps()).filter((op) => !held.has(op.id));
    });
    await h.money(
      'refund',
      { document, account: 'cash', amount: 60_000, reason: 'Lecet', reference: null },
      h.storeOwnerId,
    );
    expect((await saleRow(old.saleId)).left).toBe(60_000);
    const forgedOf = (type: string) => forged.find((op) => op.type === type)!;
    await expect(h.checkRule(forgedOf('sales.sale_exchanged'))).rejects.toBeInstanceOf(DomainError);

    await expect(swap(back(old.saleId, s.charger), same(0))).rejects.toBeInstanceOf(DomainError);
    const sale = await swap(back(old.saleId, s.charger), same(60_000));
    expect((await money(old.saleId)).balance).toBe(0);
    expect((await money(sale.saleId)).balance).toBe(0);
    expect(await drawer()).toBe(120_000);
    // Taken back at once: everything the customer paid, and no more, is theirs again.
    await h.sales('cancelSale', { saleId: sale.saleId, reason: 'Batal' }, h.storeOwnerId);
    expect((await money(sale.saleId)).balance).toBe(-120_000);
    expect(await onHand(s.charger)).toBe(5);
  });

  test('goods that came back before the counter heard their bill was lowered stand, flagged', async () => {
    h = await openRepairHarness(7414, undefined, { managerLimits: { perRecord: 30_000 } });
    const s = await shop();
    const owner = {
      refund: (document: object) =>
        h.money(
          'refund',
          { document, account: 'cash', amount: 20_000, reason: 'Lecet', reference: null },
          h.storeOwnerId,
        ),
      lower: (document: object) =>
        h.money(
          'reduceCharge',
          { document, amount: 20_000, reason: 'Pelanggan lama' },
          h.storeOwnerId,
        ),
    };
    for (const lowered of ['refund', 'lower'] as const) {
      for (const step of ['swap', 'return', 'cancel'] as const) {
        const old = await sell({
          lines: [{ itemId: s.charger, qty: 1 }],
          payments: [cash(120_000)],
        });
        const document = { kind: 'sales.sale', id: old.saleId, label: old.saleNumber };
        const held = new Set((await h.ownOps()).map((op) => op.id));
        h.advance(60_000);
        const offline = await h.attempt(async () => {
          if (step === 'swap') {
            await swap(back(old.saleId, s.charger), {
              lines: [{ itemId: s.charger, qty: 1 }],
              payments: [],
            });
          } else {
            await h.sales(
              step === 'return' ? 'returnSale' : 'cancelSale',
              step === 'return'
                ? back(old.saleId, s.charger)
                : { saleId: old.saleId, reason: 'Salah' },
              h.storeOwnerId,
            );
          }
          return (await h.ownOps()).filter((op) => !held.has(op.id));
        });
        await owner[lowered](document);
        const drops = (await h.ownOps())
          .filter((op) => !held.has(op.id) && op.type === 'money.charge_reduced')
          .map((op) => op.entityId);
        const push = (heard: boolean) =>
          h.attempt(async () => {
            const stands: string[] = [];
            for (const [at, made] of offline.entries()) {
              const op = { ...made, seq: made.seq + 1_000 };
              await h.checkRule(op, undefined, {
                unheard: (ids) =>
                  Promise.resolve(new Set(heard ? [] : ids.filter((id) => drops.includes(id)))),
                stands: (refusal) => void stands.push(`${op.type} ${refusal}`),
              });
              await h.deliverPulled(op, 1_000 + at);
            }
            return { stands, returns: (await saleRow(old.saleId)).returns.length };
          });
        const type = step === 'swap' ? 'money.charge_exchanged' : 'money.charge_reduced';
        expect(await push(false)).toEqual({
          stands: [`${type} money.refusal.aboveCharged`],
          returns: step === 'cancel' ? 0 : 1,
        });
        // A phone that had heard takes back only what is still billed.
        await expectRefused(
          push(true),
          step === 'cancel' ? 'money.refusal.aboveCharged' : 'sales.refusal.wrongReturnAmount',
        );
        // Lowering the bill by hand records nothing that already happened: it is refused, heard or not.
        const byHand = {
          ...offline.find((op) => op.type === 'money.charge_reduced' || op.type === type)!,
          type: 'money.charge_reduced',
          payload: { document, amount: 120_000, reason: 'Pelanggan lama' },
        } as SignedOperation;
        await expectRefused(
          h.checkRule(byHand, undefined, { unheard: (ids) => Promise.resolve(new Set(ids)) }),
          'money.refusal.aboveCharged',
        );
      }
    }
  });

  test('the server takes no more off a sale for a swap than is still billed on it', async () => {
    h = await openRepairHarness(7409);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const held = new Set((await h.ownOps()).map((op) => op.id));
    const offline = await h.attempt(async () => {
      await swap(back(old.saleId, s.softcase), {
        lines: [{ itemId: s.softcase, qty: 1 }],
        payments: [],
      });
      return (await h.ownOps()).filter((op) => !held.has(op.id));
    });
    const upTo = offline.findIndex((op) => op.type === 'money.charge_exchanged');
    for (const [at, made] of offline.slice(0, upTo).entries()) {
      await h.deliverPulled({ ...made, seq: made.seq + 1_000 }, 1_000 + at);
    }
    await h.checkRule(offline[upTo]!);
    await h.money(
      'reduceCharge',
      {
        document: { kind: 'sales.sale', id: old.saleId, label: old.saleNumber },
        amount: 20_000,
        reason: 'Pelanggan lama',
      },
      h.storeOwnerId,
    );
    await expectRefused(h.checkRule(offline[upTo]!), 'money.refusal.aboveCharged');
  });

  test('swapping between small refunds does not get past a Manajer’s refund limit', async () => {
    h = await openRepairHarness(7410, undefined, { managerLimits: { perRecord: 30_000 } });
    const s = await shop();
    const sale = await sell({ lines: [{ itemId: s.cable, qty: 5 }], payments: [cash(100_000)] });
    const giveBack = (saleId: string) =>
      h.sales('returnSale', back(saleId, s.cable), h.managerId) as Promise<{ amount: number }>;
    // Rp 20.000 of the Rp 30.000 a Manajer may take off.
    await giveBack(sale.saleId);
    const next = await swap(
      { ...back(sale.saleId, s.cable), lines: [{ itemId: s.cable, qty: 4, damaged: false }] },
      { lines: [{ itemId: s.cable, qty: 4 }], payments: [] },
      h.managerId,
    );
    await expectRefused(giveBack(next.saleId), 'money.refusal.overLimit');
    await h.sales('returnSale', back(next.saleId, s.cable), h.storeOwnerId);
  });

  test('a return is one use of a Manajer’s day, though it writes the sale and its bill', async () => {
    h = await openRepairHarness(7412, undefined, {
      managerLimits: { perRecord: 20_000, perDay: 20_000 },
    });
    const s = await shop();
    const sold = () => sell({ lines: [{ itemId: s.cable, qty: 1 }], payments: [cash(20_000)] });
    const [one, two] = [await sold(), await sold()];
    await h.sales('returnSale', back(one.saleId, s.cable), h.managerId);
    await expectRefused(
      h.sales('returnSale', back(two.saleId, s.cable), h.managerId),
      'sales.refusal.returnOverLimit',
    );
  });

  test('a swap does not start the return days again', async () => {
    h = await openRepairHarness(7411);
    const s = await shop();
    const same = { lines: [{ itemId: s.softcase, qty: 1 }], payments: [] };
    let sale = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const first = (await saleRow(sale.saleId)).soldAt;
    h.advance(6 * DAY);
    sale = await swap(back(sale.saleId, s.softcase), same);
    expect((await saleRow(sale.saleId)).returnDaysFrom).toBe(first);
    h.advance(2 * DAY);
    await expectRefused(swap(back(sale.saleId, s.softcase), same), 'sales.refusal.pastReturnDays');
    await swap(back(sale.saleId, s.softcase), same, h.storeOwnerId);
  });

  test('a forged exchange moves no value it did not bring back', async () => {
    h = await openRepairHarness(7406);
    const s = await shop();
    const old = await sell({ lines: [{ itemId: s.softcase, qty: 1 }], payments: [cash(35_000)] });
    const other = await sell({ lines: [{ itemId: s.charger, qty: 1 }], payments: [cash(120_000)] });
    const sale = await swap(back(old.saleId, s.softcase), {
      lines: [{ itemId: s.softcase, qty: 1 }],
      payments: [],
    });
    const swapped = (entries: SignedOperation[]) =>
      entries.find((op) => (op.payload as { account?: string }).account === SWAP)!;
    const refund = swapped(await ops('money.refund_paid'));
    const payment = swapped(await ops('money.payment_received'));
    const [reduced] = await ops('money.charge_exchanged');
    const refused = 'money.refusal.notExchanged';
    const fresh = (op: SignedOperation, patch: Record<string, unknown>) =>
      h.checkRule({ ...withPayload(op, patch), entityId: h.photo(9).mediaId } as SignedOperation);
    const otherDocument = { kind: 'sales.sale', id: other.saleId, label: other.saleNumber };
    // Again, from or for a sale nothing was swapped on, or out of a drawer.
    await expectRefused(fresh(refund, {}), refused);
    await expectRefused(fresh(refund, { document: otherDocument }), refused);
    await expectRefused(fresh(refund, { account: 'cash' }), refused);
    await expectRefused(fresh(payment, {}), refused);
    await expectRefused(fresh(payment, { document: otherDocument }), refused);
    await expectRefused(fresh(reduced!, {}), refused);
    await expectRefused(fresh(reduced!, { document: otherDocument }), refused);
    // Its payment is undone only with its sale.
    await expectRefused(
      h.money('voidPayment', { entryId: payment.entityId, reason: 'Salah' }, h.storeOwnerId),
      'money.refusal.paidByExchange',
    );
    // And the unit falls when any of its value went astray.
    const [exchanged] = await ops('sales.sale_exchanged');
    await h.db.deleteFrom('moneyEntries').where('id', '=', payment.entityId).execute();
    await expectRefused(saleExchangeWhole(exchanged!, h.db), 'sales.refusal.notPaid');
    expect(sale.total).toBe(35_000);
  });
});

describe('a paket piece swapped for another option of its product', () => {
  const PRODUCT = '01890000-0000-7000-8000-00000000aa01';

  /** "Paket LCD": the LCD and a black glass for Rp 350.000 in place of 365.000, sold once. */
  async function sold(seed: number) {
    h = await openRepairHarness(seed);
    const { cable } = await shop();
    const add = async (name: string, price: number, option: boolean) => {
      const { itemId } = (await h.runInventory('addItem', { name, fits: [] }, h.storeOwnerId)) as {
        itemId: string;
      };
      if (option) {
        await h.db
          .updateTable('inventoryItems')
          .set({ productId: PRODUCT })
          .where('id', '=', itemId)
          .execute();
      }
      await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
      await h.sales(
        'setPrices',
        { itemId, prices: [{ categoryId: h.tenantId, price }] },
        h.ownerId,
      );
      return itemId;
    };
    const lcd = await add('LCD Samsung A14', 350_000, false);
    const black = await add('Kaca film Hitam', 15_000, true);
    const white = await add('Kaca film Putih', 15_000, true);
    const other = await add('Lap layar', 15_000, false);
    const items = [
      { itemId: lcd, qty: 1 },
      { itemId: black, qty: 1 },
    ];
    const { paketId } = (await h.sales(
      'setPaket',
      { paketId: null, name: 'Paket LCD', items, price: 350_000, archived: false },
      h.ownerId,
    )) as { paketId: string };
    const sale = await sell({
      lines: items,
      pakets: [{ paketId, count: 1 }],
      payments: [cash(350_000)],
    });
    return { sale, lcd, black, white, other, cable };
  }

  const one = (itemId: string, paid = 0) => ({
    lines: [{ itemId, qty: 1 }],
    payments: paid === 0 ? [] : [cash(paid)],
  });

  const bring = async (saleId: string, itemId: string): Promise<number> =>
    (
      (await h.sales('returnSale', back(saleId, itemId), h.ownerId)) as {
        amount: number;
      }
    ).amount;

  test('costs nothing, and every rupiah comes back when all of it does', async () => {
    const s = await sold(7420);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    expect(swapped).toMatchObject({ total: 15_000, left: 0 });
    expect((await money(s.sale.saleId)).balance).toBe(0);
    expect((await money(swapped.saleId)).balance).toBe(0);
    expect(await drawer()).toBe(350_000);
    // The LCD back breaks the paket: the glass stays at its own price.
    expect(await bring(s.sale.saleId, s.lcd)).toBe(335_000);
    expect(await bring(swapped.saleId, s.white)).toBe(15_000);
  });

  test('the new piece still belongs to the paket: back for money it is worth nothing', async () => {
    const s = await sold(7421);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    // Swapped on, it still costs nothing.
    const again = await swap(back(swapped.saleId, s.white), one(s.black));
    expect(again).toMatchObject({ total: 15_000, left: 0 });
    // For another product at the same price the saving is lost, as it is for money.
    await expect(swap(back(again.saleId, s.black), one(s.other))).rejects.toBeInstanceOf(
      DomainError,
    );
    expect(await bring(again.saleId, s.black)).toBe(0);
    expect(await drawer()).toBe(350_000);
  });

  test('swapping every piece still costs nothing, at once or one by one', async () => {
    const s = await sold(7423);
    const all = (from: string, ...items: string[]) => ({
      ...back(from, items[0]!),
      lines: items.map((itemId) => ({ itemId, qty: 1, damaged: false })),
    });
    const goods = (...items: string[]) => ({
      lines: items.map((itemId) => ({ itemId, qty: 1 })),
      payments: [],
    });
    // The LCD for the same LCD, the black glass for a white one: Rp 365.000 of goods for 350.000.
    const both = await swap(all(s.sale.saleId, s.lcd, s.black), goods(s.lcd, s.white));
    expect(both).toMatchObject({ total: 350_000, left: 0 });
    // Again from there, now one by one.
    const glass = await swap(back(both.saleId, s.white), goods(s.black));
    expect(glass).toMatchObject({ total: 15_000, left: 0 });
    const lcd = await swap(back(both.saleId, s.lcd), goods(s.lcd));
    expect(lcd).toMatchObject({ total: 335_000, left: 0 });
    expect(await drawer()).toBe(350_000);
    for (const id of [s.sale.saleId, both.saleId, glass.saleId, lcd.saleId]) {
      expect((await money(id)).balance).toBe(0);
    }
  });

  test('the saving a new sale takes off is only what its swap carries', async () => {
    const s = await sold(7424);
    await swap(
      {
        ...back(s.sale.saleId, s.lcd),
        lines: [s.lcd, s.black].map((itemId) => ({ itemId, qty: 1, damaged: false })),
      },
      { lines: [s.lcd, s.white].map((itemId) => ({ itemId, qty: 1 })), payments: [] },
    );
    const recorded = (await ops('sales.sale_recorded')).at(-1)!;
    const payload = recorded.payload as {
      total: number;
      pakets: { paketId: string; name: string; count: number; saving: number }[];
    };
    expect(payload.pakets).toEqual([
      { paketId: s.sale.saleId, name: 'Paket LCD', count: 1, saving: 15_000 },
    ]);
    const [exchanged] = await ops('sales.sale_exchanged');
    expect(exchanged!.payload).toMatchObject({ saving: { name: 'Paket LCD', saving: 15_000 } });
    // Another sale cannot take a saving no swap into it carries.
    await expectRefused(
      h.checkRule({
        ...withPayload(recorded, {
          saleNumber: (recorded.payload as { saleNumber: string }).saleNumber.replace(
            /\d+$/,
            '9998',
          ),
        }),
        entityId: h.photo(9).mediaId,
      } as SignedOperation),
      'sales.refusal.wrongPaket',
    );
  });

  /** The LCD, a black glass and a softcase in one paket: Rp 380.000 in place of 400.000. */
  async function three(seed: number) {
    const s = await sold(seed);
    const { itemId: box } = (await h.runInventory(
      'addItem',
      { name: 'Kotak HP', fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId: box, counted: 5 }] }, h.storeOwnerId);
    await h.sales(
      'setPrices',
      { itemId: box, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
      h.ownerId,
    );
    const items = [s.lcd, s.black, box].map((itemId) => ({ itemId, qty: 1 }));
    const { paketId } = (await h.sales(
      'setPaket',
      { paketId: null, name: 'Paket lengkap', items, price: 380_000, archived: false },
      h.ownerId,
    )) as { paketId: string };
    const sale = await sell({
      lines: items,
      pakets: [{ paketId, count: 1 }],
      payments: [cash(380_000)],
    });
    return { ...s, box, sale };
  }

  test('one lost saving is taken back once, over the sale and its swaps', async () => {
    const s = await three(7425);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    // The glass gives back Rp 15.000 less the Rp 20.000 lost; the box the Rp 5.000 less.
    expect(await bring(swapped.saleId, s.white)).toBe(0);
    expect(await bring(s.sale.saleId, s.box)).toBe(30_000);
    // The LCD stays at its own price: Rp 350.000 of the 380.000 paid.
    expect((await saleRow(s.sale.saleId)).left).toBe(335_000);
  });

  test('three pieces swapped one by one lose the saving once when all come back', async () => {
    const s = await three(7426);
    const swaps: [string, string][] = [];
    for (const [from, to] of [
      [s.black, s.white],
      [s.box, s.box],
      [s.lcd, s.lcd],
    ] as const) {
      const taken = await swap(back(s.sale.saleId, from), one(to));
      expect(taken.left).toBe(0);
      swaps.push([taken.saleId, to]);
    }
    let given = 0;
    for (const [saleId, itemId] of swaps) given += await bring(saleId, itemId);
    expect(given).toBe(360_000);
  });

  test('the cheapest piece swapped last still costs nothing', async () => {
    const s = await three(7431);
    for (const [from, to] of [
      [s.lcd, s.lcd],
      [s.box, s.box],
      [s.black, s.white],
    ] as const) {
      const taken = await swap(back(s.sale.saleId, from), one(to));
      expect(taken.left).toBe(0);
      expect((await money(taken.saleId)).balance).toBe(0);
    }
    expect(await drawer()).toBe(730_000);
  });

  test('a sale is not credited with what an owner took off the sale swapped from it', async () => {
    const s = await three(7432);
    const lines = (...items: string[]) => items.map((itemId) => ({ itemId, qty: 1 }));
    const most = (saleId: string) => ({
      ...back(saleId, s.lcd),
      lines: lines(s.lcd, s.box).map((line) => ({ ...line, damaged: false })),
    });
    const both = await swap(most(s.sale.saleId), { lines: lines(s.lcd, s.box), payments: [] });
    expect(both.total).toBe(380_000);
    await h.money(
      'reduceCharge',
      {
        document: { kind: 'sales.sale', id: both.saleId, label: both.saleNumber },
        amount: 38_000,
        reason: 'Lecet',
      },
      h.storeOwnerId,
    );
    await swap(most(both.saleId), { lines: lines(s.lcd, s.box), payments: [cash(38_000)] });
    const glass = await swap(back(s.sale.saleId, s.black), one(s.white));
    expect(glass).toMatchObject({ total: 0, left: 0 });
  });

  test('a loose piece swapped is no part of the old paket', async () => {
    const s = await sold(7433);
    const old = await sell({
      lines: [s.lcd, s.black, s.cable].map((itemId) => ({ itemId, qty: 1 })),
      payments: [cash(385_000)],
    });
    const row = await saleRow(old.saleId);
    const held = { ...row, pakets: (await saleRow(s.sale.saleId)).pakets };
    const taken = [s.cable, s.white].map((itemId) => ({
      itemId,
      qty: 1,
      unitPrice: itemId === s.cable ? 20_000 : 15_000,
      productId: itemId === s.white ? PRODUCT : null,
    }));
    const worth = (itemId: string) => exchangeWorth([{ itemId, qty: 1 }], held, 0, 0, taken).kept;
    expect(worth(s.cable)).toBeUndefined();
    expect(worth(s.black)).toEqual([{ itemId: s.black, by: s.white, qty: 1 }]);
  });

  test('a piece kept from a cancelled sale comes back at its own price', async () => {
    const s = await sold(7427);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    await h.sales('cancelSale', { saleId: s.sale.saleId, reason: 'Batal' }, h.ownerId);
    expect(await bring(swapped.saleId, s.white)).toBe(15_000);
  });

  test('a cancelled swap ends the paket: the rest comes back less its saving', async () => {
    const s = await sold(7428);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    await h.sales('cancelSale', { saleId: swapped.saleId, reason: 'Batal' }, h.ownerId);
    // Rp 350.000 paid and 15.000 given back: the LCD is worth no more than the rest.
    expect(await bring(s.sale.saleId, s.lcd)).toBe(335_000);
  });

  test('another paket in the new cart leaves the swapped piece in its own', async () => {
    const s = await sold(7429);
    const { paketId } = (await h.sales(
      'setPaket',
      {
        paketId: null,
        name: 'Paket kabel',
        items: [
          { itemId: s.cable, qty: 1 },
          { itemId: s.other, qty: 1 },
        ],
        price: 30_000,
        archived: false,
      },
      h.ownerId,
    )) as { paketId: string };
    const swapped = await swap(back(s.sale.saleId, s.black), {
      lines: [s.white, s.cable, s.other].map((itemId) => ({ itemId, qty: 1 })),
      pakets: [{ paketId, count: 1 }],
      payments: [cash(30_000)],
    });
    expect(swapped).toMatchObject({ total: 45_000, left: 0 });
    const [exchanged] = await ops('sales.sale_exchanged');
    await expect(saleExchangeWhole(exchanged!, h.db)).resolves.toBeUndefined();
    // A piece the new paket holds cannot stand in for the old one as well.
    const kept = [{ itemId: s.black, by: s.other, qty: 1 }];
    await expectRefused(
      saleExchangeWhole(withPayload(exchanged!, { kept }), h.db),
      'sales.refusal.wrongReturnAmount',
    );
  });

  test('a piece taken back before the counter heard of its other sales stands', async () => {
    const s = await three(7430);
    const swapped = await swap(back(s.sale.saleId, s.black), one(s.white));
    const did = async (act: () => Promise<unknown>) => {
      const held = new Set((await h.ownOps()).map((op) => op.id));
      await act();
      return (await h.ownOps()).filter((op) => !held.has(op.id));
    };
    const others = {
      returned: () => bring(s.sale.saleId, s.lcd),
      cancelled: () =>
        h.sales('cancelSale', { saleId: swapped.saleId, reason: 'Batal' }, h.ownerId),
    };
    const mine = {
      returned: () => bring(swapped.saleId, s.white),
      cancelled: () => swap(back(s.sale.saleId, s.box), one(s.box)),
    };
    for (const step of ['returned', 'cancelled'] as const) {
      h.advance(60_000);
      const offline = await h.attempt(() => did(mine[step]));
      const [op] = offline.filter((one) => /sale_(returned|exchanged)$/.test(one.type));
      await h.attempt(async () => {
        h.advance(-1_000);
        const theirs = await did(others[step]);
        const hidden = new Set(theirs.map((one) => one.entityId));
        const push = (heard: boolean) =>
          h.checkRule({ ...op!, seq: op!.seq + 1_000 }, undefined, {
            unheard: (ids) =>
              Promise.resolve(new Set(heard ? [] : ids.filter((id) => hidden.has(id)))),
            unheardFrom: (types, ids) =>
              Promise.resolve(
                heard
                  ? null
                  : (theirs.find((one) => types.includes(one.type) && ids.includes(one.entityId))
                      ?.timestamp ?? null),
              ),
          });
        await expect(push(false)).resolves.toBeUndefined();
        await expectRefused(push(true), 'sales.refusal.wrongReturnAmount');
        return null;
      });
    }
  });

  test('for another product the saving is lost, whatever the phone says', async () => {
    const s = await sold(7422);
    const other = await swap(back(s.sale.saleId, s.black), one(s.other, 15_000));
    expect(other.total).toBe(15_000);
    const [exchanged] = await ops('sales.sale_exchanged');
    const kept = [{ itemId: s.black, by: s.other, qty: 1 }];
    await expectRefused(
      saleExchangeWhole(withPayload(exchanged!, { kept }), h.db),
      'sales.refusal.wrongReturnAmount',
    );
  });
});
