// Late work, through the real runtime: a servisan received more than the store's days ago and not
// finished is late (waiting for a part is not), the board's "Terlambat" view lists those longest
// late first, a row says how long, and only owners set the limit, for their own store.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { DEFAULT_LATE_DAYS, REPAIR_OP, parseLateDays } from '../src/repair/constants.js';
import {
  boardFilter,
  boardSort,
  boardViews,
  lateBefore,
  lateDays,
  overdue,
  repairAbilities,
  type BoardDue,
} from '../src/repair/flows.js';
import { repairOperations, storeLateDaysChangedPayload } from '../src/repair/operations.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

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

async function openTicket(h: RepairHarness): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  return ticketId;
}

describe('the late view', () => {
  test('lists unfinished work received before the cut-off, longest late first; not parts waits', async () => {
    const h = await harness(5401);
    const oldest = await openTicket(h);
    const working = await openTicket(h);
    const parts = await openTicket(h);
    const done = await openTicket(h);
    h.advance(5 * DAY);
    const fresh = await openTicket(h);
    await h.run('startWork', { ticketId: working, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('startWork', { ticketId: parts, beforePhotos: [h.photo(2)] }, h.technicianId);
    await h.run('markWaitingForParts', { ticketId: parts, note: 'LCD' }, h.technicianId);
    await h.run('startWork', { ticketId: done, beforePhotos: [h.photo(3)] }, h.technicianId);
    await h.run('markRepaired', { ticketId: done, afterPhotos: [h.photo(4)] }, h.technicianId);

    const due: BoardDue = {
      now: h.now(),
      pickupDays: [],
      reviewDays: 3,
      lateBefore: lateBefore(DEFAULT_LATE_DAYS, h.now()),
    };
    const page = await h.query(
      'listTickets',
      { filter: boardFilter('late', h.cashierId, 0, due), sort: boardSort('late') },
      h.cashierId,
    );
    expect(page.rows.map((r: { id: string }) => r.id)).toEqual([oldest, working]);
    expect(page.rows.map((r: { id: string }) => r.id)).not.toContain(fresh);
    const count = await h.query(
      'countTickets',
      { filter: boardFilter('late', h.cashierId, 0, due) },
      h.cashierId,
    );
    expect(count.rows[0].count).toBe(2);
    // Without the store's limits read, the view lists nothing rather than everything.
    expect(boardFilter('late', h.cashierId, 0)).toEqual({ ids: ['none'] });
  });

  test('every role sees it', () => {
    const can = repairAbilities((id) => id === 'repair.read' || id === 'repair.work');
    expect(boardViews(can)).toContain('late');
  });
});

describe('one late row', () => {
  const now = 1_800_000_000_000;
  const row = (
    createdAt: number,
    outcome: 'received' | 'in_repair' | 'waiting_for_parts' | 'repaired' = 'in_repair',
    location: 'in_store' | 'returned' = 'in_store',
  ) => ({ createdAt, outcome, location, readyAt: outcome === 'repaired' ? now - 70 * DAY : null });

  test('shows the whole days since it came in once past the limit; others are not late', () => {
    expect(lateDays(row(now - 5 * DAY - 5), 3, now)).toBe(5);
    expect(lateDays(row(now - 3 * DAY - 1, 'received'), 3, now)).toBe(3);
    expect(lateDays(row(now - 3 * DAY), 3, now)).toBeNull();
    expect(lateDays(row(now - 9 * DAY, 'waiting_for_parts'), 3, now)).toBeNull();
    expect(lateDays(row(now - 9 * DAY, 'repaired'), 3, now)).toBeNull();
    expect(lateDays(row(now - 9 * DAY, 'in_repair', 'returned'), 3, now)).toBeNull();
  });

  test('a row warns of late work to everyone, and of a phone not collected only where told', () => {
    const limits = { late: 3, uncollected: 60, now };
    expect(overdue(row(now - 4 * DAY), limits)).toEqual({ kind: 'late', days: 4 });
    expect(overdue(row(now - 80 * DAY, 'repaired'), limits)).toEqual({
      kind: 'uncollected',
      days: 70,
    });
    expect(overdue(row(now - 80 * DAY, 'repaired'), { ...limits, uncollected: null })).toBeNull();
    expect(overdue(row(now - DAY), limits)).toBeNull();
  });
});

describe('the store’s late limit', () => {
  test('is three days until a store owner sets another; staff cannot change it', async () => {
    const h = await harness(5402);
    expect((await h.query('lateDays', {}, h.cashierId)).rows[0]).toStrictEqual({
      days: DEFAULT_LATE_DAYS,
    });
    expect(DEFAULT_LATE_DAYS).toBe(3);
    for (const userId of [h.cashierId, h.technicianId, h.zeroUserId]) {
      await expectCode(h.run('setLateDays', { days: 5 }, userId), 'PERMISSION_DENIED');
    }
    await h.run('setLateDays', { days: 5 }, h.storeOwnerId);
    expect((await h.query('lateDays', {}, h.technicianId)).rows[0]).toStrictEqual({ days: 5 });
    await expectCode(h.run('setLateDays', { days: 5 }, h.ownerId), 'VALIDATION_FAILED');
    await h.run('setLateDays', { days: 7 }, h.ownerId);
    expect((await h.query('lateDays', {}, h.cashierId)).rows[0].days).toBe(7);
  });

  test('is whole days from 1 to 60, in the command, the signed payload and the typed field', async () => {
    const h = await harness(5403);
    for (const days of [0, -1, 61, 2.5]) {
      await expectCode(h.run('setLateDays', { days }, h.storeOwnerId), 'VALIDATION_FAILED');
    }
    const payload = storeLateDaysChangedPayload;
    expect(repairOperations[REPAIR_OP.storeLateDaysChanged]!.payload).toBe(payload);
    expect(payload.safeParse({ days: 1 }).success).toBe(true);
    expect(payload.safeParse({ days: 60 }).success).toBe(true);
    expect(payload.safeParse({ days: 61 }).success).toBe(false);
    expect(payload.safeParse({ days: 3, extra: 1 }).success).toBe(false);
    expect(parseLateDays('')).toBeNull();
    expect(parseLateDays('0')).toBeNull();
    expect(parseLateDays('14')).toBe(14);
  });
});
