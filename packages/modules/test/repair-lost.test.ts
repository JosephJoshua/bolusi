// HP hilang: an owner closes a servisan whose phone is truly gone (stolen, handed to the wrong
// person), with why and how the customer was settled. Final like Lepas HP: nothing is charged, the
// "Tidak ditemukan" flag goes, and nothing more happens to the servisan.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { REPAIR_OP } from '../src/repair/constants.js';
import { boardFilter, finalActions, ticketBalance, ticketStatus } from '../src/repair/flows.js';
import type { TicketDetailRow } from '../src/repair/queries.js';
import { repairTypeLines } from '../src/repair/labels.js';
import { lineCaption } from '../src/repair/ticket-view.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { lostDownPaymentNote } from '../src/repair/work-steps.js';
import { demoRepairRuntime } from '../src/repair/demo.js';
import { TICKET_STATUSES } from '../src/repair/table.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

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

  test('its DP reads as money to give back, not as a bill still to pay', async () => {
    const h = await harness(6409);
    const ticketId = await opened(h);
    await h.run('recordDownPayment', { ticketId, amount: 50_000 }, h.cashierId);
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    const ticket = (await ticketOf(h, ticketId)) as TicketDetailRow;
    expect(ticket.quoteTotal).toBeGreaterThan(0);
    expect(ticketBalance(ticket)).toEqual({ kind: 'refund', amount: 50_000 });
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
    expect(
      (
        await failure(
          h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, h.storeOwnerId),
        )
      ).code,
    ).toBe('INVALID_TRANSITION');
  });

  test('a price the customer never answered stops waiting once the phone is lost', async () => {
    const h = await harness(8390);
    const ticketId = await opened(h);
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 150_000, reason: 'Kembung' },
      h.ownerId,
    );
    const waits = { filter: { hasPendingProposals: true } };
    expect((await ticketOf(h, ticketId)).pendingProposals).toBe(1);
    expect((await h.query('listTickets', waits, h.ownerId)).rows).toHaveLength(1);
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    const lost = await ticketOf(h, ticketId);
    expect(lost.pendingProposals).toBe(0);
    expect((await h.query('listTickets', waits, h.ownerId)).rows).toEqual([]);
    const asked = lost.quoteLines.find((one: { status: string }) => one.status === 'proposed');
    expect(lineCaption(asked, lost)).toContain('Belum dikonfirmasi pelanggan');
    // Nothing is charged, so the DP goes back whole and no "Sisa bayar" shows.
    expect(ticketBalance({ ...lost, downPayment: null })).toBeNull();
    expect(ticketBalance({ ...lost, downPayment: 30_000 })).toEqual({
      kind: 'refund',
      amount: 30_000,
    });
    const type = { item: 'screen', label: 'Ganti layar', warrantyDays: 30, needsVideo: false };
    expect(repairTypeLines({ ...lost, repairTypes: [type] })).toEqual(['Ganti layar']);
    expect(repairTypeLines({ ...lost, location: 'in_store', repairTypes: [type] })[0]).toContain(
      'garansi',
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

describe('HP hilang on the page', () => {
  test('it waits in the menu only, last and in red; the end of the page keeps one red link', () => {
    const offered = ['markLost', 'correctDetails', 'cancel'] as const;
    expect(finalActions(offered, 'menu')).toEqual(['cancel', 'markLost']);
    expect(finalActions(offered, 'page')).toEqual(['cancel']);
  });

  test('the step says a DP the servisan holds goes back afterwards', () => {
    expect(lostDownPaymentNote(150_000)).toBe(
      'Ada DP Rp\u00A0150.000. Kembalikan setelah HP ditandai hilang.',
    );
    expect(lostDownPaymentNote(null)).toBeNull();
    expect(lostDownPaymentNote(0)).toBeNull();
  });
});

describe('a request still waiting on a servisan that closes', () => {
  test('the real module closes it once the phone is lost or the servisan cancelled, and refuses to approve it', async () => {
    const h = await harness(6431);
    const ticketId = await opened(h);
    const line = {
      ticketId,
      kind: 'discount',
      description: 'Diskon',
      amount: -20_000,
      reason: 'Pelanggan tetap',
      customerAgreed: true,
    };
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: 'repair.discount', input: line, reason: 'Pelanggan tetap' },
      h.cashierId,
    )) as { requestId: string };
    await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
    const request = (await h.approvalsQuery('approvalRequest', { requestId }, h.ownerId)).rows[0];
    expect(request?.status).toBe('closed');
    await expect(h.approvals('approveRequest', { requestId }, h.ownerId)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });

    const other = await opened(h);
    const asked = (await h.approvals(
      'requestApproval',
      { kind: 'repair.discount', input: { ...line, ticketId: other }, reason: 'Pelanggan tetap' },
      h.cashierId,
    )) as { requestId: string };
    await h.run('cancelTicket', { ticketId: other, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    const cancelled = await h.approvalsQuery(
      'approvalRequest',
      { requestId: asked.requestId },
      h.ownerId,
    );
    expect(cancelled.rows[0]?.status).toBe('closed');
  });

  test('the demo closes it the same way', async () => {
    const rt = demoRepairRuntime('storeOwner');
    const waitingOn = async (ticketId: string) =>
      (await rt.approvals.query('approvalRequests', { targetId: ticketId })).rows;
    const [discount] = await waitingOn('t-1');
    expect(discount?.status).toBe('waiting');
    await rt.run('markDeviceLost', { ticketId: 't-1', reason: 'Dicuri' });
    expect((await waitingOn('t-1'))[0]?.status).toBe('closed');
    await expect(rt.approvals.run('approveRequest', { requestId: discount!.id })).rejects.toThrow();
  });
});
