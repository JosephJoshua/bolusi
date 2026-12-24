// Kirim ke teknisi luar: the phone leaves for someone else to repair and comes back. It stays this
// store's servisan, but nothing done to the phone itself can be recorded until it is here again.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { readAttention } from '../src/repair/attention.js';
import { REPAIR_OP, SENT_OUT_PHOTO_PREFIX } from '../src/repair/constants.js';
import {
  arrangeTicketActions,
  boardFilter,
  boardSort,
  repairAbilities,
  ticketActions,
  ticketStatus,
  type BoardView,
} from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { historyEntry, outsideFact, outsideLine } from '../src/repair/labels.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import type { TicketDetailRow } from '../src/repair/queries.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const DAY = 86_400_000;

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function opened(h: RepairHarness): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  return ticketId;
}

async function ticketOf(h: RepairHarness, ticketId: string): Promise<TicketDetailRow> {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0] as TicketDetailRow;
}

const send = (h: RepairHarness, ticketId: string, input: object = {}, by = h.cashierId) =>
  h.run('sendDeviceOut', { ticketId, to: 'Pak Budi', photo: h.photo(40), ...input }, by);
const back = (h: RepairHarness, ticketId: string, by = h.cashierId, note = '') =>
  h.run('takeDeviceBack', { ticketId, note }, by);

const refusal = (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => 'accepted',
    (e: unknown) => refusalKeyOf(e),
  );

const board = async (h: RepairHarness, view: BoardView): Promise<string[]> =>
  (
    (
      await h.query(
        'listTickets',
        { filter: boardFilter(view, h.cashierId, 0), sort: boardSort(view) },
        h.cashierId,
      )
    ).rows as { id: string }[]
  ).map((row) => row.id);

describe('a phone sent to someone else to repair', () => {
  test('it says who has it and since when, and is out of the store until it is taken back', async () => {
    const h = await harness(6801);
    const ticketId = await opened(h);
    await send(h, ticketId, { phone: '0812-3456-7890', note: 'Ganti IC' });
    const out = await ticketOf(h, ticketId);
    expect(out).toMatchObject({
      outcome: 'in_repair',
      location: 'in_store',
      outTo: 'Pak Budi',
      workStarted: true,
    });
    expect(ticketStatus(out)).toBe('outside');
    expect(outsideLine(out, out.outAt!)).toBe('Di Pak Budi · hari ini');
    expect(outsideLine(out, out.outAt! + 3 * DAY)).toBe('Di Pak Budi · 3 hari');
    expect(outsideFact(out, out.outAt! + 3 * DAY)?.who).toBe('Pak Budi');
    expect(outsideFact(out, out.outAt! + 3 * DAY)?.lines.at(-1)).toBe('Ganti IC');
    const entry = historyEntry(out.events.at(-1)!);
    expect(entry.detail).toContain('Pak Budi');
    expect(entry.detail).toContain('Ganti IC');
    expect(out.photos.some((photo) => photo.slot.startsWith(SENT_OUT_PHOTO_PREFIX))).toBe(true);
    expect(await board(h, 'outside')).toEqual([ticketId]);
    // Cek HP counts the shelves, and it is not on them.
    expect(await board(h, 'inStore')).toEqual([]);

    await back(h, ticketId, h.technicianId, 'IC sudah diganti');
    const here = await ticketOf(h, ticketId);
    expect(here).toMatchObject({ outcome: 'in_repair', outAt: null, outTo: null, outPhone: null });
    expect(ticketStatus(here)).toBe('in_repair');
    expect(await board(h, 'outside')).toEqual([]);
    expect(await board(h, 'inStore')).toEqual([ticketId]);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect((await ticketOf(h, ticketId)).location).toBe('returned');
  });

  test('nothing is recorded on a phone that is not here, but the paperwork goes on', async () => {
    const h = await harness(6802);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await send(h, ticketId, {}, h.technicianId);
    const tech = h.technicianId;
    const steps: readonly [string, () => Promise<unknown>][] = [
      ['again', () => send(h, ticketId)],
      ['take over', () => h.run('claimTicket', { ticketId }, h.technician2Id)],
      ['pause', () => h.run('markWaitingForParts', { ticketId, note: '' }, tech)],
      ['finish', () => h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, tech)],
      [
        'give up',
        () => h.run('markUnrepairable', { ticketId, photos: [h.photo(3)], reason: 'board' }, tech),
      ],
      [
        'cancel',
        () => h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId),
      ],
      [
        'hand over',
        async () => h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
      ],
    ];
    for (const [name, step] of steps) {
      expect(await refusal(step()), name).toBe('repair.refusal.outside');
    }
    await h.run('recordDownPayment', { ticketId, amount: 50_000 }, h.cashierId);
    await h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId);
    await h.run('markDeviceLost', { ticketId, reason: 'Hilang di sana' }, h.storeOwnerId);
    const lost = await ticketOf(h, ticketId);
    expect(ticketStatus(lost)).toBe('lost');
    expect(await board(h, 'outside')).toEqual([]);
    expect(await refusal(back(h, ticketId))).toBe('repair.refusal.lost');
  });

  test('sent by the counter or the technician who holds it, taken back by whoever is in the store', async () => {
    const h = await harness(6803);
    const ticketId = await opened(h);
    expect(await refusal(back(h, ticketId))).toBe('repair.refusal.notOutside');
    await expect(send(h, ticketId, {}, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    // Nobody holds it, so the technician who sends it out keeps it.
    await send(h, ticketId, { takes: true }, h.technicianId);
    expect((await ticketOf(h, ticketId)).technicianId).toBe(h.technicianId);
    await expect(back(h, ticketId, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await back(h, ticketId, h.technician2Id);
    expect(await refusal(send(h, ticketId, {}, h.technician2Id))).toBe(
      'repair.refusal.outsideNotYours',
    );
    // The counter does not take it by sending it.
    await send(h, ticketId, { takes: true });
    expect((await ticketOf(h, ticketId)).technicianId).toBe(h.technicianId);
  });

  test('a finished phone or a cancelled one has nothing left to send out for', async () => {
    const h = await harness(6804);
    const done = await opened(h);
    await h.run('startWork', { ticketId: done, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId: done, afterPhotos: [h.photo(2)] }, h.technicianId);
    expect(await refusal(send(h, done))).not.toBe('accepted');
    const gone = await opened(h);
    await h.run('cancelTicket', { ticketId: gone, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    expect(await refusal(send(h, gone))).toBe('repair.refusal.cancelled');
    await expect(send(h, await opened(h), { to: '  ' })).rejects.toThrow();
  });

  test('once started elsewhere it costs what a started repair costs to cancel', async () => {
    const h = await harness(6805);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await opened(h);
    await send(h, ticketId);
    await back(h, ticketId);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 50_000 }, h.storeOwnerId);
    expect((await ticketOf(h, ticketId)).cancelStandardFee).toBe(50_000);
  });

  test('it is on nobody’s bench, and the names used before are offered, the latest first', async () => {
    const h = await harness(6806);
    const loads = async () => (await h.query('technicianLoads', {}, h.cashierId)).rows;
    const names = async () => (await h.query('outsideTechnicians', {}, h.cashierId)).rows;
    expect(await names()).toEqual([]);
    const ticketId = await opened(h);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    expect(await loads()).toHaveLength(1);
    await send(h, ticketId, { phone: '081234567890' });
    expect(await loads()).toEqual([]);
    await back(h, ticketId);
    await send(h, ticketId, { to: 'Sinar Cell' });
    await back(h, ticketId);
    await send(h, ticketId, { to: 'pak budi' });
    expect(await names()).toEqual([
      { name: 'pak budi', phone: '081234567890' },
      { name: 'Sinar Cell', phone: null },
    ]);
  });

  test('Perlu dicek counts it only once it is out longer than a servisan may take', async () => {
    const h = await harness(6808);
    await send(h, await opened(h));
    const rt = {
      userId: h.cashierId,
      hasPermission: (id: string) => h.hasPermission(h.cashierId, id),
      query: (name: string, input: unknown) => h.query(name as never, input, h.cashierId),
      approvals: { hasPermission: () => false },
      money: { hasPermission: () => false },
    } as unknown as RepairRuntime;
    expect((await readAttention(rt, h.now())).outside).toBe(0);
    expect((await readAttention(rt, h.now() + 4 * DAY)).outside).toBe(1);
  });

  test('the screen puts taking it back first, and offers no work on it meanwhile', async () => {
    const h = await harness(6807);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    const layout = async (userId: string) => {
      const row = await ticketOf(h, ticketId);
      const can = repairAbilities((id) => h.hasPermission(userId, id));
      return arrangeTicketActions(ticketActions(row, can, userId, h.now()), row, userId);
    };
    expect((await layout(h.technicianId)).more).toContain('sendOut');
    expect((await layout(h.technician2Id)).more).not.toContain('sendOut');
    await send(h, ticketId);
    for (const userId of [h.technicianId, h.technician2Id, h.cashierId, h.storeOwnerId]) {
      const { next, alternative, more } = await layout(userId);
      expect(next).toBe('takeBack');
      for (const action of ['sendOut', 'markRepaired', 'markUnrepairable', 'claim'] as const) {
        expect([alternative, ...more]).not.toContain(action);
      }
    }
  });
});

test('two phones record a trip out and back in any order; every one ends where the server did', async () => {
  const a = await openRepairHarness(6811);
  const shared = {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  };
  // The second phone's clock is about 17 minutes ahead, so what it signs folds last.
  const b = await openRepairHarness(6812, shared);
  const server = await openRepairHarness(6813, shared);
  const other = await openRepairHarness(6814, shared);
  open.push(a, b, server, other);

  const { ticketId } = (await b.run('openTicket', intake(b), b.cashierId)) as { ticketId: string };
  const intakeOps = await b.ownOps();
  let n = 0;
  for (const op of intakeOps) await a.deliverPulled(op, (n += 1));
  await send(b, ticketId);
  const sent = (await b.ownOps()).slice(intakeOps.length);
  for (const op of sent) await a.deliverPulled(op, (n += 1));
  // Signed on the phone running behind: it folds before the trip it ends, even before the intake.
  await back(a, ticketId);
  const returned = await a.ownOps();

  let arrived = 0;
  for (const op of [...intakeOps, ...sent, ...returned]) {
    await server.checkRule(op);
    await server.deliverPulled(op, (arrived += 1));
  }
  arrived = 0;
  for (const op of [...returned, ...sent, ...intakeOps]) {
    await other.deliverPulled(op, (arrived += 1));
  }
  for (const h of [server, other]) {
    const ticket = await ticketOf(h, ticketId);
    expect(ticket).toMatchObject({ outAt: null, outTo: null, outcome: 'in_repair' });
    expect(ticket.events.map((event) => event.kind)).toEqual(
      expect.arrayContaining([REPAIR_OP.deviceSentOut, REPAIR_OP.deviceCameBack]),
    );
  }
});
