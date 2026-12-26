// Monthly store costs ("Biaya rutin", owner decision 2026-12-16): from its due day a month waits
// until a store cost is recorded for it or an owner skips it; a cancelled cost brings it back.
import { randomBytes } from 'node:crypto';

import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { createUuidV7Generator, DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeMonth } from '@bolusi/schemas';

import { registerMoneyCatalog } from '../src/money/i18n.js';
import enCatalog from '../src/money/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/money/i18n/id.json' with { type: 'json' };
import { MONEY_APPROVAL_KIND } from '../src/money/index.js';
import {
  addMonths,
  recurringMonthAllows,
  recurringMonthStage,
  recurringNextMonth,
  type RecurringMonthStage,
} from '../src/money/recurring-machine.js';
import { isLate, recurringPrefill } from '../src/money/recurring-forms.js';
import { dueMonths, type RecurringCost, type RecurringDue } from '../src/money/recurring.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 24 * 60 * 60 * 1000;
const newId = createUuidV7Generator({ now: () => Date.now(), randomBytes: (n) => randomBytes(n) });

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idCatalog, en: enCatalog });
});

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function denied(p: Promise<unknown>): Promise<void> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe('PERMISSION_DENIED');
}

async function refusedAs(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but the rule passed`),
    (e: unknown) => e,
  );
  expect(refusalKeyOf(err)).toBe(`money.refusal.${reason}`);
}

/** 2026-12-10 noon, store time (WIT, UTC+9). */
const DEC_10 = Date.UTC(2026, 11, 10, 3);

function cost(over: Partial<RecurringCost> = {}): RecurringCost {
  return {
    id: 'c',
    name: 'Sewa',
    category: null,
    amount: 1_000_000,
    dueDay: 5,
    everyMonths: 1,
    dueMonth: null,
    active: true,
    createdAt: Date.UTC(2026, 6, 1),
    ...over,
  };
}

describe('which months wait', () => {
  test('from the due day, the last two months and this one, unless settled or listed later', () => {
    const months = (c: RecurringCost, settled: string[] = []) =>
      dueMonths(c, new Map(settled.map((m) => [m, 'recorded' as const])), DEC_10).map(
        (d) => d.month,
      );
    expect(months(cost())).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(months(cost({ dueDay: 11 }))).toEqual(['2026-10', '2026-11']);
    expect(months(cost(), ['2026-11'])).toEqual(['2026-10', '2026-12']);
    // Listed on 2026-11-20: November's due day had passed, so only December waits.
    expect(months(cost({ createdAt: Date.UTC(2026, 10, 20) }))).toEqual(['2026-12']);
    expect(months(cost({ active: false }))).toEqual([]);
    expect(dueMonths(cost(), new Map(), DEC_10)[2]?.dueOn).toBe('2026-12-05');
  });
});

describe('paid every few months', () => {
  const rent = cost({ everyMonths: 12, dueMonth: '2026-11' });
  const months = (c: RecurringCost, at = DEC_10) => dueMonths(c, new Map(), at).map((d) => d.month);

  test('only the months it falls due in wait, each time round, whichever year named it', () => {
    expect(months(rent)).toEqual(['2026-11']);
    expect(months({ ...rent, dueMonth: '2027-11' })).toEqual(['2026-11']);
    expect(months({ ...rent, dueMonth: '2027-01' })).toEqual([]);
    expect(months({ ...rent, everyMonths: 3, dueMonth: '2027-01' })).toEqual(['2026-10']);
    expect(months(rent, Date.UTC(2027, 10, 5, 3))).toEqual(['2027-11']);
  });

  test('the next one is a month it falls due in whose day has not come', () => {
    const next = (c: Partial<RecurringCost>) => recurringNextMonth(cost(c), DEC_10);
    expect(next({})).toBe('2027-01');
    expect(next({ dueDay: 11 })).toBe('2026-12');
    expect(next({ everyMonths: 12, dueMonth: '2026-11' })).toBe('2027-11');
    expect(next({ everyMonths: 6, dueMonth: '2027-06' })).toBe('2027-06');
    expect(next({ everyMonths: 6, dueMonth: '2026-06' })).toBe('2027-06');
    expect(next({ everyMonths: 3, dueMonth: '2026-12', dueDay: 11 })).toBe('2026-12');
  });

  test('its cost form starts as paying for every month until the next time', () => {
    const [due] = dueMonths(rent, new Map(), DEC_10);
    expect(recurringPrefill(due!)).toMatchObject({
      reason: 'Sewa November 2026 sampai Oktober 2027',
      months: { from: '2026-11', count: 12 },
    });
    expect(recurringPrefill(dueMonths(cost(), new Map(), DEC_10)[0]!).months).toBeNull();
  });
});

describe('late', () => {
  test('from the day after its due day, in the same month too', () => {
    expect(isLate({ dueOn: '2026-12-09' }, DEC_10)).toBe(true);
    expect(isLate({ dueOn: '2026-12-10' }, DEC_10)).toBe(false);
  });
});

describe('switched off, and on again', () => {
  test('the months it was off are not asked for; off by mistake the same day changes nothing', async () => {
    h = await openRepairHarness(43);
    const harness = h;
    const cost = { name: 'Sewa', category: null, amount: 50_000, dueDay: 1 };
    const save = (id: string | undefined, active: boolean) =>
      harness.money(
        'saveRecurringCost',
        { ...(id === undefined ? {} : { id }), ...cost, active },
        harness.storeOwnerId,
      ) as Promise<{ id: string }>;
    const waiting = async () =>
      (
        (await harness.moneyQuery('recurringDue', { at: harness.now() }, harness.cashierId))
          .rows as readonly RecurringDue[]
      ).length;
    const { id } = await save(undefined, true);
    harness.advance(62 * DAY);
    const before = await waiting();
    expect(before).toBeGreaterThan(0);
    await save(id, false);
    expect(await waiting()).toBe(0);
    await save(id, true);
    expect(await waiting()).toBe(before);
    // Off for two months.
    await save(id, false);
    harness.advance(62 * DAY);
    await save(id, true);
    expect(await waiting()).toBe(0);
    harness.advance(32 * DAY);
    expect(await waiting()).toBe(1);
  });
});

describe('a month’s stages', () => {
  test('a month is due from its due day until recorded or skipped; only a due month is skipped', () => {
    const stage = (
      over: Partial<RecurringCost> = {},
      month = '2026-12',
      settled: 'recorded' | 'skipped' | null = null,
    ) => recurringMonthStage({ cost: cost(over), month, settled, at: DEC_10 });
    expect(stage()).toBe('due');
    expect(stage({ dueDay: 11 })).toBe('upcoming');
    expect(stage({}, '2026-12', 'recorded')).toBe('recorded');
    expect(stage({}, '2026-12', 'skipped')).toBe('skipped');
    expect(stage({ active: false })).toBe('stopped');
    expect(stage({}, '2026-09')).toBe('outside');
    expect(stage({ createdAt: Date.UTC(2026, 11, 8) })).toBe('outside');
    const stages: readonly RecurringMonthStage[] = [
      'upcoming',
      'due',
      'recorded',
      'skipped',
      'stopped',
      'outside',
    ];
    expect(stages.filter((s) => recurringMonthAllows(s, 'skip'))).toEqual(['due']);
    // Money already paid stands whatever the month's stage.
    expect(stages.every((s) => recurringMonthAllows(s, 'record'))).toBe(true);
  });
});

describe('recorded, skipped, cancelled', () => {
  test('a store cost pays its month; a skip is an owner’s; a cancelled cost brings it back', async () => {
    h = await openRepairHarness(41);
    const harness = h;
    const { id } = (await harness.money(
      'saveRecurringCost',
      { name: 'Listrik', category: 'utilities', amount: 50_000, dueDay: 1 },
      harness.storeOwnerId,
    )) as { id: string };
    // Staff may not list one.
    await denied(
      harness.money(
        'saveRecurringCost',
        { name: 'Air', category: null, amount: 10_000, dueDay: 1 },
        harness.cashierId,
      ),
    );
    expect((await harness.moneyQuery('recurringCosts', {}, harness.ownerId)).rows).toHaveLength(1);

    // A month on, its first due day has come.
    harness.advance(32 * DAY);
    const due = async (): Promise<readonly RecurringDue[]> =>
      (await harness.moneyQuery('recurringDue', { at: harness.now() }, harness.cashierId))
        .rows as readonly RecurringDue[];
    const waiting = await due();
    expect(waiting.length).toBeGreaterThan(0);
    const month = waiting[waiting.length - 1]!.month;
    expect(month).toBe(storeMonth(harness.now()));

    // A float so the cost can come out of the drawer, then the cost recorded for that month.
    await harness.money(
      'moveCash',
      { kind: 'float', amount: 200_000, reason: 'Modal', account: null },
      harness.cashierId,
    );
    const { entryId } = (await harness.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 52_000,
        reason: `Listrik ${month}`,
        account: null,
        category: 'utilities',
        receipt: harness.photo(1),
        recurring: { id, month },
      },
      harness.cashierId,
    )) as { entryId: string };
    expect((await due()).map((d) => d.month)).not.toContain(month);

    // Cancelled: the month waits again.
    await harness.money('voidCashMove', { entryId, reason: 'Salah jumlah' }, harness.storeOwnerId);
    expect((await due()).map((d) => d.month)).toContain(month);

    // A cashier cannot skip it; an owner can.
    await denied(harness.money('skipRecurringMonth', { id, month }, harness.cashierId));
    expect((await due()).map((d) => d.month)).toContain(month);
    await harness.money('skipRecurringMonth', { id, month }, harness.storeOwnerId);
    expect((await due()).map((d) => d.month)).not.toContain(month);

    // As the server judges a month done: a skip only by whoever keeps the accounts; a cost only
    // a standing store cost of this store.
    const settledOps = (await harness.ownOps()).filter(
      (op) => op.type === 'money.recurring_cost_settled',
    );
    const paid = settledOps.find((op) => (op.payload as { entryId: unknown }).entryId !== null)!;
    const skip = settledOps.find((op) => (op.payload as { entryId: unknown }).entryId === null)!;
    const keepsAccounts = (yes: boolean) => ({ holdsPermission: () => Promise.resolve(yes) });
    // A month already skipped is not skipped again, and a month not yet due is not skipped.
    await refusedAs(harness.checkRule(skip, undefined, keepsAccounts(true)), 'recurringSettled');
    await refusedAs(
      harness.checkRule(
        { ...skip, payload: { month: addMonths(month, 1), entryId: null } },
        undefined,
        keepsAccounts(true),
      ),
      'recurringNotDue',
    );
    await refusedAs(
      harness.checkRule(skip, undefined, keepsAccounts(false)),
      'recurringSkipOwners',
    );
    // The cost it named was cancelled above, so it cannot pay a month again.
    await refusedAs(harness.checkRule(paid), 'recurringEntryMismatch');
    await refusedAs(
      harness.checkRule({ ...paid, payload: { month, entryId: harness.storeId } }),
      'recurringEntryMismatch',
    );
    await refusedAs(harness.checkRule({ ...skip, entityId: harness.storeId }), 'recurringNotFound');

    // Stopped: nothing waits any more.
    await harness.money(
      'saveRecurringCost',
      { id, name: 'Listrik', category: 'utilities', amount: 50_000, dueDay: 1, active: false },
      harness.storeOwnerId,
    );
    expect(await due()).toEqual([]);
  });
});

describe('which cost pays a month', () => {
  test('the one recorded for it, once, and no month after the next to pay', async () => {
    h = await openRepairHarness(43);
    const harness = h;
    const list = async (name: string) =>
      (
        (await harness.money(
          'saveRecurringCost',
          { name, category: null, amount: 1_000_000, dueDay: 1 },
          harness.storeOwnerId,
        )) as { id: string }
      ).id;
    const rent = await list('Sewa ruko');
    const internet = await list('Internet');
    harness.advance(32 * DAY);
    const month = storeMonth(harness.now());
    await harness.money(
      'moveCash',
      { kind: 'float', amount: 200_000, reason: 'Modal', account: null },
      harness.cashierId,
    );
    const pay = async (recurring: { id: string; month: string } | null) =>
      (
        (await harness.money(
          'moveCash',
          {
            kind: 'expense',
            amount: 1,
            reason: 'Internet',
            account: null,
            receipt: harness.photo(3),
            recurring,
          },
          harness.cashierId,
        )) as { entryId: string }
      ).entryId;
    const first = await pay({ id: internet, month });
    // A second counter paying the same bill is accepted too, and each names the other.
    const second = await pay({ id: internet, month });
    const twice = async () =>
      (await harness.moneyQuery('recurringTwice', { entryIds: [second] }, harness.storeOwnerId))
        .rows;
    expect(await twice()).toEqual([
      { entryId: second, name: 'Internet', month, others: [first], skipped: null },
    ]);
    const unrelated = await pay(null);
    const settled = (await harness.ownOps()).filter(
      (op) => op.type === 'money.recurring_cost_settled',
    );
    expect(settled).toHaveLength(2);
    for (const op of settled) await harness.checkRule(op);

    const again = { ...settled[0]!, id: newId() };
    // The Rp 1 already paid Internet: it settles neither another cost nor another month.
    await refusedAs(harness.checkRule({ ...again, entityId: rent }), 'recurringEntryMismatch');
    await refusedAs(
      harness.checkRule({
        ...again,
        payload: { month: addMonths(month, 1), entryId: first },
      }),
      'recurringEntryMismatch',
    );
    // A cost recorded for something else, before.
    await refusedAs(
      harness.checkRule({ ...again, payload: { month, entryId: unrelated } }),
      'recurringEntryMismatch',
    );
    // The next month may be paid early, not the ones after it.
    const own = (ahead: number) =>
      harness.checkRule({
        ...settled[0]!,
        payload: { month: addMonths(month, ahead), entryId: first },
      });
    await own(1);
    await refusedAs(own(2), 'recurringNotDue');
  });
});

describe('rent above the drawer limit', () => {
  test('asked and approved, the cost recorded afterwards still pays its month', async () => {
    h = await openRepairHarness(42);
    const harness = h;
    const { id } = (await harness.money(
      'saveRecurringCost',
      { name: 'Sewa ruko', category: null, amount: 3_000_000, dueDay: 1 },
      harness.storeOwnerId,
    )) as { id: string };
    harness.advance(32 * DAY);
    const month = storeMonth(harness.now());
    await harness.money(
      'moveCash',
      { kind: 'float', amount: 5_000_000, reason: 'Modal', account: null },
      harness.cashierId,
    );
    const entryId = newId();
    const recurring = { id, month };
    const { requestId } = (await harness.approvals(
      'requestApproval',
      {
        kind: MONEY_APPROVAL_KIND.cashOut,
        input: { entryId, kind: 'expense', amount: 3_000_000, reason: 'Sewa ruko', recurring },
        reason: 'Sewa ruko',
      },
      harness.cashierId,
    )) as { requestId: string };
    await harness.approvals('approveRequest', { requestId }, harness.storeOwnerId);
    // What the counter records once the cash is out, as useRecordCashOut does.
    await harness.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 3_000_000,
        reason: 'Sewa ruko',
        account: null,
        receipt: harness.photo(2),
        entryId,
        recurring,
      },
      harness.cashierId,
    );
    const due = (await harness.moneyQuery('recurringDue', { at: harness.now() }, harness.cashierId))
      .rows as readonly RecurringDue[];
    expect(due.map((d) => d.month)).not.toContain(month);
  });
});
