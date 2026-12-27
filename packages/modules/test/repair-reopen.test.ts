// Buka lagi: an owner takes a cancel back while the phone is still in the store and nothing was
// charged for it. The servisan returns to where it stood before the cancel, without the cancel or its
// fee. A cancel has no Batalkan toast: Buka lagi, after a confirm, is how it is taken back.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { REPAIR_OP } from '../src/repair/constants.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { reopenTarget } from '../src/repair/flows.js';
import { historyEntry } from '../src/repair/labels.js';
import { reopenExplain } from '../src/repair/work-steps.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';
import { judgedStore } from './support/judged-store.js';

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

async function refusal(p: Promise<unknown>): Promise<string | null> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  return refusalKeyOf(err);
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  return (err as DomainError).code;
}

async function cancel(h: RepairHarness, ticketId: string, fee = 25_000): Promise<void> {
  await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal', fee }, h.storeOwnerId);
}

describe('Buka lagi: an owner takes a cancel back', () => {
  test('a servisan cancelled during repair goes back to in repair, without the cancel or its fee', async () => {
    const h = await harness(6101);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await cancel(h, ticketId);
    await h.run(
      'changeCancelFee',
      { ticketId, fee: 10_000, reason: 'Sudah dicek' },
      h.storeOwnerId,
    );
    await h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, h.storeOwnerId);

    const ticket = await ticketOf(h, ticketId);
    expect(ticket).toMatchObject({
      outcome: 'in_repair',
      location: 'in_store',
      technicianId: h.technicianId,
      cancelFee: null,
      cancelStandardFee: null,
      cancelledBy: null,
      cancelledAt: null,
      readyAt: null,
    });
    // The history keeps the cancel and says it was taken back, by whom and why.
    expect(ticket.events.at(-1)).toMatchObject({
      kind: REPAIR_OP.ticketReopened,
      actorId: h.storeOwnerId,
      detail: { reason: 'Pelanggan jadi servis' },
    });
    expect(historyEntry(ticket.events.at(-1)!).detail).toContain('Pelanggan jadi servis');
    // Work goes on as before, and a later cancel charges its own fee, not the earlier change.
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
    await cancel(h, ticketId, 0);
    expect(await ticketOf(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 0 });
  });

  test('it returns to whatever the servisan was: received, waiting for parts, or repaired', async () => {
    const h = await harness(6111);
    const received = await opened(h);
    await cancel(h, received);
    await h.run(
      'reopenCancelled',
      { ticketId: received, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    expect(await ticketOf(h, received)).toMatchObject({ outcome: 'received', readyAt: null });

    const waiting = await opened(h);
    await h.run('startWork', { ticketId: waiting, beforePhotos: [h.photo(3)] }, h.technicianId);
    await h.run('markWaitingForParts', { ticketId: waiting, note: 'LCD' }, h.technicianId);
    await cancel(h, waiting);
    await h.run(
      'reopenCancelled',
      { ticketId: waiting, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    expect(await ticketOf(h, waiting)).toMatchObject({
      outcome: 'waiting_for_parts',
      outcomeNote: 'LCD',
    });

    const repaired = await opened(h);
    await h.run('startWork', { ticketId: repaired, beforePhotos: [h.photo(4)] }, h.technicianId);
    await h.run('markRepaired', { ticketId: repaired, afterPhotos: [h.photo(5)] }, h.technicianId);
    const ready = (await ticketOf(h, repaired)).readyAt as number;
    await cancel(h, repaired);
    await h.run(
      'reopenCancelled',
      { ticketId: repaired, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    // Ready since it was repaired, so "Belum diambil" counts from then, not from the cancel.
    expect(await ticketOf(h, repaired)).toMatchObject({ outcome: 'repaired', readyAt: ready });
  });

  test('the confirm names the bill it removes and the status the server returns the servisan to', async () => {
    const h = await harness(6131);
    const working = await opened(h);
    await h.run('startWork', { ticketId: working, beforePhotos: [h.photo(6)] }, h.technicianId);
    await cancel(h, working, 50_000);
    const before = await ticketOf(h, working);
    expect(reopenTarget(before)).toBe('in_repair');
    expect(reopenExplain(before)).toBe(
      'Biaya pembatalan Rp\u00A050.000 dihapus dan status servisan menjadi Dikerjakan.',
    );
    await h.run(
      'reopenCancelled',
      { ticketId: working, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    // Waiting for a part, then cancelled again without a fee: the second Buka lagi returns there.
    await h.run('markWaitingForParts', { ticketId: working, note: 'LCD' }, h.technicianId);
    await cancel(h, working, 0);
    const again = await ticketOf(h, working);
    expect(reopenTarget(again)).toBe('waiting_for_parts');
    expect(reopenExplain(again)).toBe('Kembalikan status servisan ke Tunggu sparepart.');
    await h.run(
      'reopenCancelled',
      { ticketId: working, reason: 'Pelanggan jadi servis' },
      h.storeOwnerId,
    );
    expect((await ticketOf(h, working)).outcome).toBe('waiting_for_parts');

    const received = await opened(h);
    await cancel(h, received, 0);
    expect(reopenTarget(await ticketOf(h, received))).toBe('received');
  });

  test('owners only: not the counter, a technician or a Manajer with a limit', async () => {
    const h = await harness(6121);
    const ticketId = await opened(h);
    await cancel(h, ticketId);
    for (const userId of [h.cashierId, h.technicianId, h.managerId]) {
      expect(
        await codeOf(
          h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, userId),
        ),
      ).toBe('PERMISSION_DENIED');
    }
    await h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, h.ownerId);
  });

  test('only a cancelled phone still in the store, never handed over', async () => {
    const h = await harness(6131);
    const working = await opened(h);
    expect(
      await refusal(
        h.run(
          'reopenCancelled',
          { ticketId: working, reason: 'Pelanggan jadi servis' },
          h.storeOwnerId,
        ),
      ),
    ).toBe('repair.refusal.notCancelled');

    const returned = await opened(h);
    await cancel(h, returned, 0);
    await h.run('returnDevice', (await paidHandover(h, returned)) as never, h.cashierId);
    expect(
      await refusal(
        h.run(
          'reopenCancelled',
          { ticketId: returned, reason: 'Pelanggan jadi servis' },
          h.storeOwnerId,
        ),
      ),
    ).toBe('repair.refusal.returned');
    // A handover taken back was handed over once: it goes home again, it is not worked on again.
    await h.run('undoHandover', { ticketId: returned, reason: 'Salah servisan' }, h.storeOwnerId);
    expect(
      await refusal(
        h.run(
          'reopenCancelled',
          { ticketId: returned, reason: 'Pelanggan jadi servis' },
          h.storeOwnerId,
        ),
      ),
    ).toBe('repair.refusal.handedOverBefore');
  });

  test('an older phone that still thinks it is cancelled cannot take it back twice', async () => {
    const h = await harness(6141);
    const ticketId = await opened(h);
    await cancel(h, ticketId);
    await h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, h.storeOwnerId);
    expect(
      await refusal(
        h.run('reopenCancelled', { ticketId, reason: 'Pelanggan jadi servis' }, h.storeOwnerId),
      ),
    ).toBe('repair.refusal.notCancelled');
  });
});

test('a cancel is never taken back from a toast: only Buka lagi takes it back', async () => {
  const h = await harness(6201);
  const ticketId = await opened(h);
  await cancel(h, ticketId);
  expect(
    await codeOf(
      h.run('undoChange', { ticketId, change: 'repair.ticket_cancelled' }, h.storeOwnerId),
    ),
  ).toBe('VALIDATION_FAILED');
  expect(await ticketOf(h, ticketId)).toMatchObject({ outcome: 'cancelled', cancelFee: 25_000 });
});

test('a handover that crossed a Buka lagi offline: the first to reach the server stands', async () => {
  const {
    first: owner,
    second: counter,
    server,
    other,
    push,
    pull,
    refused,
  } = await judgedStore(6301, open);
  const ticketId = await opened(owner);
  await cancel(owner, ticketId, 0);
  await push(owner);
  await pull(counter);
  // The counter hands the cancelled phone back while the owner, offline, takes the cancel back.
  await counter.run(
    'returnDevice',
    (await paidHandover(counter, ticketId)) as never,
    counter.cashierId,
  );
  await owner.run(
    'reopenCancelled',
    { ticketId, reason: 'Pelanggan jadi servis' },
    owner.storeOwnerId,
  );
  await push(counter);
  await push(owner);
  for (const h of [owner, counter, other]) await pull(h);
  expect(refused).toStrictEqual(['repair.ticket_reopened:repair.refusal.returned']);
  for (const h of [server, counter, other]) {
    expect(await ticketOf(h, ticketId)).toMatchObject({
      outcome: 'cancelled',
      location: 'returned',
    });
  }
});

test('Buka lagi or a fee change dated as the cancel or before it is refused', async () => {
  const { first: owner, server, push, refused } = await judgedStore(6311, open);
  const ticketId = await opened(owner);
  await cancel(owner, ticketId, 25_000);
  await push(owner);
  const cancelledAt = (await owner.ownOps()).find(
    (op) => op.type === REPAIR_OP.ticketCancelled,
  )!.timestamp;
  await owner.run(
    'changeCancelFee',
    { ticketId, fee: 10_000, reason: 'Sudah dicek' },
    owner.storeOwnerId,
  );
  await owner.run(
    'reopenCancelled',
    { ticketId, reason: 'Pelanggan jadi servis' },
    owner.storeOwnerId,
  );
  const ops = await owner.ownOps();
  for (const type of [REPAIR_OP.cancelFeeChanged, REPAIR_OP.ticketReopened]) {
    const op = ops.find((one) => one.type === type)!;
    expect(op.timestamp).toBeGreaterThan(cancelledAt);
    await expect(server.checkRule({ ...op, timestamp: cancelledAt })).rejects.toMatchObject({
      message: expect.stringContaining('dated before the cancel') as unknown,
    });
  }
  // Dated after it, they stand.
  await push(owner);
  expect(refused).toStrictEqual([]);
});
