// Staff pay through the real runtime (owner decisions 2026-11-28, product-scope.md "Staff pay"):
// commission on servisan worked out from repair's, money's and stock's records, kasbon as one
// balance per person, and one payout per person per month that the rules hold to the figures.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { BUILT_IN_CATEGORY_LISTS, drawerMoves } from '../src/money/kas.js';
import type { MoneyEntryRow } from '../src/money/queries.js';
import {
  BPJS_DEFAULT_RATES,
  bpjsFigures,
  commissionOn,
  NO_BPJS,
  NO_EXTRAS,
  NO_TAX_CONTEXT,
  pasal17,
  payableMonth,
  ptkpAmount,
  taxYear,
  terRate,
  payoutFigures,
  monthOf,
} from '../src/pay/index.js';
import type { KasbonStatement } from '../src/pay/queries.js';
import { kasbonLines, taxYearLines } from '../src/pay/statement-view.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const OWNER_CAN = {
  view: true,
  kasbon: true,
  givesKasbon: true,
  pay: true,
  manage: true,
  bpjs: true,
};

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  // Kasbon and pay leave the drawer, which never pays out more than its book says is in it.
  await h.money('moveCash', { kind: 'float', amount: 50_000_000, reason: 'Modal' }, h.cashierId);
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

const TOTAL = 750_000;
const LCD_COST = 300_000;

/** An LCD on the shelf bought at LCD_COST (or unpriced), ready to be taken for a servisan. */
async function stockedLcd(h: RepairHarness, unitCost: number | null = LCD_COST) {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Sumber Jaya', phone: null, note: null },
    h.storeOwnerId,
  )) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Galaxy A14', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty: 5 }], place: true },
    h.storeOwnerId,
  )) as { orderId: string };
  await h.purchasing(
    'receiveOrder',
    { orderId, lines: [{ itemId, qty: 5, ...(unitCost === null ? {} : { unitCost }) }] },
    h.storeOwnerId,
  );
  return { itemId, orderId };
}

/** A servisan the technician repaired with one LCD, not yet handed over. */
async function repairedWithLcd(h: RepairHarness, itemId: string, technicianId = h.technicianId) {
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, technicianId);
  await h.runInventory(
    'takePart',
    { itemId, qty: 1, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } },
    technicianId,
  );
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, technicianId);
  return ticketId;
}

async function handedOver(h: RepairHarness, ticketId: string) {
  await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
}

async function statement(h: RepairHarness, userId: string) {
  return (await h.payQuery('payPerson', { userId, at: h.now() }, h.storeOwnerId)).rows[0] as {
    commission: { earned: number; owed: number; paid: number; pending: number; adjusted: number };
    servisan: { ticketId: string; commission: number | null; partCost: number | null }[];
    sales: { saleId: string; commission: number | null; goodsCost: number | null }[];
    salesPercent: number | null;
    bpjs: { worker: number; store: number };
    kasbon?: { balance: number; installment: number };
    payouts: {
      id: string;
      paid: number;
      commission: number;
      deduction: number;
      bpjs: number;
      bpjsStore: number;
    }[];
    paidThisMonth: boolean;
  };
}

async function lastOp(h: RepairHarness, type: string): Promise<SignedOperation> {
  const ops = await h.ownOps();
  return ops.filter((op) => op.type === type).at(-1)!;
}

/** The same op with another payload and a fresh entity, as a modified app could push it. */
function forged(op: SignedOperation, payload: Record<string, unknown>, entityId: string) {
  return { ...op, entityId, payload: { ...(op.payload as object), ...payload } } as SignedOperation;
}

describe('commission figures', () => {
  test('a percentage of the profit, rounded down, never on a loss', () => {
    expect(commissionOn(450_000, 40)).toBe(180_000);
    expect(commissionOn(1_001, 33)).toBe(330);
    expect(commissionOn(-5_000, 40)).toBe(0);
  });

  test('a payout pays all that is owed; a take-back goes no lower than no pay', () => {
    expect(
      payoutFigures({
        salary: 3_000_000,
        owed: 180_000,
        deduction: 300_000,
        kasbon: 1_000_000,
        bpjs: NO_BPJS,
        tax: NO_TAX_CONTEXT,
        extras: NO_EXTRAS,
      }),
    ).toEqual({
      salary: 3_000_000,
      commission: 180_000,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      taxMethod: 'ter',
      bonus: 0,
      deduction: 300_000,
      paid: 2_880_000,
    });
    // The installment never takes more than is left on the kasbon, or more than the pay.
    expect(
      payoutFigures({
        salary: 200_000,
        owed: 0,
        deduction: 500_000,
        kasbon: 1_000_000,
        bpjs: NO_BPJS,
        tax: NO_TAX_CONTEXT,
        extras: NO_EXTRAS,
      }),
    ).toEqual({
      salary: 200_000,
      commission: 0,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      taxMethod: 'ter',
      bonus: 0,
      deduction: 200_000,
      paid: 0,
    });
    expect(
      payoutFigures({
        salary: 0,
        owed: -50_000,
        deduction: 0,
        kasbon: 0,
        bpjs: NO_BPJS,
        tax: NO_TAX_CONTEXT,
        extras: NO_EXTRAS,
      }),
    ).toEqual({
      salary: 0,
      commission: -0,
      bpjs: 0,
      bpjsStore: 0,
      pph21: 0,
      taxGross: 0,
      taxPension: 0,
      taxMethod: 'ter',
      bonus: 0,
      deduction: 0,
      paid: 0,
    });
  });

  test('a payout is for this month or one of the two before, never ahead', () => {
    const at = Date.UTC(2026, 10, 15);
    expect(payableMonth('2026-11', at)).toBe(true);
    expect(payableMonth('2026-09', at)).toBe(true);
    expect(payableMonth('2026-08', at)).toBe(false);
    expect(payableMonth('2026-12', at)).toBe(false);
    // 20:00 UTC on 30 November is 05:00 on 1 December at the store (WIT): December has begun.
    expect(payableMonth('2026-12', Date.UTC(2026, 10, 30, 20))).toBe(true);
  });

  test('months turn at midnight store time (WIT), whatever the clock’s own zone', () => {
    // 23:59:59.999 WIT on 30 November, then midnight WIT on 1 December.
    const lastOfNovember = Date.UTC(2026, 10, 30, 15) - 1;
    const firstOfDecember = Date.UTC(2026, 10, 30, 15);
    expect(monthOf(lastOfNovember)).toBe('2026-11');
    expect(monthOf(firstOfDecember)).toBe('2026-12');
    // On the evening of 30 November at the store, December's pay is not due yet.
    expect(payableMonth('2026-12', Date.UTC(2026, 10, 30, 11))).toBe(false);
    expect(payableMonth('2026-12', lastOfNovember)).toBe(false);
    expect(payableMonth('2026-12', firstOfDecember)).toBe(true);
    // Two months back counts from the store's month: on 1 December, October still; not September.
    expect(payableMonth('2026-10', firstOfDecember)).toBe(true);
    expect(payableMonth('2026-09', firstOfDecember)).toBe(false);
    expect(payableMonth('2026-09', lastOfNovember)).toBe(true);
    // The new year at the store.
    expect(monthOf(Date.UTC(2026, 11, 31, 15))).toBe('2027-01');
    expect(monthOf(Date.UTC(2026, 11, 31, 15) - 1)).toBe('2026-12');
  });
});

describe('commission on servisan', () => {
  test('nothing while the store has commission off', async () => {
    const h = await harness(9101);
    const { itemId } = await stockedLcd(h);
    await handedOver(h, await repairedWithLcd(h, itemId));
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
  });

  test('earned once the phone has gone home paid in full, at the rate then', async () => {
    const h = await harness(9102);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
    await handedOver(h, ticketId);
    const s = await statement(h, h.technicianId);
    expect(s.servisan).toMatchObject([{ ticketId, partCost: LCD_COST, commission: 180_000 }]);
    expect(s.commission.owed).toBe(commissionOn(TOTAL - LCD_COST, 40));
    // The other technician earned nothing from it.
    expect((await statement(h, h.technician2Id)).commission.owed).toBe(0);
  });

  test('goes to whoever finished it, not to someone who took the phone once it was repaired', async () => {
    const h = await harness(9108);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    // Taken with no work left to do: the phone now goes home under the second technician.
    await h.run('claimTicket', { ticketId }, h.technician2Id);
    await handedOver(h, ticketId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(180_000);
    expect((await statement(h, h.technician2Id)).commission.owed).toBe(0);
  });

  test('stays with whoever first finished it when someone reopens and finishes it again', async () => {
    const h = await harness(9109);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    // Reopened by another technician on an old before photo, then marked repaired again.
    await h.run('startWork', { ticketId, beforePhotos: [] }, h.technician2Id);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(22)] }, h.technician2Id);
    await handedOver(h, ticketId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(180_000);
    expect((await statement(h, h.technician2Id)).commission.owed).toBe(0);
  });

  test('a Selesai taken back did not finish it: the next finisher earns it', async () => {
    const h = await harness(9110);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    await h.run('undoChange', { ticketId, change: 'repair.marked_repaired' }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(23)] }, h.technician2Id);
    await handedOver(h, ticketId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
    expect((await statement(h, h.technician2Id)).commission.owed).toBe(180_000);
  });

  test("a technician's own rate wins over the store's", async () => {
    const h = await harness(9103);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_500_000, commissionPercent: 50 },
      h.storeOwnerId,
    );
    const { itemId } = await stockedLcd(h);
    await handedOver(h, await repairedWithLcd(h, itemId));
    expect((await statement(h, h.technicianId)).commission.owed).toBe(225_000);
  });

  test('Bayar nanti earns only once the debt is paid', async () => {
    const h = await harness(9104);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    await h.run(
      'returnDevice',
      (await paidHandover(h, ticketId, { payments: [], unpaidReason: 'Bayar Jumat' })) as never,
      h.ownerId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
    await h.money(
      'receivePayments',
      {
        document: { kind: 'repair.ticket', id: ticketId, label: 'x' },
        payments: [{ account: 'cash', amount: TOTAL }],
      },
      h.cashierId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(180_000);
  });

  test('keeps the rate of the day it was paid off, whatever is given back or taken off later', async () => {
    const h = await harness(9111);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    await handedOver(h, ticketId);
    h.advance(60_000);
    await h.pay('setStoreCommission', { commissionPercent: 10 }, h.storeOwnerId);
    h.advance(60_000);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    // The refund lowers the bill first, then the cash goes back: neither is the customer paying.
    await h.money(
      'refund',
      { document, account: 'cash', amount: 50_000, reason: 'Layar tergores', reference: null },
      h.ownerId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(
      commissionOn(TOTAL - 50_000 - LCD_COST, 40),
    );
    h.advance(60_000);
    await h.money('reduceCharge', { document, amount: 20_000, reason: 'Potongan' }, h.ownerId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(
      commissionOn(TOTAL - 70_000 - LCD_COST, 40),
    );
  });

  test('a debt let go by the owner is earned the day it was, and a payment put right anew', async () => {
    const h = await harness(9112);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    // Part paid at the handover, the rest a debt.
    await h.run(
      'returnDevice',
      (await paidHandover(h, ticketId, {
        payments: [{ account: 'cash', amount: 700_000 }],
        unpaidReason: 'Bayar Jumat',
      })) as never,
      h.ownerId,
    );
    h.advance(60_000);
    await h.pay('setStoreCommission', { commissionPercent: 20 }, h.storeOwnerId);
    h.advance(60_000);
    await h.money(
      'reduceCharge',
      { document, amount: 50_000, reason: 'Pelanggan lama' },
      h.ownerId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(
      commissionOn(700_000 - LCD_COST, 20),
    );
    h.advance(60_000);
    await h.pay('setStoreCommission', { commissionPercent: 10 }, h.storeOwnerId);
    h.advance(60_000);
    // The payment is cancelled and taken again: paid off when it was taken again.
    const entries = (
      (await h.moneyQuery('documentMoney', { kind: document.kind, id: ticketId }, h.ownerId))
        .rows[0] as unknown as { entries: { id: string; kind: string }[] }
    ).entries;
    await h.money(
      'voidPayment',
      { entryId: entries.find((one) => one.kind === 'payment_received')!.id, reason: 'Salah' },
      h.ownerId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
    h.advance(60_000);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 700_000 }] },
      h.cashierId,
    );
    expect((await statement(h, h.technicianId)).commission.owed).toBe(
      commissionOn(700_000 - LCD_COST, 10),
    );
  });

  test('a part with no price waits, then counts once the price is typed', async () => {
    const h = await harness(9105);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId, orderId } = await stockedLcd(h, null);
    const ticketId = await repairedWithLcd(h, itemId);
    await handedOver(h, ticketId);
    let s = await statement(h, h.technicianId);
    expect(s.commission).toMatchObject({ owed: 0, pending: 1 });
    expect(s.servisan).toMatchObject([{ ticketId, commission: null, partCost: null }]);
    const receipt = (
      (await h.purchasingQuery('orderCosts', { orderId }, h.storeOwnerId)).rows as {
        movementId: string;
      }[]
    )[0]!;
    await h.runInventory(
      'priceStock',
      { movementId: receipt.movementId, unitCost: LCD_COST },
      h.storeOwnerId,
    );
    s = await statement(h, h.technicianId);
    expect(s.commission).toMatchObject({ owed: 180_000, pending: 0 });
  });

  test('a handover taken back stops counting; an owner may add or take off by hand', async () => {
    const h = await harness(9106);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { itemId } = await stockedLcd(h);
    const ticketId = await repairedWithLcd(h, itemId);
    await handedOver(h, ticketId);
    await h.run('undoHandover', { ticketId, reason: 'Salah HP' }, h.ownerId);
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);

    await h.pay(
      'adjustCommission',
      { userId: h.technicianId, amount: -50_000, reason: 'LCD kembali dalam garansi' },
      h.storeOwnerId,
    );
    expect((await statement(h, h.technicianId)).commission).toMatchObject({
      adjusted: -50_000,
      owed: -50_000,
    });
    // Commission by hand is the owners'.
    await expectRefused(
      h.pay(
        'adjustCommission',
        { userId: h.technicianId, amount: 50_000, reason: 'Bonus' },
        h.managerId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('a cancelled servisan earns nothing, even with a cancel fee', async () => {
    const h = await harness(9107);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee: 50_000 }, h.ownerId);
    await handedOver(h, ticketId);
    expect((await statement(h, h.technicianId)).servisan).toEqual([]);
  });
});

describe('commission on sales', () => {
  const PRICE = 500_000;

  /** One LCD at PRICE, sold by the cashier and paid in cash. */
  async function soldLcd(h: RepairHarness, unitCost: number | null = LCD_COST) {
    const { itemId } = await stockedLcd(h, unitCost);
    return sold(h, itemId);
  }

  async function sold(h: RepairHarness, itemId: string) {
    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: PRICE }] },
      h.ownerId,
    );
    const { saleId } = (await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: PRICE, tendered: PRICE }],
      },
      h.cashierId,
    )) as { saleId: string };
    return { itemId, saleId };
  }

  test('nothing while the store has sales commission off, even with servisan commission on', async () => {
    const h = await harness(9151);
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    await soldLcd(h);
    const s = await statement(h, h.cashierId);
    expect(s.salesPercent).toBeNull();
    expect(s.sales).toEqual([]);
    expect(s.commission.owed).toBe(0);
  });

  test('the seller earns a share of the profit of a paid sale, and a payout pays it', async () => {
    const h = await harness(9152);
    await h.pay('setStoreSalesCommission', { commissionPercent: 10 }, h.storeOwnerId);
    const { saleId } = await soldLcd(h);
    const s = await statement(h, h.cashierId);
    expect(s.salesPercent).toBe(10);
    expect(s.sales).toMatchObject([
      { saleId, goodsCost: LCD_COST, commission: commissionOn(PRICE - LCD_COST, 10) },
    ]);
    expect(s.commission.owed).toBe(20_000);
    // Servisan commission stays off: the technician earned nothing.
    expect((await statement(h, h.technicianId)).commission.owed).toBe(0);
    const result = await h.pay(
      'payMonth',
      {
        userId: h.cashierId,
        month: monthOf(h.now()),
        salary: 0,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.storeOwnerId,
    );
    expect(result).toMatchObject({ commission: 20_000, paid: 20_000 });
    expect((await statement(h, h.cashierId)).commission).toMatchObject({ earned: 20_000, owed: 0 });
  });

  test('goods with no price wait, and a sale made before the switch earns nothing', async () => {
    const h = await harness(9153);
    await soldLcd(h);
    await h.pay('setStoreSalesCommission', { commissionPercent: 10 }, h.storeOwnerId);
    expect((await statement(h, h.cashierId)).sales).toEqual([]);
    // Counted onto the shelf, never bought: the store has no price for it yet.
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'Softcase iPhone 13', code: null, fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 3 }] }, h.storeOwnerId);
    const { saleId } = await sold(h, itemId);
    const s = await statement(h, h.cashierId);
    expect(s.sales).toMatchObject([{ saleId, goodsCost: null, commission: null }]);
    expect(s.commission.owed).toBe(0);
  });

  test('only an owner sets it', async () => {
    const h = await harness(9154);
    await expectRefused(
      h.pay('setStoreSalesCommission', { commissionPercent: 10 }, h.cashierId),
      'PERMISSION_DENIED',
    );
  });
});

describe('BPJS', () => {
  const ALL = ['kesehatan', 'jht', 'jp', 'jkk', 'jkm'] as const;

  test('each share on the wage, up to each programme’s cap', () => {
    const on = { on: true, rates: BPJS_DEFAULT_RATES } as const;
    const figures = bpjsFigures(on, { programmes: [...ALL], wage: null }, 3_000_000);
    expect(figures.lines.map((line) => [line.programme, line.worker, line.store])).toEqual([
      ['kesehatan', 30_000, 120_000],
      ['jht', 60_000, 111_000],
      ['jp', 30_000, 60_000],
      ['jkk', 0, 7_200],
      ['jkm', 0, 9_000],
    ]);
    expect(figures).toMatchObject({ worker: 120_000, store: 307_200 });
    // Above the caps, Kesehatan counts Rp 12.000.000 and JP Rp 11.086.300.
    const high = bpjsFigures(on, { programmes: ['kesehatan', 'jp'], wage: null }, 15_000_000);
    expect(high).toMatchObject({ worker: 120_000 + 110_863, store: 480_000 + 221_726 });
    // A reported wage counts instead of the salary; nothing while BPJS is off or for nobody in it.
    expect(bpjsFigures(on, { programmes: ['jht'], wage: 2_000_000 }, 5_000_000).worker).toBe(
      40_000,
    );
    expect(bpjsFigures({ on: false }, { programmes: [...ALL], wage: null }, 3_000_000)).toBe(
      NO_BPJS,
    );
    expect(bpjsFigures(on, { programmes: [], wage: null }, 3_000_000)).toBe(NO_BPJS);
  });

  test('held back from Bayar gaji once the main owner turns it on, the store’s share recorded', async () => {
    const h = await harness(9161);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 3_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await h.pay(
      'setBpjsTerms',
      { userId: h.technicianId, programmes: [...ALL], wage: null },
      h.storeOwnerId,
    );
    // Off for the business: the programmes ticked change nothing yet.
    expect((await statement(h, h.technicianId)).bpjs).toEqual(NO_BPJS);
    await expectRefused(
      h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, h.storeOwnerId),
      'PERMISSION_DENIED',
    );
    await h.pay('setBpjs', { on: true, rates: BPJS_DEFAULT_RATES }, h.ownerId);
    expect((await statement(h, h.technicianId)).bpjs).toMatchObject({
      worker: 120_000,
      store: 307_200,
    });
    const result = await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: monthOf(h.now()),
        salary: 3_000_000,
        deduction: 0,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.storeOwnerId,
    );
    expect(result).toMatchObject({ bpjs: 120_000, bpjsStore: 307_200, paid: 2_880_000 });
    const s = await statement(h, h.technicianId);
    expect(s.payouts[0]).toMatchObject({ bpjs: 120_000, bpjsStore: 307_200, paid: 2_880_000 });
    expect(s.bpjs).toMatchObject({ worker: 120_000, store: 307_200 });

    // The server holds the shares to the setting: none held back, or a smaller store share, is refused.
    const op = await lastOp(h, 'pay.salary_paid');
    await h.pay(
      'voidPayout',
      { payoutId: op.entityId, repaymentId: null, paid: 2_880_000, reason: 'x' },
      h.storeOwnerId,
    );
    const fresh = '0191e000-0000-7000-8000-0000000b9001';
    const refusal = async (payload: Record<string, unknown>) =>
      h.checkRule(forged(op, payload, fresh)).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(await refusal({})).toBeNull();
    expect(await refusal({ bpjs: 0, paid: 3_000_000 })).toBe('pay.refusal.bpjsNotAsSet');
    expect(await refusal({ bpjsStore: 0 })).toBe('pay.refusal.bpjsNotAsSet');
    expect(await refusal({ paid: 3_000_000 })).toBe('pay.refusal.paidNotTotal');
  });

  test('an owner sets someone’s programmes, never their own', async () => {
    const h = await harness(9162);
    await expectRefused(
      h.pay(
        'setBpjsTerms',
        { userId: h.storeOwnerId, programmes: ['kesehatan'], wage: null },
        h.storeOwnerId,
      ),
      'PERMISSION_DENIED',
      'pay.refusal.self',
    );
    await expectRefused(
      h.pay(
        'setBpjsTerms',
        { userId: h.technicianId, programmes: ['kesehatan'], wage: null },
        h.cashierId,
      ),
      'PERMISSION_DENIED',
    );
  });
});

describe('PPh 21', () => {
  test('before December the year shows only pay and tax held, never a refund or a shortfall', () => {
    initI18n({ locale: 'id' });
    // Rp 6.500.000 a month, TK/0, six months in: against a whole year's PTKP the year's tax looks
    // smaller than what TER held, yet over twelve months she owes more.
    const half = taxYear('TK/0', { months: 6, gross: 39_000_000, pension: 0, withheld: 300_000 });
    expect(taxYearLines(half, null, false).map((line) => line.key)).toStrictEqual([
      'gross',
      'withheld',
    ]);
    const lines = taxYearLines(half, null, true);
    expect(lines.at(-1)?.key).toBe('result');
  });
  test('TER by status each month; Pasal 17 on the year', () => {
    // Category A (TK/0, TK/1, K/0), B (TK/2, TK/3, K/1, K/2), C (K/3); bounds are inclusive.
    expect(terRate('TK/0', 5_400_000)).toBe(0);
    expect(terRate('TK/0', 5_400_001)).toBe(25);
    expect(terRate('K/0', 10_000_000)).toBe(200);
    expect(terRate('K/1', 10_000_000)).toBe(150);
    expect(terRate('K/3', 10_000_000)).toBe(150);
    expect(terRate('TK/2', 6_200_000)).toBe(0);
    expect(terRate('K/3', 9_800_000)).toBe(125);
    expect(terRate('TK/0', 2_000_000_000)).toBe(3_400);
    expect(ptkpAmount('TK/0')).toBe(54_000_000);
    expect(ptkpAmount('K/3')).toBe(72_000_000);
    expect(pasal17(60_000_000)).toBe(3_000_000);
    expect(pasal17(100_000_000)).toBe(3_000_000 + 6_000_000);
    // Rp 10.000.000 a month, K/0: 120 juta gross, jabatan capped at 6 juta, JHT+JP 3,6 juta.
    expect(
      taxYear('K/0', { months: 12, gross: 120_000_000, pension: 3_600_000, withheld: 0 }),
    ).toEqual({
      months: 12,
      gross: 120_000_000,
      jabatan: 6_000_000,
      pension: 3_600_000,
      ptkp: 58_500_000,
      taxable: 51_900_000,
      tax: 2_595_000,
      withheld: 0,
    });
  });

  test('who left stays payable for the last months they worked, a month nobody here may be', async () => {
    const h = await harness(9174);
    h.advance(Date.UTC(2025, 10, 28) - h.now());
    const userId = h.technicianId;
    await h.pay('setTerms', { userId, salary: 3_000_000, commissionPercent: null }, h.ownerId);
    await h.money('moveCash', { kind: 'float', amount: 9_000_000, reason: 'Modal' }, h.ownerId);
    h.advance(120 * 86_400_000);
    const at = h.now();
    const pay = (month: string) =>
      h.pay(
        'payMonth',
        { userId, month, salary: 3_000_000, deduction: 0, account: 'cash', note: null, at },
        h.ownerId,
      );
    await expectRefused(pay('2025-11'), 'VALIDATION_FAILED');
    const away = [{ from: at - 115 * 86_400_000, to: null }];
    const board = async () =>
      (
        await h.payQuery(
          'payPeople',
          { userIds: [userId], at, away: { [userId]: away } },
          h.ownerId,
        )
      ).rows[0] as unknown as { people: { salaryOwed: boolean }[] };
    expect((await board()).people[0]!.salaryOwed).toBe(true);
    h.deactivate(userId);
    await expectRefused(pay('2024-10'), 'VALIDATION_FAILED');
    await pay('2025-11');
    expect((await board()).people[0]!.salaryOwed).toBe(true);
    await pay('2025-12');
    expect((await board()).people[0]!.salaryOwed).toBe(false);
  });

  test('a leaver’s months settle the year once, whichever is paid first', async () => {
    const settled = async (seed: number, months: readonly string[]) => {
      const h = await harness(seed);
      h.advance(Date.UTC(2025, 10, 28) - h.now());
      const userId = h.technicianId;
      await h.pay('setTerms', { userId, salary: 40_000_000, commissionPercent: null }, h.ownerId);
      await h.pay('setTaxTerms', { userId, ptkp: 'TK/0' }, h.ownerId);
      await h.pay('setTax', { on: true }, h.ownerId);
      await h.money('moveCash', { kind: 'float', amount: 90_000_000, reason: 'Modal' }, h.ownerId);
      h.deactivate(userId);
      const input = { userId, salary: 40_000_000, deduction: 0, account: 'cash', note: null };
      for (const month of months) {
        await h.pay('payMonth', { ...input, month, at: h.now(), leaving: true }, h.ownerId);
      }
      return (
        (await h.payQuery('payPerson', { userId, at: h.now() }, h.ownerId)).rows[0] as unknown as {
          taxYear: { gross: number; tax: number; withheld: number };
        }
      ).taxYear;
    };
    const inOrder = await settled(9172, ['2025-10', '2025-11']);
    expect(inOrder).toMatchObject({ gross: 80_000_000, withheld: inOrder.tax });
    expect(inOrder.tax).toBeGreaterThan(0);
    expect(await settled(9173, ['2025-11', '2025-10'])).toEqual(inOrder);
  });

  test('held back each month at TER, and December settles the year', async () => {
    const h = await harness(9171);
    // On 5 December 2025: October, November and December may be paid.
    h.advance(Date.UTC(2025, 11, 5) - h.now());
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 10_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await h.pay('setTaxTerms', { userId: h.technicianId, ptkp: 'K/0' }, h.storeOwnerId);
    await expectRefused(h.pay('setTax', { on: true }, h.storeOwnerId), 'PERMISSION_DENIED');
    await h.pay('setTax', { on: true }, h.ownerId);
    const at = h.now();
    const pay = (month: string) =>
      h.pay(
        'payMonth',
        {
          userId: h.technicianId,
          month,
          salary: 10_000_000,
          deduction: 0,
          account: 'cash',
          note: null,
          at,
        },
        h.storeOwnerId,
      );
    // TER category A at Rp 10.000.000 is 2%.
    expect(await pay('2025-10')).toMatchObject({
      pph21: 200_000,
      taxGross: 10_000_000,
      taxMethod: 'ter',
      paid: 9_800_000,
    });
    await pay('2025-11');
    // December: the year so far is three months, Rp 30 juta less jabatan Rp 1,5 juta and PTKP
    // Rp 58,5 juta: nothing taxable, so the Rp 400.000 held is paid back.
    expect(await pay('2025-12')).toMatchObject({
      pph21: -400_000,
      taxMethod: 'year',
      paid: 10_400_000,
    });
    const s = (await h.payQuery('payPerson', { userId: h.technicianId, at }, h.storeOwnerId))
      .rows[0] as { taxYear: unknown; ptkp: string };
    expect(s.ptkp).toBe('K/0');
    expect(s.taxYear).toMatchObject({
      gross: 30_000_000,
      jabatan: 1_500_000,
      ptkp: 58_500_000,
      taxable: 0,
      tax: 0,
      withheld: 0,
    });

    // The server holds the tax to the setting: none held, or the year settled early, is refused.
    const op = await lastOp(h, 'pay.salary_paid');
    const november = (await h.ownOps()).filter((o) => o.type === 'pay.salary_paid')[1]!;
    await h.pay(
      'voidPayout',
      { payoutId: op.entityId, repaymentId: null, paid: 10_400_000, reason: 'x' },
      h.storeOwnerId,
    );
    const refusal = async (base: SignedOperation, payload: Record<string, unknown>, id: string) =>
      h.checkRule(forged(base, payload, id)).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    expect(await refusal(op, {}, '0191e000-0000-7000-8000-0000000c9001')).toBeNull();
    expect(
      await refusal(op, { pph21: 0, paid: 10_000_000 }, '0191e000-0000-7000-8000-0000000c9002'),
    ).toBe('pay.refusal.taxNotAsSet');
    expect(await refusal(op, { taxMethod: 'ter' }, '0191e000-0000-7000-8000-0000000c9003')).toBe(
      'pay.refusal.taxNotAsSet',
    );
    await h.pay(
      'voidPayout',
      { payoutId: november.entityId, repaymentId: null, paid: 9_800_000, reason: 'x' },
      h.storeOwnerId,
    );
    expect(
      await refusal(november, { taxMethod: 'year' }, '0191e000-0000-7000-8000-0000000c9004'),
    ).toBe('pay.refusal.yearNotSettled');
  });
});

describe('kasbon', () => {
  test('one balance per person; repayments pay the oldest first', async () => {
    const h = await harness(9201);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 1_000_000,
        account: 'cash',
        reason: 'Biaya sekolah anak',
        installment: 300_000,
      },
      h.managerId,
    );
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 200_000,
        account: 'cash',
        reason: 'Bensin',
        installment: 200_000,
      },
      h.storeOwnerId,
    );
    const kasbon = async () =>
      (await h.payQuery('kasbon', { userId: h.technicianId }, h.managerId)).rows[0] as {
        balance: number;
        installment: number;
      };
    expect(await kasbon()).toMatchObject({ balance: 1_200_000, installment: 500_000 });
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 1_000_000, account: 'cash', note: null },
      h.managerId,
    );
    // The first kasbon is paid off, so only the second's installment is left.
    expect(await kasbon()).toMatchObject({ balance: 200_000, installment: 200_000 });
    await expectRefused(
      h.pay(
        'repayAdvance',
        { userId: h.technicianId, amount: 300_000, account: 'cash', note: null },
        h.managerId,
      ),
      'VALIDATION_FAILED',
      'pay.refusal.aboveBalance',
    );
  });

  test('never to oneself, never an installment above the kasbon', async () => {
    const h = await harness(9202);
    const give = (userId: string, installment: number) =>
      h.pay(
        'giveAdvance',
        { userId, amount: 500_000, account: 'cash', reason: 'Kontrakan', installment },
        h.managerId,
      );
    await expectRefused(give(h.managerId, 100_000), 'PERMISSION_DENIED', 'pay.refusal.self');
    await expectRefused(
      give(h.technicianId, 600_000),
      'VALIDATION_FAILED',
      'pay.refusal.installmentAboveAmount',
    );
    // The cashier keeps no kasbon.
    await expectRefused(
      h.pay(
        'giveAdvance',
        { userId: h.technicianId, amount: 500_000, account: 'cash', reason: 'x', installment: 100 },
        h.cashierId,
      ),
      'PERMISSION_DENIED',
    );
  });

  test('nobody repays or cancels their own kasbon', async () => {
    const h = await harness(9206);
    await h.pay(
      'giveAdvance',
      {
        userId: h.managerId,
        amount: 500_000,
        account: 'cash',
        reason: 'Kontrakan',
        installment: 100_000,
      },
      h.storeOwnerId,
    );
    const grant = await lastOp(h, 'pay.advance_granted');
    await expectRefused(
      h.pay(
        'repayAdvance',
        { userId: h.managerId, amount: 500_000, account: 'cash', note: null },
        h.managerId,
      ),
      'PERMISSION_DENIED',
      'pay.refusal.self',
    );
    await expectRefused(
      h.pay('voidAdvance', { id: grant.entityId, reason: 'x' }, h.managerId),
      'PERMISSION_DENIED',
    );
    // Someone else records it.
    await h.pay(
      'repayAdvance',
      { userId: h.managerId, amount: 100_000, account: 'cash', note: null },
      h.storeOwnerId,
    );
    const repayment = await lastOp(h, 'pay.advance_settled');
    await expectRefused(
      h.pay('voidRepayment', { id: repayment.entityId, reason: 'x' }, h.managerId),
      'PERMISSION_DENIED',
    );
  });

  test('a kasbon from a drawer is no longer offered to cancel once a later count was settled', async () => {
    const h = await harness(9207);
    await h.money('moveCash', { kind: 'float', amount: 600_000, reason: 'Modal' }, h.storeOwnerId);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 500_000,
        account: 'cash',
        reason: 'Kontrakan',
        installment: 100_000,
      },
      h.storeOwnerId,
    );
    const grant = await lastOp(h, 'pay.advance_granted');
    const advance = async () =>
      (
        (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId)).rows[0] as {
          advances: { id: string; drawerSettled: boolean }[];
        }
      ).advances[0]!;
    expect(await advance()).toMatchObject({ id: grant.entityId, drawerSettled: false });
    const { expected } = (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.storeOwnerId))
      .rows[0] as { expected: number };
    const { entryId: countId } = (await h.money(
      'countCash',
      { counted: expected - 10_000, note: '' },
      h.storeOwnerId,
    )) as { entryId: string };
    await h.money('adjustCash', { amount: -10_000, countId, reason: 'Kurang' }, h.storeOwnerId);
    await expectRefused(
      h.pay('voidAdvance', { id: grant.entityId, reason: 'Salah' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'money.refusal.laterCountSettled',
    );
    // The statement reads the same lock, so "Lainnya" stops offering the cancel.
    expect(await advance()).toMatchObject({ drawerSettled: true });
  });

  test('only an owner writes off what is left', async () => {
    const h = await harness(9203);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 400_000,
        account: 'cash',
        reason: 'x',
        installment: 100_000,
      },
      h.managerId,
    );
    await expectRefused(
      h.pay('writeOffAdvance', { userId: h.technicianId, reason: 'Keluar' }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.pay('writeOffAdvance', { userId: h.technicianId, reason: 'Keluar' }, h.storeOwnerId);
    expect(
      (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId)).rows[0],
    ).toMatchObject({ balance: 0 });
  });

  test('a write-off can be cancelled, a part-repaid kasbon not', async () => {
    const h = await harness(9208);
    await h.money('moveCash', { kind: 'float', amount: 600_000, reason: 'Modal' }, h.storeOwnerId);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 400_000,
        account: 'cash',
        reason: 'x',
        installment: 100_000,
      },
      h.storeOwnerId,
    );
    const grant = await lastOp(h, 'pay.advance_granted');
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 100_000, account: 'cash', note: null },
      h.storeOwnerId,
    );
    const kasbon = (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId))
      .rows[0] as KasbonStatement;
    const lines = kasbonLines(kasbon, OWNER_CAN);
    expect(lines.find((line) => line.row.id === grant.entityId)?.undo).toBeNull();
    await expectRefused(
      h.pay('voidAdvance', { id: grant.entityId, reason: 'x' }, h.storeOwnerId),
      'INVALID_TRANSITION',
      'pay.refusal.advanceSettled',
    );
    await h.pay('writeOffAdvance', { userId: h.technicianId, reason: 'Keluar' }, h.storeOwnerId);
    const writeOff = await lastOp(h, 'pay.advance_settled');
    const after = (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId))
      .rows[0] as KasbonStatement;
    expect(
      kasbonLines(after, OWNER_CAN).find((l) => l.row.id === writeOff.entityId)?.undo,
    ).toMatchObject({ kind: 'writtenOff', amount: 300_000 });
    const cancel = { id: writeOff.entityId, reason: 'x' };
    await expectRefused(h.pay('voidRepayment', cancel, h.managerId), 'PERMISSION_DENIED');
    await h.pay('voidRepayment', cancel, h.storeOwnerId);
    expect(
      (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId)).rows[0],
    ).toMatchObject({ balance: 300_000, installment: 100_000 });
  });

  test('a Manajer gives kasbon up to the store limit; above it an owner approves', async () => {
    const h = await harness(9204);
    const input = {
      userId: h.technicianId,
      amount: 1_500_000,
      account: 'cash',
      reason: 'Biaya rumah sakit',
      installment: 500_000,
    };
    await expectRefused(
      h.pay('giveAdvance', input, h.managerId),
      'PERMISSION_DENIED',
      'money.refusal.overLimit',
    );
    // Within the limit is the Manajer's own decision.
    await h.pay('giveAdvance', { ...input, amount: 1_000_000 }, h.managerId);
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: 'pay.advance', input, reason: 'Darurat' },
      h.managerId,
    )) as { requestId: string };
    await expectRefused(
      h.approvals('approveRequest', { requestId }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    expect(
      (await h.payQuery('kasbon', { userId: h.technicianId }, h.managerId)).rows[0],
    ).toMatchObject({ balance: 2_500_000, installment: 1_000_000 });
  });
});

describe('the kasbon limit', () => {
  test('is for what the person owes after it, so kasbon in pieces is refused', async () => {
    const h = await harness(9206);
    const give = (amount: number) =>
      h.pay(
        'giveAdvance',
        { userId: h.technicianId, amount, account: 'cash', reason: 'x', installment: amount },
        h.managerId,
      );
    await give(600_000);
    await expectRefused(give(600_000), 'PERMISSION_DENIED', 'pay.refusal.overLimit');
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 300_000, account: 'cash', note: null },
      h.managerId,
    );
    // Paid down, there is room again.
    await give(600_000);
    // An owner decides above the limit.
    await h.pay(
      'giveAdvance',
      { userId: h.technicianId, amount: 600_000, account: 'cash', reason: 'x', installment: 1 },
      h.storeOwnerId,
    );
  });
});

describe('monthly pay', () => {
  async function paidMonth(h: RepairHarness) {
    await h.pay('setStoreCommission', { commissionPercent: 40 }, h.storeOwnerId);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 3_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 1_000_000,
        account: 'cash',
        reason: 'x',
        installment: 300_000,
      },
      h.managerId,
    );
    const { itemId } = await stockedLcd(h);
    await handedOver(h, await repairedWithLcd(h, itemId));
    return itemId;
  }

  const month = (h: RepairHarness) => monthOf(h.now());

  test('payouts are cancelled newest first', async () => {
    const h = await harness(9309);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 1_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    const [year, number] = month(h).split('-').map(Number) as [number, number];
    const before =
      number === 1
        ? `${String(year - 1)}-12`
        : `${String(year)}-${String(number - 1).padStart(2, '0')}`;
    const pay = (m: string) =>
      h.pay(
        'payMonth',
        {
          userId: h.technicianId,
          month: m,
          salary: 1_000_000,
          deduction: 0,
          account: 'cash',
          note: null,
          at: h.now(),
        },
        h.storeOwnerId,
      );
    await pay(before);
    const older = await lastOp(h, 'pay.salary_paid');
    h.advance(60_000);
    await pay(month(h));
    const voidOlder = h.pay(
      'voidPayout',
      { payoutId: older.entityId, repaymentId: null, paid: 1_000_000, reason: 'Salah' },
      h.storeOwnerId,
    );
    await expectRefused(voidOlder, 'INVALID_TRANSITION', 'pay.refusal.newerPayout');
  });

  test('salary + commission − installment, once a month', async () => {
    const h = await harness(9301);
    await paidMonth(h);
    const result = await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: month(h),
        salary: 3_000_000,
        deduction: 300_000,
        account: 'cash',
        note: null,
        at: h.now(),
      },
      h.storeOwnerId,
    );
    expect(result).toMatchObject({ commission: 180_000, deduction: 300_000, paid: 2_880_000 });
    const s = await statement(h, h.technicianId);
    expect(s.commission).toMatchObject({ earned: 180_000, paid: 180_000, owed: 0 });
    expect(s.kasbon).toMatchObject({ balance: 700_000 });
    expect(s.paidThisMonth).toBe(true);
    await expectRefused(
      h.pay(
        'payMonth',
        {
          userId: h.technicianId,
          month: month(h),
          salary: 0,
          deduction: 0,
          account: 'cash',
          at: h.now(),
        },
        h.storeOwnerId,
      ),
      'INVALID_TRANSITION',
      'pay.refusal.monthPaid',
    );
  });

  test('what is taken back after a payout comes off the next one', async () => {
    const h = await harness(9302);
    const itemId = await paidMonth(h);
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: month(h),
        salary: 3_000_000,
        deduction: 0,
        account: 'cash',
        at: h.now(),
      },
      h.storeOwnerId,
    );
    // A second phone, then a take-back of the first's commission by hand.
    await h.pay(
      'adjustCommission',
      { userId: h.technicianId, amount: -230_000, reason: 'Garansi' },
      h.storeOwnerId,
    );
    await handedOver(h, await repairedWithLcd(h, itemId));
    expect((await statement(h, h.technicianId)).commission.owed).toBe(180_000 - 230_000);
  });

  test('cancelling a payout owes its commission and its installment again', async () => {
    const h = await harness(9303);
    await paidMonth(h);
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: month(h),
        salary: 3_000_000,
        deduction: 300_000,
        account: 'cash',
        at: h.now(),
      },
      h.storeOwnerId,
    );
    const payout = (await statement(h, h.technicianId)).payouts[0]!;
    const repaymentId = (await lastOp(h, 'pay.advance_settled')).entityId;
    await h.pay(
      'voidPayout',
      { payoutId: payout.id, repaymentId, paid: payout.paid, reason: 'Salah orang' },
      h.storeOwnerId,
    );
    const s = await statement(h, h.technicianId);
    expect(s.commission.owed).toBe(180_000);
    expect(s.kasbon).toMatchObject({ balance: 1_000_000 });
    expect(s.paidThisMonth).toBe(false);
  });

  test('the server holds a payout to its own figures', async () => {
    const h = await harness(9304);
    await paidMonth(h);
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: month(h),
        salary: 3_000_000,
        deduction: 300_000,
        account: 'cash',
        at: h.now(),
      },
      h.storeOwnerId,
    );
    const op = await lastOp(h, 'pay.salary_paid');
    await h.pay(
      'voidPayout',
      {
        payoutId: op.entityId,
        repaymentId: (op.payload as { repaymentId: string }).repaymentId,
        paid: (op.payload as { paid: number }).paid,
        reason: 'x',
      },
      h.storeOwnerId,
    );
    const fresh = '0191e000-0000-7000-8000-0000000c0de1';
    const refusal = async (payload: Record<string, unknown>) =>
      h.checkRule(forged(op, payload, fresh)).then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );
    // As recorded, it would pass again (the first one is cancelled).
    expect(await refusal({ repaymentId: null, deduction: 0, paid: 3_180_000 })).toBeNull();
    expect(
      await refusal({ commission: 180_001, deduction: 0, repaymentId: null, paid: 3_180_001 }),
    ).toBe('pay.refusal.commissionAboveOwed');
    expect(
      await refusal({ salary: 3_000_001, deduction: 0, repaymentId: null, paid: 3_180_001 }),
    ).toBe('pay.refusal.salaryAboveTerms');
    // Less than the set salary is fine only with a reason on it.
    expect(
      await refusal({ salary: 2_000_000, deduction: 0, repaymentId: null, paid: 2_180_000 }),
    ).toBe('pay.refusal.salaryBelowTermsNote');
    expect(
      await refusal({
        salary: 2_000_000,
        deduction: 0,
        repaymentId: null,
        paid: 2_180_000,
        note: 'Masuk tanggal 10',
      }),
    ).toBeNull();
    expect(await refusal({ deduction: 0, repaymentId: null, paid: 3_500_000 })).toBe(
      'pay.refusal.paidNotTotal',
    );
    // An installment beyond the kasbon, read on a phone that had not heard of a repayment since,
    // stands: the pay was handed over less it, and the person is owed the difference back.
    expect(await refusal({ deduction: 1_000_001, paid: 2_179_999 })).toBeNull();
    expect(
      await refusal({ userId: h.storeOwnerId, deduction: 0, repaymentId: null, paid: 3_180_000 }),
    ).toBe('pay.refusal.self');
    expect(
      await refusal({ month: '2030-01', deduction: 0, repaymentId: null, paid: 3_180_000 }),
    ).toBe('pay.refusal.monthOutOfRange');
  });

  test('an installment off pay records only with its payout, as it says', async () => {
    const h = await harness(9305);
    await paidMonth(h);
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: month(h),
        salary: 3_000_000,
        deduction: 300_000,
        account: 'cash',
        at: h.now(),
      },
      h.storeOwnerId,
    );
    const op = await lastOp(h, 'pay.advance_settled');
    const fresh = '0191e000-0000-7000-8000-0000000c0de2';
    await expect(h.checkRule(forged(op, { amount: 900_000 }, fresh))).rejects.toSatisfy(
      (e: unknown) => refusalKeyOf(e) === 'pay.refusal.repaymentNotAsPayout',
    );
  });
});

describe('in Kas', () => {
  const DAY = 86_400_000;
  const drawer = async (h: RepairHarness) =>
    Number((await h.moneyQuery('cashDrawer', { counts: 0 }, h.ownerId)).rows[0].expected);
  const entries = async (h: RepairHarness) =>
    (await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, h.cashierId))
      .rows as MoneyEntryRow[];
  const kasbon = (h: RepairHarness, amount: number) =>
    h.pay(
      'giveAdvance',
      { userId: h.technicianId, amount, account: 'cash', reason: 'x', installment: amount },
      h.storeOwnerId,
    ) as Promise<{ advanceId: string }>;

  test('a kasbon leaves the drawer, an installment comes back, a write-off leaves it alone', async () => {
    const h = await harness(9401);
    const start = await drawer(h);
    await kasbon(h, 600_000);
    expect(await drawer(h)).toBe(start - 600_000);
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 200_000, account: 'cash', note: null },
      h.managerId,
    );
    expect(await drawer(h)).toBe(start - 400_000);
    await h.pay('writeOffAdvance', { userId: h.technicianId, reason: 'Keluar' }, h.storeOwnerId);
    expect(await drawer(h)).toBe(start - 400_000);

    const rows = await entries(h);
    expect(drawerMoves(rows, 'cash', BUILT_IN_CATEGORY_LISTS)).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ label: 'money.kas.kasbonGranted', delta: -600_000 }),
        expect.objectContaining({ label: 'money.kas.kasbonSettled', delta: 200_000 }),
      ]),
    );
    // The write-off is the store's cost: staff advances down, expense up, no cash moved.
    const writeOff = rows.find((r) => r.kind === 'kasbon_settled' && r.account === 'expense')!;
    expect(writeOff.amount).toBe(400_000);
  });

  test('a month paid from the drawer leaves it; cancelled, the cash is back', async () => {
    const h = await harness(9402);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await kasbon(h, 500_000);
    const before = await drawer(h);
    const { payoutId } = (await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: monthOf(h.now()),
        salary: 2_000_000,
        deduction: 500_000,
        account: 'cash',
        at: h.now(),
      },
      h.storeOwnerId,
    )) as { payoutId: string };
    // Only what was handed over leaves; the installment held back never touched the drawer.
    expect(await drawer(h)).toBe(before - 1_500_000);
    const repaymentId = (await lastOp(h, 'pay.advance_settled')).entityId;
    await h.pay(
      'voidPayout',
      { payoutId, repaymentId, paid: 1_500_000, reason: 'Salah orang' },
      h.storeOwnerId,
    );
    expect(await drawer(h)).toBe(before);
  });

  test('an owner pays a month and a kasbon from their own money: the drawer is untouched', async () => {
    const h = await harness(9410);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    const before = await drawer(h);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 300_000,
        account: 'owner_capital',
        reason: 'x',
        installment: 100_000,
      },
      h.storeOwnerId,
    );
    await h.pay(
      'payMonth',
      {
        userId: h.technicianId,
        month: monthOf(h.now()),
        salary: 2_000_000,
        deduction: 0,
        account: 'owner_capital',
        at: h.now(),
      },
      h.storeOwnerId,
    );
    expect(await drawer(h)).toBe(before);
    const rows = await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, h.ownerId);
    expect(
      (rows.rows as MoneyEntryRow[])
        .filter((r) => r.account === 'owner_capital')
        .map((r) => [r.kind, r.amount]),
    ).toEqual(
      expect.arrayContaining([
        ['kasbon_granted', 300_000],
        ['salary_paid', 2_000_000],
      ]),
    );
  });

  test('only an owner says the money came from their own pocket', async () => {
    const h = await harness(9411);
    await expectRefused(
      h.pay(
        'giveAdvance',
        {
          userId: h.technicianId,
          amount: 300_000,
          account: 'owner_capital',
          reason: 'x',
          installment: 100_000,
        },
        h.managerId,
      ),
      'PERMISSION_DENIED',
      'money.refusal.payoutNotAllowed',
    );
  });

  test('an owner records a kasbon owed from before Bolusi: no money moves, the person owes it', async () => {
    const h = await harness(9412);
    const before = await drawer(h);
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 750_000,
        account: 'opening_balance',
        reason: 'Kasbon lama',
        installment: 250_000,
      },
      h.storeOwnerId,
    );
    expect(await drawer(h)).toBe(before);
    const owed = await h.payQuery('kasbon', { userId: h.technicianId }, h.managerId);
    expect(owed.rows[0]).toMatchObject({ balance: 750_000, installment: 250_000 });
    const rows = (await h.moneyQuery('moneyEntries', { from: 0, to: h.now() + DAY }, h.ownerId))
      .rows as MoneyEntryRow[];
    expect(
      rows.filter((r) => r.account === 'opening_balance').map((r) => [r.kind, r.amount]),
    ).toEqual([['kasbon_granted', 750_000]]);
    // Entered once per person: the same sheet imported on another device adds nothing.
    await expectRefused(
      h.pay(
        'giveAdvance',
        {
          userId: h.technicianId,
          amount: 750_000,
          account: 'opening_balance',
          reason: 'Kasbon lama',
          installment: 250_000,
        },
        h.storeOwnerId,
      ),
      'VALIDATION_FAILED',
      'pay.refusal.openingKasbonExists',
    );
    await expectRefused(
      h.pay(
        'giveAdvance',
        {
          userId: h.technicianId,
          amount: 100_000,
          account: 'opening_balance',
          reason: 'x',
          installment: 100_000,
        },
        h.managerId,
      ),
      'PERMISSION_DENIED',
      'money.refusal.payoutNotAllowed',
    );
  });

  test('nobody hands out more than the drawer holds', async () => {
    const h = await openRepairHarness(9403);
    open.push(h);
    await h.money('moveCash', { kind: 'float', amount: 100_000, reason: 'Modal' }, h.cashierId);
    await expectRefused(kasbon(h, 150_000), 'VALIDATION_FAILED', 'money.refusal.moveAboveDrawer');
  });

  test('a kasbon and a repayment are recorded only after their money, and cancelled the same way', async () => {
    const h = await harness(9404);
    const directory = {
      holdsPermission: async (userId: string, permission: string) =>
        h.hasPermission(userId, permission),
    };
    await kasbon(h, 300_000);
    const grant = await lastOp(h, 'pay.advance_granted');
    const grantMoney = await lastOp(h, 'money.kasbon_granted');
    await expectRefused(
      h.checkRule(grantMoney),
      'VALIDATION_FAILED',
      'money.refusal.alreadyRecorded',
    );
    const fresh = (n: number) =>
      `0191e000-0000-7000-8000-0000000c0d${n.toString(16).padStart(2, '0')}`;
    // Pushed alone, as a modified app could, a kasbon with no money behind it is refused.
    await expectRefused(
      h.checkRule({ ...grant, entityId: fresh(1) }, undefined, directory),
      'VALIDATION_FAILED',
      'pay.refusal.moneyNotRecorded',
    );
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 100_000, account: 'cash', note: null },
      h.managerId,
    );
    const repay = await lastOp(h, 'pay.advance_settled');
    const repayMoney = await lastOp(h, 'money.kasbon_settled');
    // A repayment that brought no cash in would clear the kasbon for free.
    await expectRefused(
      h.checkRule({ ...repay, entityId: fresh(2) }),
      'VALIDATION_FAILED',
      'pay.refusal.moneyNotRecorded',
    );
    // Its money alone stands: cash into the drawer.
    await expect(h.checkRule({ ...repayMoney, entityId: fresh(3) })).resolves.toBeUndefined();
    await h.pay('voidRepayment', { id: repay.entityId, reason: 'x' }, h.storeOwnerId);
    // Cancelled while its money still stands out of the drawer: refused.
    const voidGrant = { ...grant, type: 'pay.advance_voided', payload: { reason: 'x' } };
    await expectRefused(
      h.checkRule(voidGrant as SignedOperation),
      'VALIDATION_FAILED',
      'pay.refusal.moneyNotRecorded',
    );
    await h.pay('voidAdvance', { id: grant.entityId, reason: 'x' }, h.storeOwnerId);
    expect(
      (await h.payQuery('kasbon', { userId: h.technicianId }, h.storeOwnerId)).rows[0],
    ).toMatchObject({ balance: 0 });
  });

  test('money for a kasbon alone is held to the giver’s limit, and a write-off to the owners', async () => {
    const h = await harness(9405);
    await kasbon(h, 300_000);
    const grantMoney = await lastOp(h, 'money.kasbon_granted');
    const alone = { ...grantMoney, entityId: '0191e000-0000-7000-8000-0000000c0e01' };
    await expectRefused(
      h.checkRule(alone, () => Promise.resolve(false)),
      'PERMISSION_DENIED',
      'money.refusal.overLimit',
    );
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 100_000, account: 'cash', note: null },
      h.managerId,
    );
    // A repayment for more than its money brought in, or by someone else.
    const repay = await lastOp(h, 'pay.advance_settled');
    await h.db.deleteFrom('payRepayments').where('id', '=', repay.entityId).execute();
    for (const forgery of [
      forged(repay, { amount: 150_000 }, repay.entityId),
      { ...repay, userId: h.storeOwnerId },
    ]) {
      await expectRefused(
        h.checkRule(forgery),
        'VALIDATION_FAILED',
        'pay.refusal.moneyNotRecorded',
      );
    }
    await expect(h.checkRule(repay)).resolves.toBeUndefined();
    await h.pay('writeOffAdvance', { userId: h.technicianId, reason: 'Keluar' }, h.storeOwnerId);
    const writeOff = await lastOp(h, 'money.kasbon_settled');
    const notOwner = {
      holdsPermission: (_userId: string, permissionId: string) =>
        Promise.resolve(permissionId !== 'pay.manage'),
    };
    await expectRefused(
      h.checkRule(
        { ...writeOff, entityId: '0191e000-0000-7000-8000-0000000c0e02' },
        undefined,
        notOwner,
      ),
      'PERMISSION_DENIED',
      'money.refusal.payoutNotAllowed',
    );
  });
});

describe('where kasbon moves', () => {
  const MANAGER_ROLE = 'role-manager';
  const CASHIER_ROLE = 'role-cashier';

  async function bank(h: RepairHarness): Promise<string> {
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BRI toko' },
      h.ownerId,
    )) as { accountId: string };
    return `account:${accountId}`;
  }

  async function drawerFor(h: RepairHarness, roleId: string): Promise<string> {
    const { drawer } = (await h.money(
      'saveDrawer',
      { name: 'Laci aksesoris', roleIds: [roleId] },
      h.ownerId,
    )) as { drawer: string };
    await h.money(
      'moveCash',
      { kind: 'float', amount: 5_000_000, reason: 'Modal', account: null, drawer },
      h.storeOwnerId,
    );
    return drawer;
  }

  const give = (h: RepairHarness, account: string, by: string) =>
    h.pay(
      'giveAdvance',
      { userId: h.technicianId, amount: 300_000, account, reason: 'x', installment: 100_000 },
      by,
    );

  test('a Manajer gives from a bank account, but only an owner records a repayment into one', async () => {
    const h = await harness(9501);
    const bri = await bank(h);
    await give(h, bri, h.managerId);
    const repay = { userId: h.technicianId, amount: 100_000, account: bri, note: null };
    await expectRefused(
      h.pay('repayAdvance', repay, h.managerId),
      'PERMISSION_DENIED',
      'money.refusal.accountMoneyNotAllowed',
    );
    await h.pay('repayAdvance', repay, h.storeOwnerId);
  });

  test('kasbon comes from any drawer its giver uses, and from no other', async () => {
    const h = await harness(9502);
    await give(h, await drawerFor(h, MANAGER_ROLE), h.managerId);
    await expectRefused(
      give(h, await drawerFor(h, CASHIER_ROLE), h.managerId),
      'PERMISSION_DENIED',
      'money.refusal.drawerNotYours',
    );
  });

  test('only an owner cancels a repayment: its cash would leave no trace in a count', async () => {
    const h = await harness(9503);
    await give(h, 'cash', h.managerId);
    await h.pay(
      'repayAdvance',
      { userId: h.technicianId, amount: 100_000, account: 'cash', note: null },
      h.managerId,
    );
    const repaymentId = (await lastOp(h, 'pay.advance_settled')).entityId;
    await expectRefused(
      h.pay('voidRepayment', { id: repaymentId, reason: 'Salah' }, h.managerId),
      'PERMISSION_DENIED',
    );
    await h.pay('voidRepayment', { id: repaymentId, reason: 'Salah' }, h.storeOwnerId);
  });
});

describe('someone who left is still paid what they are owed', () => {
  /** A payout as a pushed op, judged with `active` deciding who holds `pay.own` now. */
  function payout(h: RepairHarness, userId: string, salary: number, id: string) {
    return {
      id,
      tenantId: h.tenantId,
      storeId: h.storeId,
      deviceId: h.deviceId,
      userId: h.storeOwnerId,
      timestamp: h.now(),
      type: 'pay.salary_paid',
      entityType: 'pay_payout',
      entityId: id,
      schemaVersion: 3,
      payload: {
        userId,
        month: monthOf(h.now()),
        salary,
        commission: 0,
        deduction: 0,
        repaymentId: null,
        paid: salary,
        account: 'cash',
        note: null,
        bpjs: 0,
        bpjsStore: 0,
        pph21: 0,
        taxGross: 0,
        taxPension: 0,
        taxMethod: 'ter',
      },
    } as unknown as SignedOperation;
  }
  // The technician was deactivated: they hold nothing any more, everyone else as before.
  const inactive = (h: RepairHarness) => ({
    holdsPermission: (userId: string) => Promise.resolve(userId !== h.technicianId),
  });

  test('a last payout to a deactivated technician with pay records here is accepted', async () => {
    const h = await harness(9401);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await expect(
      h.checkRule(
        payout(h, h.technicianId, 2_000_000, '01920000-0000-7000-8000-0000000a1001'),
        undefined,
        inactive(h),
      ),
    ).resolves.toBeUndefined();
    // Still held to their terms.
    await expectRefused(
      h.checkRule(
        payout(h, h.technicianId, 2_000_001, '01920000-0000-7000-8000-0000000a1002'),
        undefined,
        inactive(h),
      ),
      'VALIDATION_FAILED',
      'pay.refusal.salaryAboveTerms',
    );
  });

  test('their commission can still be put right before that last payout', async () => {
    const h = await harness(9404);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    const id = '01920000-0000-7000-8000-0000000a1003';
    const adjust = {
      ...payout(h, h.technicianId, 0, id),
      type: 'pay.commission_adjusted',
      entityType: 'pay_adjustment',
      schemaVersion: 1,
      payload: { userId: h.technicianId, amount: -50_000, reason: 'Salah hitung' },
    } as unknown as SignedOperation;
    await expect(h.checkRule(adjust, undefined, inactive(h))).resolves.toBeUndefined();
    // Someone who never worked here has none.
    await expectRefused(
      h.checkRule(
        { ...adjust, payload: { ...adjust.payload, userId: id } } as SignedOperation,
        undefined,
        { holdsPermission: () => Promise.resolve(false) },
      ),
      'VALIDATION_FAILED',
      'pay.refusal.notStaff',
    );
  });

  test('a payout made before a pay cut stands at the salary it was paid on', async () => {
    const h = await harness(9403);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 3_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    // Paid offline at 3.000.000; the cut to 2.000.000 reached the server first.
    const paid = payout(h, h.technicianId, 3_000_000, '01920000-0000-7000-8000-0000000a1004');
    h.advance(60_000);
    await h.pay(
      'setTerms',
      { userId: h.technicianId, salary: 2_000_000, commissionPercent: null },
      h.storeOwnerId,
    );
    await expect(h.checkRule(paid)).resolves.toBeUndefined();
    // One made after the cut is held to it.
    h.advance(60_000);
    await expectRefused(
      h.checkRule(payout(h, h.technicianId, 3_000_000, '01920000-0000-7000-8000-0000000a1005')),
      'VALIDATION_FAILED',
      'pay.refusal.salaryAboveTerms',
    );
  });

  test('nobody who never had pay here is paid once they hold nothing', async () => {
    const h = await harness(9402);
    await expectRefused(
      h.checkRule(
        payout(h, h.technicianId, 0, '01920000-0000-7000-8000-0000000a1003'),
        undefined,
        inactive(h),
      ),
      'VALIDATION_FAILED',
      'pay.refusal.notStaff',
    );
  });

  test('Gaji reads when each person last had pay here', async () => {
    const h = await harness(9403);
    const before = h.now();
    await h.pay(
      'giveAdvance',
      {
        userId: h.technicianId,
        amount: 500_000,
        account: 'cash',
        reason: 'Sewa kos',
        installment: 250_000,
      },
      h.storeOwnerId,
    );
    const board = (
      await h.payQuery(
        'payPeople',
        { userIds: [h.technicianId, h.technician2Id], at: h.now() },
        h.storeOwnerId,
      )
    ).rows[0] as { people: { userId: string; lastPayRecord: number | null }[] };
    const last = new Map(board.people.map((row) => [row.userId, row.lastPayRecord]));
    expect(last.get(h.technicianId)).toBeGreaterThanOrEqual(before);
    expect(last.get(h.technician2Id)).toBeNull();
  });
});
