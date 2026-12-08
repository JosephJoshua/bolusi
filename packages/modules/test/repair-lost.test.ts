// HP hilang: an owner closes a servisan whose phone is truly gone (stolen, handed to the wrong
// person), with why and how the customer was settled. Final like Lepas HP: nothing is charged, the
// "Tidak ditemukan" flag goes, and nothing more happens to the servisan.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { REPAIR_OP } from '../src/repair/constants.js';
import { boardFilter, ticketStatus } from '../src/repair/flows.js';
import { TICKET_STATUSES } from '../src/repair/table.js';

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

async function opened(h: RepairHarness): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  return ticketId;
}

async function ticketOf(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
}

async function failure(p: Promise<unknown>): Promise<{ code: string; key: string | null }> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  return { code: (err as DomainError).code, key: refusalKeyOf(err) };
}

describe('HP hilang', () => {
  test('an owner closes a servisan whose phone is gone, with why and how the customer was settled', async () => {
    const h = await harness(6401);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run(
      'markDeviceLost',
      {
        ticketId,
        reason: 'Diserahkan ke orang yang salah',
        settlement: 'Diganti HP bekas setara',
      },
      h.storeOwnerId,
    );
    const ticket = await ticketOf(h, ticketId);
    expect(ticket).toMatchObject({ location: 'lost', outcome: 'in_repair', returnedAt: null });
    expect(ticket.events.at(-1)).toMatchObject({
      kind: REPAIR_OP.deviceLost,
      actorId: h.storeOwnerId,
      detail: { reason: 'Diserahkan ke orang yang salah', settlement: 'Diganti HP bekas setara' },
    });
    expect(ticketStatus(ticket)).toBe('lost');
    // Nothing was charged for it.
    const money = await h.moneyQuery(
      'documentMoney',
      { kind: 'repair_ticket', id: ticketId },
      h.ownerId,
    );
    expect(money.rows[0]).toMatchObject({ charged: 0 });
  });

  test('the note of how the customer was settled may stay empty; the reason may not', async () => {
    const h = await harness(6411);
    const ticketId = await opened(h);
    expect(
      (await failure(h.run('markDeviceLost', { ticketId, reason: ' ' }, h.storeOwnerId))).code,
    ).toBe('VALIDATION_FAILED');
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    expect((await ticketOf(h, ticketId)).location).toBe('lost');
  });

  test('owners only: not the counter, a technician or a Manajer', async () => {
    const h = await harness(6421);
    const ticketId = await opened(h);
    for (const userId of [h.cashierId, h.technicianId, h.managerId]) {
      expect(
        (await failure(h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, userId))).code,
      ).toBe('PERMISSION_DENIED');
    }
  });

  test('then it is final: no handover, work, fee, down payment, reminder, release or second loss', async () => {
    const h = await harness(6431);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
    await h.run('recordDownPayment', { ticketId, amount: 50_000 }, h.cashierId);
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    const refusals = [
      async () => h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
      () => h.run('startWork', { ticketId, beforePhotos: [h.photo(3)] }, h.technicianId),
      () => h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId),
      () => h.run('correctDownPayment', { ticketId, amount: 0, reason: 'Salah' }, h.storeOwnerId),
      () => h.run('recordReminder', { ticketId, about: 'pickup' }, h.cashierId),
      () => h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId),
      () =>
        h.run(
          'releaseDevice',
          { ticketId, reason: 'Tidak diambil', photo: h.photo(4) },
          h.storeOwnerId,
        ),
    ];
    for (const refused of refusals) {
      expect((await failure(refused())).code, String(refusals.indexOf(refused))).toBe(
        'INVALID_TRANSITION',
      );
    }
    // The down payment stays as it was recorded.
    expect((await ticketOf(h, ticketId)).downPayment).toBe(50_000);
  });

  test('a cancelled phone in the store can be lost too, and its fee no longer changes', async () => {
    const h = await harness(6441);
    const ticketId = await opened(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    expect(await ticketOf(h, ticketId)).toMatchObject({ location: 'lost', outcome: 'cancelled' });
    expect(
      (
        await failure(
          h.run('changeCancelFee', { ticketId, fee: 10_000, reason: 'Ubah' }, h.storeOwnerId),
        )
      ).code,
    ).toBe('INVALID_TRANSITION');
    expect((await failure(h.run('reopenCancelled', { ticketId }, h.storeOwnerId))).code).toBe(
      'INVALID_TRANSITION',
    );
  });

  test('a phone handed back is not the store’s to lose', async () => {
    const h = await harness(6451);
    const ticketId = await opened(h);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect(
      await failure(h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId)),
    ).toEqual({ code: 'INVALID_TRANSITION', key: 'repair.refusal.returned' });
  });

  test('a phone a Cek HP did not find leaves Perlu dicek once it is closed as lost', async () => {
    const h = await harness(6461);
    const ticketId = await opened(h);
    await h.run('checkPhones', { found: [], missing: [ticketId], shelf: false }, h.cashierId);
    const missing = async () =>
      (await h.query('listTickets', { filter: boardFilter('missing', h.cashierId, 0) }, h.ownerId))
        .rows as { id: string }[];
    expect((await missing()).map((row) => row.id)).toContain(ticketId);
    await h.run('markDeviceLost', { ticketId, reason: 'Tidak ada di rak' }, h.storeOwnerId);
    expect((await missing()).map((row) => row.id)).not.toContain(ticketId);
  });

  test('search finds lost phones by their status', () => {
    expect(TICKET_STATUSES).toContain('lost');
  });
});
