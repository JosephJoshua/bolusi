// Ops no screen can write. A changed app signs whatever it likes with a phone's own key, so each rule
// is asked about a real op with one thing altered, and must refuse it for that reason alone.
import { DomainError, refusalKeyOf } from '@bolusi/core';
import { storeDayBounds, type SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { priceCategoriesBasisOf, type PriceCategoryRow } from '../src/sales/queries.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
beforeEach(async () => {
  h = await openRepairHarness(8801);
});
afterEach(async () => {
  await h.close();
});

/** A record id nothing here has. */
const UNKNOWN = '0191e000-0000-7000-8000-00000000f0f0';

/** What the rule says of `op`: its refusal, or 'accepted'. */
async function verdict(op: SignedOperation): Promise<string> {
  try {
    await h.checkRule(op, undefined, {
      holdsPermission: async (userId, permission) => h.hasPermission(userId, permission),
    });
    return 'accepted';
  } catch (error) {
    if (error instanceof DomainError) return refusalKeyOf(error) ?? error.code;
    throw error;
  }
}

/** The ops `command` writes, which are then taken back. */
function written(command: () => Promise<unknown>): Promise<readonly SignedOperation[]> {
  return h.attempt(async () => {
    const before = new Set((await h.ownOps()).map(({ id }) => id));
    await command();
    return (await h.ownOps()).filter(({ id }) => !before.has(id));
  });
}

/**
 * The verdicts on the op of `type` that `command` writes, as written and with `change` made to its
 * payload. What the command wrote before it is recorded first.
 */
async function forged(
  type: string,
  command: () => Promise<unknown>,
  change: Record<string, unknown>,
): Promise<{ real: string; forged: string }> {
  const ops = await written(command);
  const at = ops.findIndex((op) => op.type === type);
  expect(at, `${type} is written`).toBeGreaterThanOrEqual(0);
  return h.attempt(async () => {
    for (const [index, op] of ops.slice(0, at).entries()) await h.deliverPulled(op, index + 1);
    const real = ops[at]!;
    const payload = { ...(real.payload as object), ...change };
    return {
      real: await verdict(real),
      forged: await verdict({ ...real, payload } as SignedOperation),
    };
  });
}

const payment = (extra: object, amount = 20_000) => ({ account: 'cash', amount, ...extra });
const titipan = (customerId: string) =>
  payment({ account: 'customer_deposits', depositOf: customerId });

describe('a payment', () => {
  /** A sale on bon to Yakob, with Rp 50.000 of Titipan each for Yakob and Maria. */
  async function owed() {
    const categories = (await h.salesQuery('priceCategories', {}, h.ownerId)).rows;
    const basis = priceCategoriesBasisOf(categories as unknown as PriceCategoryRow[]);
    const umum = { name: 'Umum', bonLimit: 1_000_000 };
    await h.sales('setPriceCategories', { basis, umum, others: [] }, h.ownerId);
    const customer = async (name: string, phone: string) => {
      const added = await h.sales('addSaleCustomer', { name, phone }, h.cashierId);
      const { customerId } = added as { customerId: string };
      const document = { kind: 'customer_deposit', id: customerId, label: 'Titipan' };
      await h.money('receivePayments', { document, payments: [payment({}, 50_000)] }, h.cashierId);
      return customerId;
    };
    const yakob = await customer('Yakob', '081299990000');
    const maria = await customer('Maria', '081299990001');
    const item = { name: 'Softcase', code: null, fits: [] };
    const { itemId } = (await h.runInventory('addItem', item, h.storeOwnerId)) as {
      itemId: string;
    };
    await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
    const prices = [{ categoryId: h.tenantId, price: 35_000 }];
    await h.sales('setPrices', { itemId, prices }, h.ownerId);
    const sold = (await h.sales(
      'recordSale',
      { customerId: yakob, lines: [{ itemId, qty: 1 }], payments: [], bon: 35_000 },
      h.cashierId,
    )) as { saleId: string; saleNumber: string };
    const document = { kind: 'sales.sale', id: sold.saleId, label: sold.saleNumber };
    const pay = (by: object) => () =>
      h.money('receivePayments', { document, payments: [by] } as never, h.cashierId);
    return { yakob, maria, pay };
  }
  const PAID = 'money.payment_received';

  test('never comes out of another customer’s Titipan', async () => {
    const { yakob, maria, pay } = await owed();
    expect(await forged(PAID, pay(titipan(yakob)), { depositOf: maria })).toEqual({
      real: 'accepted',
      forged: 'money.refusal.notDepositCustomer',
    });
  });

  test('from a Titipan hands over no cash and stands in for no other payment', async () => {
    const { yakob, pay } = await owed();
    expect((await forged(PAID, pay(titipan(yakob)), { tendered: 50_000 })).forged).toBe(
      'money.refusal.tenderedTooLow',
    );
    expect((await forged(PAID, pay(titipan(yakob)), { replaces: UNKNOWN })).forged).toBe(
      'money.refusal.replacementNotFound',
    );
  });

  test('in cash names no Titipan', async () => {
    const { yakob, pay } = await owed();
    expect(await forged(PAID, pay(payment({})), { depositOf: yakob })).toEqual({
      real: 'accepted',
      forged: 'money.refusal.notDepositCustomer',
    });
  });
});

describe('cash', () => {
  const move =
    (kind: 'float', extra: object = {}) =>
    () =>
      h.money(
        'moveCash',
        { kind, amount: 100_000, reason: 'Modal', account: null, ...extra },
        h.cashierId,
      );

  test('put in the drawer names no account it did not go through', async () => {
    expect(await forged('money.cash_moved', move('float'), { account: 'account:x' })).toEqual({
      real: 'accepted',
      forged: 'money.refusal.accountNotUsable',
    });
  });

  test('moved to another drawer says which', async () => {
    expect((await forged('money.cash_moved', move('float'), { kind: 'transfer' })).forged).toBe(
      'money.refusal.notADrawer',
    );
  });

  test('for a month’s pay is exactly what the pay record says, from the account it says', async () => {
    const pay = () =>
      h.pay(
        'payMonth',
        {
          userId: h.technicianId,
          month: new Date(h.now()).toISOString().slice(0, 7),
          salary: 3_000_000,
          deduction: 0,
          account: 'cash',
          note: null,
          at: h.now(),
        },
        h.storeOwnerId,
      );
    await move('float', { amount: 5_000_000 })();
    const terms = { userId: h.technicianId, salary: 3_000_000, commissionPercent: null };
    await h.pay('setTerms', terms, h.storeOwnerId);
    expect(await forged('money.salary_paid', pay, { amount: 4_000_000 })).toEqual({
      real: 'accepted',
      forged: 'money.refusal.payoutNotFound',
    });
  });
});

test('a Titipan from before Bolusi is only ever a customer’s, never a servisan’s DP', async () => {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  const added = await h.sales(
    'addSaleCustomer',
    { name: 'Yakob', phone: '081299990000' },
    h.cashierId,
  );
  const { customerId } = added as { customerId: string };
  const old = () =>
    h.money('openDeposit', { customerId, amount: 80_000, note: 'Buku lama' }, h.ownerId);
  const document = { kind: 'repair.ticket', id: ticketId, label: 'SRV' };
  expect(await forged('money.deposit_opened', old, { document })).toEqual({
    real: 'accepted',
    forged: 'money.refusal.notDepositCustomer',
  });
});

describe('a servisan', () => {
  const open = async () =>
    ((await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string }).ticketId;
  const start = (ticketId: string) =>
    h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  const finish = (ticketId: string) =>
    h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);

  test('is opened once under one id, and so is its customer', async () => {
    await open();
    const ops = await h.ownOps();
    for (const type of ['repair.customer_registered', 'repair.ticket_opened']) {
      expect(await verdict(ops.find((op) => op.type === type)!), type).toBe(
        'repair.refusal.alreadyRecorded',
      );
    }
  });

  test('is opened only for a customer this store knows', async () => {
    const change = { customerId: UNKNOWN };
    expect(await forged('repair.ticket_opened', open, change)).toEqual({
      real: 'accepted',
      forged: 'repair.refusal.customerNotFound',
    });
  });

  test('is done only with a photo taken after this repair, not one from the repair before', async () => {
    const ticketId = await open();
    const finished = async () => (await written(() => finish(ticketId))).at(-1)!;
    await start(ticketId);
    expect(await verdict(await finished())).toBe('repair.refusal.needsAfterPhoto');
    await finish(ticketId);
    h.advance(1_000);
    await start(ticketId);
    expect(await verdict(await finished())).toBe('repair.refusal.needsAfterPhoto');
  });

  test('is worked on only once somebody has taken it', async () => {
    const ticketId = await open();
    const ops = await written(() => start(ticketId));
    expect(ops.map((op) => op.type)[0]).toBe('repair.ticket_claimed');
    expect(await verdict(ops.at(-1)!)).toBe('repair.refusal.noTechnician');
  });

  test('has a step undone only while it is the latest, and only a step it holds', async () => {
    const ticketId = await open();
    await start(ticketId);
    h.advance(1_000);
    const change = 'repair.work_started';
    const undo = () => h.run('undoChange', { ticketId, change } as never, h.technicianId);
    const late = (await written(undo)).at(-1)!;
    const { undoes } = late.payload as { undoes: string[] };
    const more = { undoes: [...undoes, UNKNOWN] };
    expect(await forged('repair.change_reverted', undo, more)).toEqual({
      real: 'accepted',
      forged: 'repair.refusal.undoChangedSince',
    });
    await h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId);
    expect(await verdict(late)).toBe('repair.refusal.undoChangedSince');
  });

  test('takes a price line once, under an id no other line has', async () => {
    const ticketId = await open();
    const line = { kind: 'part', description: 'LCD', amount: 70_000, reason: 'Pecah' } as const;
    const propose = () => h.run('proposeQuoteChange', { ticketId, ...line }, h.technicianId);
    const { lineId } = (await propose()) as { lineId: string };
    expect(await forged('repair.quote_change_proposed', propose, { lineId })).toEqual({
      real: 'accepted',
      forged: 'repair.refusal.alreadyRecorded',
    });
  });

  test('is one booking’s, never two', async () => {
    const booking = async (day: number) => {
      const details = {
        customerName: 'Yohana Wenda',
        customerPhone: '081234567890',
        device: { brand: 'Samsung', model: 'Galaxy A14' },
        repairTypes: [{ item: 'screen', label: null }],
        problem: 'LCD retak',
        // 10.00 on the store's clock.
        at: storeDayBounds(h.now()).start + (day * 24 + 10) * 3_600_000,
      };
      const made = await h.run('makeBooking', details, h.cashierId);
      return (made as { bookingId: string }).bookingId;
    };
    const [first, second] = [await booking(1), await booking(2)];
    const arrive = (bookingId: string) => () =>
      h.run('openTicket', { ...intake(h), bookingId } as never, h.cashierId);
    const { ticketId } = (await arrive(first)()) as { ticketId: string };
    const arrived = 'repair.booking_arrived';
    expect(await forged(arrived, arrive(second), { ticketId })).toEqual({
      real: 'accepted',
      forged: 'repair.refusal.alreadyRecorded',
    });
    expect((await forged(arrived, arrive(second), { ticketId: UNKNOWN })).forged).toBe(
      'repair.refusal.ticketNotFound',
    );
  });

  test('keeps its customer reachable: a number is changed, never taken away', async () => {
    const ticketId = await open();
    const { customerId } = (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
    const edit = () =>
      h.run('editCustomer', { customerId, name: 'Yohana', phone: '081200000001' }, h.ownerId);
    expect(await forged('repair.customer_edited', edit, { phone: null })).toEqual({
      real: 'accepted',
      forged: 'repair.refusal.phoneKept',
    });
  });

  test('moves to another customer saying whose it was: the history hides no move', async () => {
    const ticketId = await open();
    const { customerId } = (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
    const added = await h.sales(
      'addSaleCustomer',
      { name: 'Maria', phone: '081299990001' },
      h.cashierId,
    );
    const maria = (added as { customerId: string }).customerId;
    const move = () =>
      h.run('correctTicketDetails', { ticketId, customer: { customerId: maria } }, h.cashierId);
    const refused = { real: 'accepted', forged: 'repair.refusal.customerMismatch' };
    const type = 'repair.ticket_details_corrected';
    const asMaria = { name: 'Maria', phone: '081299990001' };
    expect(await forged(type, move, { customerWas: asMaria })).toEqual(refused);
    expect(await forged(type, move, { customerOf: maria, customerWas: asMaria })).toEqual(refused);
    expect(customerId).not.toBe(maria);
  });
});
