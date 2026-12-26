// The technician queue (product-scope.md, "Bookings and the technician queue"): which repairs each
// technician takes, the work queue's order (a customer waiting in the store first, then the earliest
// promised, then the oldest), whom intake suggests, what "Ambil berikutnya" takes, and "Per teknisi".
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import type { DeviceLocation, RepairOutcome } from '../src/repair/constants.js';

import { boardFilter, customerWaits, waitingFact } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { leaverHolds } from '../src/repair/leaver.js';
import { leaverLines } from '../src/repair/leaver-lines.js';
import { stepAllowed } from '../src/repair/machine.js';
import {
  nextForTechnician,
  presentFrom,
  rankTechnicians,
  takesRepairs,
  technicianWork,
  withStaffHere,
} from '../src/repair/queue.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const HOUR = 3_600_000;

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

async function openTicket(h: RepairHarness, overrides: Record<string, unknown> = {}) {
  const { ticketId } = (await h.run('openTicket', intake(h, overrides), h.cashierId)) as {
    ticketId: string;
  };
  return ticketId;
}

async function queue(h: RepairHarness, view: 'unassigned' | 'mine' = 'unassigned') {
  const page = await h.query(
    'listTickets',
    { filter: boardFilter(view, h.technicianId, 0), sort: 'queue.asc' },
    h.technicianId,
  );
  return page.rows as readonly { id: string; waiting: boolean; technicianId: string | null }[];
}

describe('who takes which repairs', () => {
  const skills = [{ userId: 'a', repairTypes: ['screen', 'battery'] }];

  test('someone never narrowed takes everything; a narrowed one only their types', () => {
    expect(takesRepairs(skills, 'b', ['software'])).toBe(true);
    expect(takesRepairs(skills, 'a', ['screen'])).toBe(true);
    expect(takesRepairs(skills, 'a', ['screen', 'software'])).toBe(false);
    // A servisan with no type (a warranty claim) goes to anyone.
    expect(takesRepairs(skills, 'a', [])).toBe(true);
  });

  test('intake suggests the skilled one at work with the fewest repairs, never someone away', () => {
    const technicians = [
      { id: 'a', name: 'Andi' },
      { id: 'b', name: 'Budi' },
      { id: 'c', name: 'Citra' },
    ];
    const ranked = rankTechnicians({
      technicians,
      loads: new Map([
        ['a', 1],
        ['b', 0],
        ['c', 3],
      ]),
      skills: [{ userId: 'b', repairTypes: ['battery'] }],
      present: new Set(['a', 'c']),
      repairTypes: ['screen'],
    });
    expect(ranked.map((one) => one.id)).toEqual(['a', 'c', 'b']);
    expect(ranked.map((one) => one.suggested)).toEqual([true, false, false]);
    expect(ranked[2]).toMatchObject({ skilled: false, present: false });

    // Nobody skilled is at work: nobody is suggested, and the counter chooses.
    const away = rankTechnicians({
      technicians,
      loads: new Map(),
      skills: [],
      present: new Set(),
      repairTypes: [],
    });
    expect(away.some((one) => one.suggested)).toBe(false);

    // A store that does not use Absen: presence is unknown, not "away".
    const noAbsen = rankTechnicians({
      technicians,
      loads: new Map([['a', 2]]),
      skills: [],
      present: null,
      repairTypes: [],
    });
    expect(noAbsen[0]).toMatchObject({ id: 'b', present: null, suggested: true });
  });

  test('presence is each person’s latest clock today, unknown where the store does not use Absen', () => {
    expect(presentFrom([], false)).toBeNull();
    expect(presentFrom([], true)).toEqual(new Set());
    const clocks = [
      { userId: 'a', kind: 'in' as const },
      { userId: 'b', kind: 'in' as const },
      { userId: 'b', kind: 'out' as const },
    ];
    expect(presentFrom(clocks, false)).toEqual(new Set(['a']));
  });

  test('"Ambil berikutnya" takes the first waiting job in queue order whose repairs are theirs', () => {
    // The first is still under whoever left the store, and waits like one nobody ever held.
    const tickets = [
      { id: '1', technicianId: 'left', types: ['software'] },
      { id: '2', technicianId: null, types: ['screen'] },
    ];
    const skills = [{ userId: 'a', repairTypes: ['screen'] }];
    expect(nextForTechnician(tickets, (t) => t.types, 'a', skills)?.id).toBe('2');
    expect(nextForTechnician(tickets, (t) => t.types, 'b', skills)?.id).toBe('1');
    expect(nextForTechnician(tickets.slice(0, 1), (t) => t.types, 'a', skills)).toBeNull();
  });

  test('"Per teknisi" counts each one’s work, late and waited on, busiest first', () => {
    const work = technicianWork(
      [
        { id: 'a', name: 'Andi' },
        { id: 'b', name: 'Budi' },
      ],
      [
        { id: '1', technicianId: 'b', createdAt: 100, waiting: true },
        { id: '2', technicianId: 'b', createdAt: 50, waiting: false },
        { id: '3', technicianId: null, createdAt: 10, waiting: false },
      ],
      (ticket) => ticket.createdAt < 60,
    );
    expect(work.map((one) => [one.id, one.open, one.late, one.waiting, one.oldestSince])).toEqual([
      ['b', 2, 1, 1, 50],
      ['a', 0, 0, 0, null],
    ]);
  });
});

describe('the work queue', () => {
  test('a customer waiting in the store goes first, then the earliest promised, then the oldest', async () => {
    const h = await harness(5701);
    const oldest = await openTicket(h);
    h.advance(HOUR);
    const promisedLate = await openTicket(h, { estimatedReadyAt: h.now() + 48 * HOUR });
    h.advance(HOUR);
    const promisedSoon = await openTicket(h, { estimatedReadyAt: h.now() + 2 * HOUR });
    h.advance(HOUR);
    const waiting = await openTicket(h, { waiting: true });

    expect((await queue(h)).map((row) => row.id)).toEqual([
      waiting,
      promisedSoon,
      promisedLate,
      oldest,
    ]);
    expect((await queue(h))[0]!.waiting).toBe(true);
  });

  test('marking a customer as waiting moves the job up; leaving moves it back', async () => {
    const h = await harness(5702);
    const first = await openTicket(h);
    h.advance(HOUR);
    const second = await openTicket(h);
    await h.run('setCustomerWaiting', { ticketId: second, waiting: true }, h.cashierId);
    expect((await queue(h)).map((row) => row.id)).toEqual([second, first]);
    await expectCode(
      h.run('setCustomerWaiting', { ticketId: second, waiting: true }, h.cashierId),
      'VALIDATION_FAILED',
    );
    await h.run('setCustomerWaiting', { ticketId: second, waiting: false }, h.cashierId);
    expect((await queue(h)).map((row) => row.id)).toEqual([first, second]);
  });

  test('only the counter marks it, and not on a cancelled servisan', async () => {
    const h = await harness(5703);
    const ticketId = await openTicket(h);
    await expectCode(
      h.run('setCustomerWaiting', { ticketId, waiting: true }, h.zeroUserId),
      'PERMISSION_DENIED',
    );
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.ownerId);
    await expect(
      h.run('setCustomerWaiting', { ticketId, waiting: true }, h.cashierId),
    ).rejects.toBeInstanceOf(DomainError);
  });

  test('waiting is a step of the machine: only while the phone is worked on in the store', () => {
    const at = (outcome: RepairOutcome, location: DeviceLocation = 'in_store') => ({
      outcome,
      location,
      outAt: null,
    });
    for (const outcome of ['received', 'in_repair', 'waiting_for_parts'] as const) {
      expect(stepAllowed('waiting', at(outcome))).toBe(true);
    }
    expect(stepAllowed('waiting', at('repaired'))).toBe(false);
    expect(stepAllowed('waiting', at('cancelled'))).toBe(false);
    expect(stepAllowed('waiting', at('in_repair', 'returned'))).toBe(false);
    // The screens read the same step: a repaired phone neither offers it nor counts as waited for.
    expect(waitingFact({ ...at('repaired'), waiting: true }, true)).toBeNull();
    expect(customerWaits({ ...at('repaired'), waiting: true })).toBe(false);
    expect(customerWaits({ ...at('in_repair'), waiting: true })).toBe(true);
  });

  test('a repaired phone is not marked as waited for', async () => {
    const h = await harness(5705);
    const ticketId = await openTicket(h, { technicianId: h.technicianId });
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    await expect(
      h.run('setCustomerWaiting', { ticketId, waiting: true }, h.cashierId),
    ).rejects.toBeInstanceOf(DomainError);
  });

  test('intake may give the work to a technician at once', async () => {
    const h = await harness(5704);
    const ticketId = await openTicket(h, { technicianId: h.technicianId });
    expect((await queue(h)).map((row) => row.id)).not.toContain(ticketId);
    expect((await queue(h, 'mine')).map((row) => row.id)).toEqual([ticketId]);
  });

  test('the servisan of someone who left wait for a technician again, for others to take', async () => {
    const h = await harness(5706);
    const nobodys = await openTicket(h);
    const mine = await openTicket(h, { technicianId: h.technicianId });
    const left = await openTicket(h, { technicianId: h.technician2Id });
    const here = async (staff: readonly string[], view: 'unassigned' | 'mine' = 'unassigned') => {
      const input = { filter: boardFilter(view, h.technicianId, 0), sort: 'queue.asc' as const };
      const asked = await withStaffHere(input, () => Promise.resolve(staff.map((id) => ({ id }))));
      const page = await h.query('listTickets', asked, h.technicianId);
      return (page.rows as readonly { id: string }[]).map((row) => row.id);
    };
    expect(await here([h.technicianId, h.technician2Id])).toEqual([nobodys]);
    expect(await here([h.technicianId])).toEqual([nobodys, left]);
    expect(await here([])).toEqual([nobodys, mine, left]);
    expect(await here([h.technicianId], 'mine')).toEqual([mine]);
    await h.run('claimTicket', { ticketId: left }, h.technicianId);
    expect(await here([h.technicianId])).toEqual([nobodys]);
  });

  test('deactivating someone says what they still hold here', async () => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    const runtime = (servisan: number, kasbon: number, cash: readonly number[] = []) =>
      ({
        hasPermission: () => true,
        query: () => Promise.resolve({ rows: [{ count: servisan }] }),
        pay: {
          hasPermission: () => true,
          query: () => Promise.resolve({ rows: [{ balance: kasbon }] }),
        },
        money: {
          userId: 'u-owner',
          hasPermission: () => true,
          colleagueHasPermission: (userId: string) => userId === 'u-owner',
          query: () =>
            Promise.resolve({ rows: cash.map((amount) => ({ amount, createdBy: 'u-budi' })) }),
        },
      }) as never;
    const budi = { id: 'u-budi' };
    expect(leaverLines(await leaverHolds(runtime(0, 0), budi))).toEqual([]);
    expect(leaverLines(await leaverHolds(runtime(3, 200_000, [300_000, 50_000]), budi))).toEqual([
      '3 servisannya masuk ke “Belum ada teknisi”.',
      'Kasbon Rp\u00a0200.000 belum lunas.',
      'Uang Rp\u00a0350.000 yang disetor ke pemilik belum dikonfirmasi.',
    ]);
  });
});

describe('"Keahlian teknisi"', () => {
  test('an owner or Manajer sets which repairs each technician takes, as one change', async () => {
    const h = await harness(5705);
    const technicians = [
      { userId: h.technicianId, repairTypes: ['screen', 'battery'] },
      { userId: h.technician2Id, repairTypes: ['software'] },
    ];
    await h.run('setTechnicianSkills', { technicians }, h.managerId);
    const saved = await h.query('technicianSkills', {}, h.cashierId);
    expect(saved.rows).toEqual(
      expect.arrayContaining([
        { userId: h.technicianId, repairTypes: ['battery', 'screen'] },
        { userId: h.technician2Id, repairTypes: ['software'] },
      ]),
    );
    // The same list again changes nothing, in any order.
    await expectCode(
      h.run('setTechnicianSkills', { technicians: [...technicians].reverse() }, h.ownerId),
      'VALIDATION_FAILED',
    );
    // Back to every repair for everyone.
    await h.run('setTechnicianSkills', { technicians: [] }, h.ownerId);
    expect((await h.query('technicianSkills', {}, h.cashierId)).rows).toEqual([]);
  });

  test('a technician or cashier may not change them', async () => {
    const h = await harness(5706);
    for (const userId of [h.technicianId, h.cashierId]) {
      await expectCode(
        h.run(
          'setTechnicianSkills',
          { technicians: [{ userId: h.technicianId, repairTypes: ['screen'] }] },
          userId,
        ),
        'PERMISSION_DENIED',
      );
    }
  });

  test('a technician with no repair ticked is refused', async () => {
    const h = await harness(5707);
    await expect(
      h.run(
        'setTechnicianSkills',
        { technicians: [{ userId: h.technicianId, repairTypes: [] }] },
        h.ownerId,
      ),
    ).rejects.toThrow();
  });
});
