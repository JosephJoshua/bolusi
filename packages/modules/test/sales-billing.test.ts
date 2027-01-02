// "Perlu ditagih": who is to be billed today, who comes back and when, and who may bill.
import { storeTime } from '@bolusi/schemas';
import { afterEach, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import type { BillingRow } from '../src/sales/billing.js';
import {
  billingOrder,
  billingStanding,
  promiseDayOk,
  type BilledDebt,
  type BillingEntry,
} from '../src/sales/billing-due.js';
import { billedLine, billingReason, promiseText } from '../src/sales/billing-view.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;
const MINUTE = 60_000;
/** January 2027 in the store, on its own clock. */
const jan = (day: number, hour = 12) => storeTime(2027, 1, day, hour);

const debt = (since: number, dueOn: number | null, id = 'a'): BilledDebt => ({
  documentId: id,
  documentKind: 'sales.sale',
  documentLabel: 'S-1',
  balance: 50_000,
  since,
  dueOn,
});
const sent = (madeAt: number): BillingEntry => ({
  kind: 'sent',
  promisedOn: null,
  madeBy: 'u',
  madeAt,
});
const promised = (madeAt: number, promisedOn: number | null): BillingEntry => ({
  kind: 'promised',
  promisedOn,
  madeBy: 'u',
  madeAt,
});
const due = (debts: BilledDebt[], history: BillingEntry[], now: number) =>
  billingStanding(debts, history, now)?.due;
/** The first day of January, at the store's midnight, that they are to be billed. */
const firstDay = (debts: BilledDebt[], history: BillingEntry[], from: number) =>
  Array.from({ length: 40 }, (_, n) => from + n).find((day) => due(debts, history, jan(day, 0)));

describe('when a customer is to be billed', () => {
  // A bon made on the 1st, due at the end of the 20th.
  const bon = debt(jan(1), jan(21, 0) - 1);

  test('from 3 days before the due day, by the store`s day and not by the hour', () => {
    expect(due([bon], [], jan(17, 0) - 1)).toBe(false);
    expect(due([bon], [], jan(17, 0))).toBe(true);
    expect(due([bon], [], jan(30))).toBe(true);
    expect(billingStanding([], [sent(jan(2))], jan(30))).toBeNull();
  });

  test('with no due date, from 7 days after it was made', () => {
    expect(due([debt(jan(1, 23), null)], [], jan(8, 0) - 1)).toBe(false);
    expect(due([debt(jan(1, 23), null)], [], jan(8, 0))).toBe(true);
  });

  test('billed and still owing: back after 7 days, never before the debt is near its due day', () => {
    expect(firstDay([bon], [sent(jan(18, 23))], 18)).toBe(25);
    expect(firstDay([bon], [sent(jan(2))], 2)).toBe(17);
  });

  test('a promise: back on that day, however often they are billed before it', () => {
    const promise = promised(jan(18), jan(28, 15));
    expect(firstDay([bon], [sent(jan(18)), promise], 18)).toBe(28);
    expect(firstDay([bon], [promise, sent(jan(20))], 20)).toBe(28);
    expect(billingStanding([bon], [promise], jan(28, 23))?.broken).toBe(false);
    expect(billingStanding([bon], [promise], jan(29, 0))?.broken).toBe(true);
  });

  test('billed on the promised day: back after 7 days, still said to have broken it', () => {
    const history = [promised(jan(18), jan(20)), sent(jan(20, 9))];
    expect(firstDay([bon], history, 20)).toBe(27);
    expect(billingStanding([bon], history, jan(27))?.broken).toBe(true);
  });

  test('a promise for the same day, noted after the bill: back that day, and leads the day after', () => {
    const history = [sent(jan(20, 9)), promised(jan(20, 14), jan(20, 14))];
    expect(firstDay([bon], history, 20)).toBe(20);
    expect(billingStanding([bon], history, jan(21))).toMatchObject({ due: true, broken: true });
  });

  test('a promise is for what was owed then: later debts are billed on their own days', () => {
    const later = debt(jan(19), jan(22), 'b');
    const standing = billingStanding([bon, later], [promised(jan(18), jan(30))], jan(20));
    expect(standing).toMatchObject({ due: true, broken: false, oldest: { documentId: 'b' } });
  });

  test('what is left is not near its due day: the promise was kept', () => {
    const history = [promised(jan(2), jan(10))];
    expect(billingStanding([bon], history, jan(11))).toMatchObject({ due: false, broken: false });
    expect(billingStanding([bon], history, jan(17))).toMatchObject({ due: true, broken: true });
  });

  test('a row names the debt it is listed for, not a newer one with no due date', () => {
    const favour = debt(jan(19), null, 'b');
    expect(billingStanding([favour, bon], [], jan(19))?.oldest).toBe(bon);
  });

  test('the last promise stands, and one taken off gives the 7 days back', () => {
    const history = [sent(jan(18)), promised(jan(18, 13), jan(28))];
    expect(firstDay([bon], [...history, promised(jan(19), jan(23))], 19)).toBe(23);
    expect(firstDay([bon], [...history, promised(jan(19), null)], 19)).toBe(25);
  });

  test('bills and promises about debts paid since say nothing of a new one', () => {
    const fresh = debt(jan(10), jan(13, 0) - 1);
    const standing = billingStanding([fresh], [promised(jan(5), jan(30)), sent(jan(9))], jan(11));
    expect(standing).toMatchObject({ due: true, sent: null, promise: null, broken: false });
  });

  test('several debts go by the oldest, and broken promises lead', () => {
    const now = jan(25);
    const late = billingStanding([bon, debt(jan(2), jan(5), 'b')], [], now)!;
    expect(late.oldest.documentId).toBe('b');
    const broken = billingStanding([bon], [promised(jan(22), jan(24))], now)!;
    expect([late, broken].sort(billingOrder)).toEqual([broken, late]);
  });

  test('a promise is for today to 60 days on', () => {
    const now = jan(10, 9);
    expect(promiseDayOk(jan(10, 0), now)).toBe(true);
    expect(promiseDayOk(jan(10, 0) - 1, now)).toBe(false);
    expect(promiseDayOk(now + 60 * DAY, now)).toBe(true);
    expect(promiseDayOk(now + 61 * DAY, now)).toBe(false);
  });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function shop(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const customer = async (name: string, phone: string) =>
    (
      (await h.run('registerCustomer', { name, phone }, h.cashierId)) as {
        customerId: string;
      }
    ).customerId;
  const owes = async (customerId: string, amount: number, dueOn: number) =>
    (
      (await h.sales(
        'recordOpeningBon',
        { customerId, amount, dueOn, note: null },
        h.storeOwnerId,
      )) as { bonId: string }
    ).bonId;
  const list = async (more: object = {}) =>
    (await h.salesQuery('billings', { now: h.now(), ...more }, h.managerId)).rows as BillingRow[];
  const names = async () => (await list()).map((row) => row.name);
  return { h, customer, owes, list, names };
}

describe('the list', () => {
  test('a sent bill takes them off for 7 days, and paying takes them off for good', async () => {
    const { h, customer, owes, list, names } = await shop(71);
    const maju = await customer('Konter Maju', '081234567890');
    const debora = await customer('Debora Yoku', '081298765432');
    await customer('Lunas Terus', '081211112222');
    const bonId = await owes(maju, 300_000, h.now() - 10 * DAY);
    await owes(debora, 80_000, h.now() + 2 * DAY);
    expect(await names()).toEqual(['Konter Maju', 'Debora Yoku']);
    expect((await list())[0]).toMatchObject({
      customerId: maju,
      phone: '081234567890',
      owed: 300_000,
      sentAt: null,
      debts: [{ documentId: bonId, balance: 300_000 }],
    });

    await h.sales('recordBillSent', { customerId: maju }, h.managerId);
    expect(await names()).toEqual(['Debora Yoku']);
    // Their page still says when they were billed, and by whom.
    const [page] = await list({ customerId: maju });
    expect(page?.sentAt).not.toBeNull();
    expect(page?.due).toBe(false);

    h.advance(7 * DAY);
    expect(await names()).toEqual(['Konter Maju', 'Debora Yoku']);
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.opening_bon', id: bonId, label: 'Bon' },
        payments: [{ account: 'cash', amount: 300_000 }],
      },
      h.cashierId,
    );
    expect(await names()).toEqual(['Debora Yoku']);
    expect(await list({ customerId: maju })).toEqual([]);
  });

  test('who broke a promise leads, with part of it paid still owing the rest', async () => {
    const { h, customer, owes, list, names } = await shop(72);
    const maju = await customer('Konter Maju', '081234567890');
    const debora = await customer('Debora Yoku', '081298765432');
    await owes(maju, 300_000, h.now() - 30 * DAY);
    const bonId = await owes(debora, 80_000, h.now() - DAY);
    h.advance(MINUTE);
    await h.sales(
      'recordPaymentPromise',
      { customerId: debora, promisedOn: h.now() + 2 * DAY },
      h.storeOwnerId,
    );
    expect(await names()).toEqual(['Konter Maju']);
    await h.money(
      'receivePayments',
      {
        document: { kind: 'sales.opening_bon', id: bonId, label: 'Bon' },
        payments: [{ account: 'cash', amount: 30_000 }],
      },
      h.cashierId,
    );
    h.advance(3 * DAY);
    expect(await names()).toEqual(['Debora Yoku', 'Konter Maju']);
    expect((await list())[0]).toMatchObject({ broken: true, owed: 50_000 });
  });

  test('a joined customer is billed once, for all of it, and counts as billed under either record', async () => {
    const { h, customer, owes, list } = await shop(73);
    const kept = await customer('Konter Maju', '081234567890');
    const other = await customer('Maju Cell', '081298765432');
    await owes(kept, 100_000, h.now() - 2 * DAY);
    await owes(other, 50_000, h.now() - 9 * DAY);
    h.advance(MINUTE);
    await h.sales('recordBillSent', { customerId: other }, h.managerId);
    await h.run('joinCustomers', { customerId: other, into: kept }, h.managerId);
    expect(await list()).toEqual([]);
    h.advance(7 * DAY);
    expect(await list()).toMatchObject([
      { customerId: kept, name: 'Konter Maju', owed: 150_000, debts: [{}, {}] },
    ]);
    expect((await list({ customerId: other }))[0]?.customerId).toBe(kept);
  });

  test('on a shared device with no internet for the approval PIN, they are still billed', async () => {
    const h = await openRepairHarness(75, undefined, { decisionProven: () => false });
    open.push(h);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Konter Maju', phone: '081234567890' },
      h.cashierId,
    )) as { customerId: string };
    await h.sales('recordBillSent', { customerId }, h.managerId);
    await h.sales('recordPaymentPromise', { customerId, promisedOn: h.now() + DAY }, h.managerId);
  });

  test('only owners and Manajer see it, bill and note promises; a promise is not for yesterday', async () => {
    const { h, customer, owes } = await shop(74);
    const maju = await customer('Konter Maju', '081234567890');
    await owes(maju, 300_000, h.now() - 10 * DAY);
    const denied = { code: 'PERMISSION_DENIED' };
    await expect(h.salesQuery('billings', { now: h.now() }, h.cashierId)).rejects.toMatchObject(
      denied,
    );
    await expect(
      h.sales('recordBillSent', { customerId: maju }, h.cashierId),
    ).rejects.toMatchObject(denied);
    const promise = (promisedOn: number, by: string) =>
      h.sales('recordPaymentPromise', { customerId: maju, promisedOn }, by);
    await expect(promise(h.now() + DAY, h.cashierId)).rejects.toMatchObject(denied);
    const wrong = await promise(h.now() - DAY, h.managerId).catch((error: unknown) => error);
    expect(refusalKeyOf(wrong)).toBe('sales.refusal.wrongPromiseDay');
  });
});

test('what a row says is counted in the store`s days', () => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
  const row = (debts: BilledDebt[], history: BillingEntry[], now: number): BillingRow => {
    const { sent: last, promise, ...standing } = billingStanding(debts, history, now)!;
    return {
      ...standing,
      customerId: 'c',
      name: 'Maju',
      phone: null,
      debts,
      owed: debts.reduce((sum, one) => sum + one.balance, 0),
      sentAt: last?.madeAt ?? null,
      sentByName: 'Rina',
      promisedOn: promise?.promisedOn ?? null,
      promisedByName: 'Rina',
    };
  };
  const bon = debt(jan(1), jan(21, 0) - 1);
  const says = (history: BillingEntry[], now: number) =>
    billingReason(row([bon], history, now), now).label;
  expect(says([], jan(18, 23))).toBe('Jatuh tempo 2 hari lagi');
  expect(says([], jan(19))).toBe('Jatuh tempo besok');
  expect(says([], jan(20, 23))).toBe('Jatuh tempo hari ini');
  expect(says([], jan(21, 0))).toBe('Lewat jatuh tempo 1 hari');
  // Only part of what they owe is late: the chip says how much, so the total is not read as late.
  expect(billingReason(row([bon, debt(jan(15), jan(30), 'b')], [], jan(21)), jan(21)).label).toBe(
    'Rp\u00a050.000 lewat jatuh tempo, paling lama 1 hari',
  );
  expect(says([promised(jan(18), jan(22))], jan(22, 20))).toBe('Janji bayar hari ini');
  expect(says([promised(jan(18), jan(22))], jan(23, 0))).toMatch(/^Janji .*, belum dibayar$/);
  expect(billingReason(row([debt(jan(1), null)], [], jan(9)), jan(9)).label).toBe(
    'Belum lunas 8 hari',
  );
  expect(billedLine(row([bon], [], jan(18)))).toBe('Belum ditagih');
  expect(promiseText(row([bon], [], jan(18)))).toBe('Belum ada');
});
