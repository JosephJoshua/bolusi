// Checking the phones in the store, through the real runtime: the Di toko view lists every phone
// still in the store in shelf order, a check records which were found, a phone the latest check of
// it did not find is flagged (its own view and Perlu dicek) until a later check finds it or it goes
// home, and only whoever hands phones back may check.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { readAttention } from '../src/repair/attention.js';
import { REPAIR_OP } from '../src/repair/constants.js';
import { boardFilter, boardSort, boardViews, repairAbilities } from '../src/repair/flows.js';
import type { RepairRuntime } from '../src/repair/runtime.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function openTicket(h: RepairHarness): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  return ticketId;
}

interface Row {
  readonly id: string;
  readonly ticketNumber: string;
  readonly missingSince: number | null;
}

async function view(h: RepairHarness, name: 'inStore' | 'missing'): Promise<Row[]> {
  return (
    await h.query(
      'listTickets',
      { filter: boardFilter(name, h.cashierId, 0), sort: boardSort(name) },
      h.cashierId,
    )
  ).rows as unknown as Row[];
}

async function missingSince(h: RepairHarness, ticketId: string): Promise<number | null> {
  return ((await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as unknown as Row)
    .missingSince;
}

async function check(
  h: RepairHarness,
  found: readonly string[],
  missing: readonly string[],
  userId = h.cashierId,
  shelf = true,
): Promise<void> {
  await h.run('checkPhones', { found: [...found], missing: [...missing], shelf }, userId);
}

function attentionRuntime(h: RepairHarness, userId: string): RepairRuntime {
  return {
    userId,
    hasPermission: (id: string) => h.hasPermission(userId, id),
    limitOf: () => 0,
    colleagueHasPermission: (who: string, id: string) => h.hasPermission(who, id),
    query: (name: string, input: unknown) => h.query(name as never, input, userId),
    approvals: { hasPermission: () => false },
    money: { hasPermission: () => false },
  } as unknown as RepairRuntime;
}

describe('the phones in the store', () => {
  test('Di toko lists every phone still in the store, finished ones too, in number order', async () => {
    const h = await harness(6101);
    const a = await openTicket(h);
    const b = await openTicket(h);
    const c = await openTicket(h);
    await h.run('startWork', { ticketId: b, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId: b, afterPhotos: [h.photo(2)] }, h.technicianId);
    await h.run('cancelTicket', { ticketId: c, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    await h.run('returnDevice', await paidHandover(h, c), h.cashierId);

    const rows = await view(h, 'inStore');
    expect(rows.map((row) => row.id)).toEqual([a, b]);
    const numbers = rows.map((row) => row.ticketNumber);
    expect(numbers).toEqual([...numbers].sort());
  });

  test('pages through a long shelf by number without skipping or repeating', async () => {
    const h = await harness(6102);
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1) ids.push(await openTicket(h));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { rows: readonly Record<string, unknown>[]; nextCursor: string | null } =
        await h.query(
          'listTickets',
          {
            filter: boardFilter('inStore', h.cashierId, 0),
            sort: 'number.asc',
            limit: 2,
            ...(cursor === null ? {} : { cursor }),
          },
          h.cashierId,
        );
      seen.push(...page.rows.map((row) => String(row['id'])));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(ids);
  });
});

describe('a check of the phones', () => {
  test('notes each phone without a slip, also on a shelf that has no servisan', async () => {
    const h = await harness(6200);
    const noted = () =>
      h.db.selectFrom('repairUnlistedPhones').selectAll().orderBy('foundAt').execute();
    const photo = h.photo(7);
    await h.run(
      'checkPhones',
      {
        found: [],
        missing: [],
        shelf: true,
        unlisted: [
          { what: 'Redmi hitam', photo: null },
          { what: null, photo },
        ],
      },
      h.cashierId,
    );
    expect(await noted()).toMatchObject([
      { what: 'Redmi hitam', mediaId: null, foundBy: h.cashierId },
      { what: null, mediaId: photo.mediaId, foundBy: h.cashierId },
    ]);
    // Nothing on the shelf was checked, so nothing says it was.
    expect((await h.query('lastPhoneCheck', {}, h.cashierId)).rows).toEqual([]);

    // One that says nothing about the phone is no note, and an empty check is none either.
    const says = { found: [], missing: [], shelf: true };
    await expect(
      h.run('checkPhones', { ...says, unlisted: [{ what: null, photo: null }] }, h.cashierId),
    ).rejects.toThrow();
    await expect(h.run('checkPhones', says, h.cashierId)).rejects.toThrow();
    expect(await noted()).toHaveLength(2);
  });

  test('flags the phones it did not find until a later check finds them', async () => {
    const h = await harness(6201);
    const a = await openTicket(h);
    const b = await openTicket(h);
    const c = await openTicket(h);

    await check(h, [a, c], [b]);
    expect(await missingSince(h, a)).toBeNull();
    expect(await missingSince(h, b)).toBeTypeOf('number');
    expect((await view(h, 'missing')).map((row) => row.id)).toEqual([b]);
    const last = (await h.query('lastPhoneCheck', {}, h.cashierId)).rows[0]!;
    expect(last).toMatchObject({ checkedBy: h.cashierId, found: 2, missing: 1 });

    // Other work on the phone does not answer whether it is on the shelf.
    await h.run('startWork', { ticketId: b, beforePhotos: [h.photo(3)] }, h.technicianId);
    expect(await missingSince(h, b)).toBeTypeOf('number');

    // Found later on its own: the flag goes, and the lone find is not "the last check".
    h.advance(60_000);
    await check(h, [b], [], h.cashierId, false);
    expect(await missingSince(h, b)).toBeNull();
    expect(await view(h, 'missing')).toEqual([]);
    expect((await h.query('lastPhoneCheck', {}, h.cashierId)).rows[0]).toMatchObject({
      id: last['id'],
    });

    // The next walk that misses it flags it again.
    h.advance(60_000);
    await check(h, [a, c], [b]);
    expect((await view(h, 'missing')).map((row) => row.id)).toEqual([b]);
  });

  test('a walk of a shelf holding one phone is a check, unlike a lone find', async () => {
    const h = await harness(6204);
    const a = await openTicket(h);
    await check(h, [a], [], h.cashierId, false);
    expect((await h.query('lastPhoneCheck', {}, h.cashierId)).rows).toEqual([]);
    h.advance(60_000);
    await check(h, [a], []);
    expect((await h.query('lastPhoneCheck', {}, h.cashierId)).rows[0]).toMatchObject({
      found: 1,
      missing: 0,
    });
  });

  test('a phone that went home leaves the flagged list', async () => {
    const h = await harness(6202);
    const a = await openTicket(h);
    await h.run('cancelTicket', { ticketId: a, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    await check(h, [], [a]);
    expect((await view(h, 'missing')).map((row) => row.id)).toEqual([a]);
    await h.run('returnDevice', await paidHandover(h, a), h.cashierId);
    expect(await view(h, 'missing')).toEqual([]);
  });

  test('Perlu dicek counts the phones not found for the counter and owners only', async () => {
    const h = await harness(6203);
    const a = await openTicket(h);
    const b = await openTicket(h);
    await check(h, [a], [b]);

    const counter = await readAttention(attentionRuntime(h, h.cashierId), h.now());
    expect(counter.missing).toBe(1);
    const owner = await readAttention(attentionRuntime(h, h.storeOwnerId), h.now());
    expect(owner.missing).toBe(1);
    const technician = await readAttention(attentionRuntime(h, h.technicianId), h.now());
    expect(technician.missing).toBeNull();

    const can = (userId: string) => repairAbilities((id) => h.hasPermission(userId, id));
    expect(boardViews(can(h.cashierId))).toContain('missing');
    expect(boardViews(can(h.technicianId))).not.toContain('missing');
    expect(boardViews(can(h.technicianId))).toContain('inStore');
  });
});

describe('who may check, and what a check may name', () => {
  test('a technician may not check the shelves', async () => {
    const h = await harness(6301);
    const a = await openTicket(h);
    const err = await check(h, [a], [], h.technicianId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('PERMISSION_DENIED');
  });

  test('refuses a check naming nothing, a phone twice, or a servisan not in this store', async () => {
    const h = await harness(6302);
    const a = await openTicket(h);
    const b = await openTicket(h);

    const empty = await check(h, [], []).catch((e: unknown) => e);
    expect(refusalKeyOf(empty)).toBe('repair.refusal.checkEmpty');
    const twice = await check(h, [a], [a]).catch((e: unknown) => e);
    expect(refusalKeyOf(twice)).toBe('repair.refusal.checkTwice');

    // As a tampered phone might push it: the same check naming another store's servisan.
    await check(h, [a], [b]);
    const made = (await h.ownOps()).find((op) => op.type === REPAIR_OP.phonesChecked)!;
    const stranger = '0191e000-0000-7000-8000-0000000c0ffe';
    const forged = {
      ...made,
      entityId: '0191e000-0000-7000-8000-0000000c0de1',
      payload: { found: [a], missing: [stranger], shelf: true },
    };
    const err = await h.checkRule(forged).catch((e: unknown) => e);
    expect(refusalKeyOf(err)).toBe('repair.refusal.ticketNotFound');
    // The same check twice is one check.
    const again = await h.checkRule(made).catch((e: unknown) => e);
    expect(refusalKeyOf(again)).toBe('repair.refusal.alreadyRecorded');
  });
});
