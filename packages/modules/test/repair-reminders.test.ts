// Reminding customers, through the real runtime: a phone waiting to be collected is due a reminder
// on the store's reminder days, a tap on WhatsApp records one, and the phone leaves the list until
// the next day comes; a phone that went home repaired is due one review ask per customer. Only
// owners set the days and the review link.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import {
  DEFAULT_PICKUP_REMINDER_DAYS,
  DEFAULT_UNCOLLECTED_DAYS,
  REPAIR_OP,
} from '../src/repair/constants.js';
import { boardFilter, boardSort, uncollectedBefore, type BoardDue } from '../src/repair/flows.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  parseReminderDraft,
  pickupReminderDue,
  reminderDraft,
  reminderStep,
  reminderSummary,
  storeDay,
} from '../src/repair/reminders.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const DAY = 86_400_000;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
}

async function openTicket(
  h: RepairHarness,
  overrides: Record<string, unknown> = {},
): Promise<{ ticketId: string; customerId: string }> {
  return (await h.run('openTicket', intake(h, overrides), h.cashierId)) as {
    ticketId: string;
    customerId: string;
  };
}

async function repair(h: RepairHarness, ticketId: string, n: number): Promise<void> {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(n)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(n + 1)] }, h.technicianId);
}

const remind = (h: RepairHarness, ticketId: string) =>
  h.run('recordReminder', { ticketId, about: 'pickup' }, h.cashierId);
const askReview = (h: RepairHarness, ticketId: string) =>
  h.run('recordReminder', { ticketId, about: 'review' }, h.cashierId);

function due(h: RepairHarness): BoardDue {
  return { now: h.now(), pickupDays: [3, 14, 30], reviewDays: 3, lateBefore: 0 };
}

async function view(h: RepairHarness, name: 'remind' | 'review'): Promise<string[]> {
  const page = await h.query(
    'listTickets',
    {
      filter: boardFilter(name, h.cashierId, h.now() - 60 * DAY, due(h)),
      sort: boardSort(name),
    },
    h.cashierId,
  );
  return page.rows.map((row: { id: string }) => row.id);
}

describe('pickup reminders', () => {
  test('a waiting phone is due on each reminder day, and a reminder covers it until the next', async () => {
    const h = await harness(7101);
    const { ticketId } = await openTicket(h);
    await repair(h, ticketId, 1);
    // The counter tells the customer the day it is done: that covers no reminder day.
    await remind(h, ticketId);
    expect(await view(h, 'remind')).toEqual([]);

    h.advance(3 * DAY);
    expect(await view(h, 'remind')).toEqual([ticketId]);
    await remind(h, ticketId);
    expect(await view(h, 'remind')).toEqual([]);

    h.advance(11 * DAY);
    expect(await view(h, 'remind')).toEqual([ticketId]);
    await remind(h, ticketId);

    const row = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(row.reminders).toBe(3);
    expect(row.remindedAt).toBe(h.now());
    const summary = reminderSummary(row.events, row.readyAt);
    expect(summary).toMatchObject({ count: 3, lastAt: h.now() });

    // Past the not-collected flag it leaves this list for "Belum diambil".
    h.advance(60 * DAY);
    expect(await view(h, 'remind')).toEqual([]);
  });

  test('the last reminder still comes when its day is also the not-collected day', async () => {
    const h = await harness(7111);
    const { ticketId } = await openTicket(h);
    await repair(h, ticketId, 1);
    h.advance(29 * DAY);
    await remind(h, ticketId);
    const listed = async () => {
      const page = await h.query(
        'listTickets',
        {
          filter: boardFilter(
            'remind',
            h.cashierId,
            uncollectedBefore(DEFAULT_UNCOLLECTED_DAYS, h.now()),
            { ...due(h), pickupDays: DEFAULT_PICKUP_REMINDER_DAYS },
          ),
          sort: boardSort('remind'),
        },
        h.cashierId,
      );
      return page.rows.map((row: { id: string }) => row.id);
    };
    expect(await listed()).toEqual([]);
    h.advance(DAY + 60_000);
    expect(await listed()).toEqual([ticketId]);
    h.advance(3 * DAY);
    expect(await listed()).toEqual([]);
  });

  test('only phones ready to collect, with a number to message, are listed', async () => {
    const h = await harness(7102);
    const working = await openTicket(h);
    const noPhone = await openTicket(h, { customer: { name: 'Maria Kogoya', phone: null } });
    const returned = await openTicket(h);
    const cancelled = await openTicket(h);
    const ready = await openTicket(h);
    await repair(h, noPhone.ticketId, 1);
    await repair(h, returned.ticketId, 3);
    await repair(h, ready.ticketId, 5);
    await h.run('returnDevice', await paidHandover(h, returned.ticketId), h.cashierId);
    await h.run(
      'cancelTicket',
      { ticketId: cancelled.ticketId, reason: 'Batal', fee: 0 },
      h.storeOwnerId,
    );
    h.advance(4 * DAY);
    expect((await view(h, 'remind')).sort()).toEqual([cancelled.ticketId, ready.ticketId].sort());
    expect(await view(h, 'remind')).not.toContain(working.ticketId);
  });

  test('a reminder is refused for a phone not waiting to be collected, and from a technician', async () => {
    const h = await harness(7103);
    const { ticketId } = await openTicket(h);
    await expectCode(remind(h, ticketId), 'INVALID_TRANSITION');
    await repair(h, ticketId, 1);
    await expectCode(
      h.run('recordReminder', { ticketId, about: 'pickup' }, h.technicianId),
      'PERMISSION_DENIED',
    );
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    await expectCode(remind(h, ticketId), 'INVALID_TRANSITION');
  });

  test('a reminder is refused for a phone let go of (Lepas HP)', async () => {
    const h = await harness(7105);
    await h.run('setUncollectedDays', { days: 1 }, h.storeOwnerId);
    const { ticketId } = await openTicket(h);
    await repair(h, ticketId, 1);
    h.advance(2 * DAY);
    await h.run(
      'releaseDevice',
      { ticketId, reason: 'Tidak diambil', photo: h.photo(5) },
      h.storeOwnerId,
    );
    await expectCode(remind(h, ticketId), 'INVALID_TRANSITION');
  });

  test('the history names each reminder', async () => {
    const h = await harness(7104);
    const { ticketId } = await openTicket(h);
    await repair(h, ticketId, 1);
    await remind(h, ticketId);
    const row = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
    expect(row.events.map((e: { kind: string }) => e.kind)).toContain(REPAIR_OP.pickupReminded);
  });
});

describe('the review ask', () => {
  test('due some days after pickup, once per customer, and let go after the window', async () => {
    const h = await harness(7201);
    const first = await openTicket(h);
    const late = await openTicket(h, {
      customer: { name: 'Petrus Yikwa', phone: '0813-2222-3333' },
    });
    await repair(h, first.ticketId, 1);
    await repair(h, late.ticketId, 3);
    await h.run('returnDevice', await paidHandover(h, first.ticketId), h.cashierId);
    await h.run('returnDevice', await paidHandover(h, late.ticketId, {}, [9, 10]), h.cashierId);
    expect(await view(h, 'review')).toEqual([]);

    h.advance(3 * DAY);
    expect((await view(h, 'review')).sort()).toEqual([first.ticketId, late.ticketId].sort());
    await askReview(h, first.ticketId);
    expect(await view(h, 'review')).toEqual([late.ticketId]);

    // The same customer's next phone is not asked again.
    const again = await openTicket(h, { customer: { customerId: first.customerId } });
    await repair(h, again.ticketId, 11);
    await h.run('returnDevice', await paidHandover(h, again.ticketId, {}, [13, 14]), h.cashierId);
    h.advance(4 * DAY);
    expect(await view(h, 'review')).toEqual([late.ticketId]);
    await expectCode(askReview(h, again.ticketId), 'INVALID_TRANSITION');

    // Two weeks past due, the ask is let go.
    h.advance(14 * DAY);
    expect(await view(h, 'review')).toEqual([]);
  });

  test('a phone that came back under its warranty is not asked about', async () => {
    const h = await harness(7209);
    const { ticketId, customerId } = await openTicket(h);
    await repair(h, ticketId, 1);
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    h.advance(3 * DAY);
    expect(await view(h, 'review')).toEqual([ticketId]);
    await h.run(
      'openTicket',
      intake(h, {
        customer: { customerId: customerId },
        claimOf: ticketId,
        quoteLines: [{ kind: 'labour', description: 'Klaim garansi', amount: 0 }],
      }),
      h.ownerId,
    );
    expect(await view(h, 'review')).toEqual([]);
  });

  test('a review is asked only for a phone that went home repaired', async () => {
    const h = await harness(7202);
    const { ticketId } = await openTicket(h);
    await repair(h, ticketId, 1);
    await expectCode(askReview(h, ticketId), 'INVALID_TRANSITION');
    const cancelled = await openTicket(h);
    await h.run(
      'cancelTicket',
      { ticketId: cancelled.ticketId, reason: 'Batal', fee: 0 },
      h.storeOwnerId,
    );
    await h.run('returnDevice', await paidHandover(h, cancelled.ticketId), h.cashierId);
    await expectCode(askReview(h, cancelled.ticketId), 'INVALID_TRANSITION');
  });
});

describe('the store settings', () => {
  test('3, 14 and 30 days with no review ask until an owner sets them', async () => {
    const h = await harness(7301);
    expect((await h.query('reminderSettings', {}, h.cashierId)).rows[0]).toEqual(
      DEFAULT_REMINDER_SETTINGS,
    );
    const settings = { pickupDays: [2, 7], reviewDays: 5, reviewLink: 'https://g.page/r/abc' };
    await expectCode(h.run('setReminderSettings', settings, h.cashierId), 'PERMISSION_DENIED');
    await h.run('setReminderSettings', settings, h.storeOwnerId);
    expect((await h.query('reminderSettings', {}, h.cashierId)).rows[0]).toEqual(settings);
    await expectCode(h.run('setReminderSettings', settings, h.storeOwnerId), 'VALIDATION_FAILED');
  });

  test('days must rise and the link must be https', async () => {
    const h = await harness(7302);
    for (const bad of [
      { pickupDays: [7, 3], reviewDays: 3, reviewLink: null },
      { pickupDays: [3], reviewDays: 3, reviewLink: 'http://example.com' },
      { pickupDays: [3], reviewDays: 3, reviewLink: 'javascript:alert(1)' },
      { pickupDays: [1, 2, 3, 4], reviewDays: 3, reviewLink: null },
    ]) {
      await expectCode(h.run('setReminderSettings', bad, h.storeOwnerId), 'VALIDATION_FAILED');
    }
  });
});

describe('the reminder rules on their own', () => {
  const clock = (now: number) => ({ today: storeDay(now, 0), offsetMs: 0 });
  test('due from the start of the store day, not the hour it was ready', () => {
    const ready = Date.UTC(2026, 10, 1, 21, 0);
    const morning = Date.UTC(2026, 10, 4, 8, 0);
    expect(pickupReminderDue(ready, null, [3], clock(morning))).toBe(true);
    expect(pickupReminderDue(ready, null, [3], clock(morning - DAY))).toBe(false);
    // A reminder the same day it fell due covers it; the day before does not.
    expect(pickupReminderDue(ready, morning, [3], clock(morning + 3600_000))).toBe(false);
    expect(pickupReminderDue(ready, morning - DAY, [3], clock(morning))).toBe(true);
  });

  test('a due phone says how long it waited and which reminder is due', () => {
    const morning = Date.UTC(2026, 10, 4, 8, 0);
    const ready = morning - 15 * DAY;
    expect(reminderStep(ready, [3, 14, 30], clock(morning))).toEqual({ waited: 15, nth: 2 });
    expect(reminderStep(morning - 3 * DAY, [3, 14, 30], clock(morning))).toEqual({
      waited: 3,
      nth: 1,
    });
  });

  test('the form drops empty boxes and refuses days that do not rise', () => {
    const draft = reminderDraft(DEFAULT_REMINDER_SETTINGS);
    expect(draft.pickupDays).toEqual(['3', '14', '30']);
    expect(parseReminderDraft({ ...draft, pickupDays: ['3', '', '30'] })).toEqual({
      settings: { pickupDays: [3, 30], reviewDays: 3, reviewLink: null },
    });
    expect(parseReminderDraft({ ...draft, pickupDays: ['14', '3', ''] })).toEqual({
      problem: { field: 'pickupDays', index: 1, issue: 'order' },
    });
    // Copied without its start, as Google shows it.
    for (const [typed, reviewLink] of [
      ['g.page/toko', 'https://g.page/toko'],
      [' www.google.com ', 'https://www.google.com'],
    ] as const) {
      expect(parseReminderDraft({ ...draft, reviewLink: typed })).toMatchObject({
        settings: { reviewLink },
      });
    }
    expect(parseReminderDraft({ ...draft, reviewLink: 'toko kami' })).toEqual({
      problem: { field: 'reviewLink', issue: 'link' },
    });
  });
});
