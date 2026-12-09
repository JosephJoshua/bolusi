// Phones nobody collected, through the real runtime: a finished phone records when it was ready to
// collect, a reopen clears that, the board's view lists the ones past the store's limit (longest
// waiting first), and only owners set the limit, for their own store.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { DEFAULT_UNCOLLECTED_DAYS, REPAIR_OP } from '../src/repair/constants.js';
import { boardFilter, uncollectedBefore, uncollectedDays } from '../src/repair/flows.js';
import { listTicketsInput } from '../src/repair/queries.js';
import { repairOperations, storeUncollectedDaysChangedPayload } from '../src/repair/operations.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';
import { judgedStore } from './support/judged-store.js';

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

async function repair(h: RepairHarness, ticketId: string, n: number): Promise<void> {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(n)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(n + 1)] }, h.technicianId);
}

async function ticket(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
}

function eventAt(row: { events: { kind: string; at: number }[] }, kind: string): number {
  return row.events.filter((e) => e.kind === kind).at(-1)!.at;
}

describe('when a phone was ready to collect', () => {
  test('marking it repaired or cancelling it records the time; a reopen clears it', async () => {
    const h = await harness(5301);
    const repaired = await openTicket(h);
    const cancelled = await openTicket(h);
    expect((await ticket(h, repaired)).readyAt).toBeNull();

    await repair(h, repaired, 1);
    const done = await ticket(h, repaired);
    expect(done.readyAt).toBe(eventAt(done, REPAIR_OP.markedRepaired));

    await h.run('cancelTicket', { ticketId: cancelled, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    const gone = await ticket(h, cancelled);
    expect(gone.readyAt).toBe(gone.cancelledAt);

    await h.run('startWork', { ticketId: repaired }, h.technicianId);
    expect((await ticket(h, repaired)).readyAt).toBeNull();
    await h.run('markRepaired', { ticketId: repaired, afterPhotos: [h.photo(9)] }, h.technicianId);
    const again = await ticket(h, repaired);
    expect(again.readyAt).toBeGreaterThan(done.readyAt);
  });
});

describe('the not-collected view', () => {
  test('lists finished phones still in the store, ready before the cut-off, longest waiting first', async () => {
    const h = await harness(5302);
    const first = await openTicket(h);
    const second = await openTicket(h);
    const returned = await openTicket(h);
    const working = await openTicket(h);
    await repair(h, second, 1);
    await repair(h, first, 3);
    await repair(h, returned, 5);
    await h.run('returnDevice', await paidHandover(h, returned), h.cashierId);
    await h.run('startWork', { ticketId: working, beforePhotos: [h.photo(9)] }, h.technicianId);

    const latest = (await ticket(h, first)).readyAt as number;
    const list = async (readyBefore: number) =>
      (
        await h.query(
          'listTickets',
          { filter: boardFilter('uncollected', h.cashierId, readyBefore), sort: 'readyAt.asc' },
          h.cashierId,
        )
      ).rows.map((r: { id: string }) => r.id);

    // The second was repaired first, so it has waited longest.
    expect(await list(latest + 1)).toEqual([second, first]);
    expect(await list(latest)).toEqual([second]);
    const count = await h.query(
      'countTickets',
      { filter: boardFilter('uncollected', h.cashierId, latest + 1) },
      h.cashierId,
    );
    expect(count.rows[0].count).toBe(2);

    // Pages by cursor, oldest first.
    const page = await h.query(
      'listTickets',
      {
        filter: boardFilter('uncollected', h.cashierId, latest + 1),
        sort: 'readyAt.asc',
        limit: 1,
      },
      h.cashierId,
    );
    const next = await h.query(
      'listTickets',
      {
        filter: boardFilter('uncollected', h.cashierId, latest + 1),
        sort: 'readyAt.asc',
        limit: 1,
        cursor: page.nextCursor,
      },
      h.cashierId,
    );
    expect([...page.rows, ...next.rows].map((r: { id: string }) => r.id)).toEqual([second, first]);
  });
  test('the longest-waiting order needs the cut-off, so its count always matches', () => {
    expect(listTicketsInput.safeParse({ sort: 'readyAt.asc' }).success).toBe(false);
    expect(
      listTicketsInput.safeParse({ sort: 'readyAt.asc', filter: { readyBefore: 1 } }).success,
    ).toBe(true);
  });
});

describe('flagging one phone', () => {
  const now = 1_800_000_000_000;
  const row = (readyAt: number | null, location: 'in_store' | 'returned' = 'in_store') => ({
    readyAt,
    location,
  });

  test('a phone past the limit shows the whole days it waited; others are not flagged', () => {
    expect(uncollectedDays(row(now - 63 * DAY - 5), 60, now)).toBe(63);
    expect(uncollectedDays(row(now - 60 * DAY - 1), 60, now)).toBe(60);
    expect(uncollectedDays(row(now - 60 * DAY), 60, now)).toBeNull();
    expect(uncollectedDays(row(null), 60, now)).toBeNull();
    expect(uncollectedDays(row(now - 90 * DAY, 'returned'), 60, now)).toBeNull();
    expect(uncollectedBefore(60, now)).toBe(now - 60 * DAY);
  });
});

describe('the store’s limit', () => {
  test('is two months until a store owner sets another; staff cannot change it', async () => {
    const h = await harness(5304);
    expect((await h.query('uncollectedDays', {}, h.cashierId)).rows[0]).toStrictEqual({
      days: DEFAULT_UNCOLLECTED_DAYS,
    });
    expect(DEFAULT_UNCOLLECTED_DAYS).toBe(60);
    for (const userId of [h.cashierId, h.technicianId, h.zeroUserId]) {
      await expectCode(h.run('setUncollectedDays', { days: 30 }, userId), 'PERMISSION_DENIED');
    }
    await h.run('setUncollectedDays', { days: 30 }, h.storeOwnerId);
    expect((await h.query('uncollectedDays', {}, h.technicianId)).rows[0]).toStrictEqual({
      days: 30,
    });
    await expectCode(h.run('setUncollectedDays', { days: 30 }, h.ownerId), 'VALIDATION_FAILED');
    await h.run('setUncollectedDays', { days: 45 }, h.ownerId);
    expect((await h.query('uncollectedDays', {}, h.cashierId)).rows[0].days).toBe(45);
  });

  test('is whole days from 1 to 365, in the command and in the signed payload', async () => {
    const h = await harness(5305);
    for (const days of [0, -5, 366, 1.5]) {
      await expectCode(h.run('setUncollectedDays', { days }, h.storeOwnerId), 'VALIDATION_FAILED');
    }
    const payload = storeUncollectedDaysChangedPayload;
    expect(repairOperations[REPAIR_OP.storeUncollectedDaysChanged]!.payload).toBe(payload);
    expect(payload.safeParse({ days: 1 }).success).toBe(true);
    expect(payload.safeParse({ days: 365 }).success).toBe(true);
    expect(payload.safeParse({ days: 0 }).success).toBe(false);
    expect(payload.safeParse({ days: 400 }).success).toBe(false);
    expect(payload.safeParse({ days: 30, extra: 1 }).success).toBe(false);
  });
});

describe('Lepas HP: an owner lets go of a phone nobody collected', () => {
  test('only past the store’s days, only owners, with a reason and a photo; then it is gone for good', async () => {
    const h = await harness(5310);
    await h.run('setUncollectedDays', { days: 3 }, h.storeOwnerId);
    const ticketId = await openTicket(h);
    const release = { ticketId, reason: 'Pelanggan tidak dapat dihubungi', photo: h.photo(30) };
    // Still worked on: nothing to let go of.
    await expectCode(h.run('releaseDevice', release, h.storeOwnerId), 'INVALID_TRANSITION');
    await repair(h, ticketId, 1);
    // Ready, but not waited the store's days yet.
    await expectCode(h.run('releaseDevice', release, h.storeOwnerId), 'INVALID_TRANSITION');
    h.advance(3 * DAY + 1);
    // Owners only: not the counter, not a Manajer.
    await expectCode(h.run('releaseDevice', release, h.cashierId), 'PERMISSION_DENIED');
    await expectCode(h.run('releaseDevice', release, h.managerId), 'PERMISSION_DENIED');
    await expectCode(
      h.run('releaseDevice', { ...release, reason: ' ' }, h.storeOwnerId),
      'VALIDATION_FAILED',
    );

    await h.run('releaseDevice', release, h.storeOwnerId);
    const gone = await ticket(h, ticketId);
    expect(gone).toMatchObject({ location: 'released', outcome: 'repaired', returnedAt: null });
    expect(gone.photos.map((p: { slot: string }) => p.slot)).toContain('released');
    expect(gone.events.at(-1)).toMatchObject({
      kind: REPAIR_OP.deviceReleased,
      detail: { reason: 'Pelanggan tidak dapat dihubungi' },
    });
    // No longer in the store's lists of phones to collect, and nothing more can happen to it.
    expect(uncollectedDays(gone, 3, h.now())).toBeNull();
    await expectCode(h.run('releaseDevice', release, h.storeOwnerId), 'INVALID_TRANSITION');
    await expectCode(
      h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
      'INVALID_TRANSITION',
    );
    await expectCode(
      h.run('startWork', { ticketId, beforePhotos: [h.photo(40)] }, h.technicianId),
      'INVALID_TRANSITION',
    );
    // Nothing was charged for it.
    const money = await h.moneyQuery(
      'documentMoney',
      { kind: 'repair_ticket', id: ticketId },
      h.ownerId,
    );
    expect(money.rows[0]).toMatchObject({ charged: 0 });
  });

  test('a cancelled phone nobody collected can be let go of too', async () => {
    const h = await harness(5311);
    await h.run('setUncollectedDays', { days: 1 }, h.storeOwnerId);
    const ticketId = await openTicket(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    h.advance(DAY + 1);
    await h.run(
      'releaseDevice',
      { ticketId, reason: 'Tidak diambil', photo: h.photo(31) },
      h.storeOwnerId,
    );
    expect(await ticket(h, ticketId)).toMatchObject({ location: 'released', outcome: 'cancelled' });
    // What it cost is settled for good: the fee no longer changes.
    await expectCode(
      h.run('changeCancelFee', { ticketId, fee: 20_000, reason: 'Ubah' }, h.storeOwnerId),
      'INVALID_TRANSITION',
    );
  });
});

for (const unpaid of [false, true]) {
  test(`a handover ${unpaid ? 'left unpaid' : 'paid'} offline after Lepas HP charges nothing`, async () => {
    const {
      first: counter,
      second: owner,
      server,
      push,
      pull,
      refused,
    } = await judgedStore(unpaid ? 5330 : 5320, open);
    await owner.run('setUncollectedDays', { days: 1 }, owner.storeOwnerId);
    await push(owner);
    await pull(counter);
    const ticketId = await openTicket(counter);
    await repair(counter, ticketId, 20);
    await push(counter);
    await pull(owner);
    counter.advance(2 * DAY);
    owner.advance(2 * DAY);
    const handover = (await paidHandover(counter, ticketId)) as Record<string, unknown>;
    if (unpaid) Object.assign(handover, { payments: [], unpaidReason: 'Bayar nanti' });
    await counter.run(
      'returnDevice',
      handover as never,
      unpaid ? counter.ownerId : counter.cashierId,
    );
    await owner.run(
      'releaseDevice',
      { ticketId, reason: 'Tidak diambil', photo: owner.photo(31) },
      owner.storeOwnerId,
    );
    await push(owner);
    await push(counter);
    expect(refused).toEqual([
      'money.charge_recorded:money.refusal.notChargeable',
      'repair.device_returned:repair.refusal.released',
    ]);
    expect(await ticket(server, ticketId)).toMatchObject({ location: 'released' });
    const money = await server.moneyQuery(
      'documentMoney',
      { kind: 'repair.ticket', id: ticketId },
      server.ownerId,
    );
    expect(money.rows[0]).toMatchObject({ charged: 0 });
    // No debt for a phone the store let go of.
    expect((await server.moneyQuery('openBalances', {}, server.storeOwnerId)).rows).toEqual([]);
  });
}
