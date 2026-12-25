// Tidak dapat diperbaiki: a technician gives a phone back unrepaired, with why and a photo, at the
// store's own fee. It ends the servisan as a cancel does; the server flags each one for an owner.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { REPAIR_OP } from '../src/repair/constants.js';
import { customerMessage } from '../src/repair/customer-message.js';
import {
  arrangeTicketActions,
  repairAbilities,
  ticketActions,
  ticketStatus,
} from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { historyEntry, outcomeText } from '../src/repair/labels.js';
import { ticketCharge } from '../src/repair/money-document.js';
import type { TicketDetailRow } from '../src/repair/queries.js';

import { judgedStore } from './support/judged-store.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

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

async function started(h: RepairHarness): Promise<string> {
  const ticketId = await opened(h);
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  return ticketId;
}

async function ticketOf(h: RepairHarness, ticketId: string): Promise<TicketDetailRow> {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0] as TicketDetailRow;
}

const giveUp = (h: RepairHarness, ticketId: string, input: object = {}, by = h.technicianId) =>
  h.run('markUnrepairable', { ticketId, photos: [h.photo(2)], reason: 'board', ...input }, by);

async function refusal(p: Promise<unknown>): Promise<string | null> {
  return p.then(
    () => 'accepted',
    (e: unknown) => refusalKeyOf(e),
  );
}

const setFee = (h: RepairHarness, unrepairable: number) =>
  h.run('setCancelFees', { beforeWork: 10_000, afterWork: 50_000, unrepairable }, h.storeOwnerId);

describe('a technician gives a phone back unrepaired', () => {
  test('it ends the servisan free of charge, whatever a cancel costs, until the store sets a fee', async () => {
    const h = await harness(6601);
    await setFee(h, 0);
    const ticketId = await started(h);
    await giveUp(h, ticketId, { note: 'IC power pecah' });
    const ticket = await ticketOf(h, ticketId);
    expect(ticket).toMatchObject({
      outcome: 'cancelled',
      unrepairableReason: 'board',
      cancelFee: 0,
      cancelStandardFee: 0,
      cancelledBy: h.technicianId,
    });
    expect(ticket.readyAt).not.toBeNull();
    expect(ticketCharge(ticket)?.amount).toBe(0);
    expect(ticketStatus(ticket)).toBe('unrepairable');
    expect(outcomeText(ticket)).toBe('Mesin rusak · IC power pecah');
    const entry = historyEntry(ticket.events.at(-1)!);
    expect(entry.title).toBe('Tidak dapat diperbaiki');
    expect(entry.detail).toContain('Mesin rusak');
    expect(entry.detail).toContain('IC power pecah');
    const message = customerMessage('ready', ticket, null);
    expect(message).toContain('tidak dapat diperbaiki');
    expect(message).not.toContain('dibatalkan');
  });

  test('the store fee is charged, never above the agreed price, and nothing on a warranty claim', async () => {
    const h = await harness(6602);
    await setFee(h, 25_000);
    const ticketId = await started(h);
    await giveUp(h, ticketId);
    expect((await ticketOf(h, ticketId)).cancelFee).toBe(25_000);

    await setFee(h, 900_000_000);
    const dear = await started(h);
    const { quoteTotal } = await ticketOf(h, dear);
    expect(quoteTotal).toBeGreaterThan(0);
    await giveUp(h, dear);
    expect((await ticketOf(h, dear)).cancelFee).toBe(quoteTotal);
  });

  test('only once work started, by whoever may work, with a photo, and words when no reason fits', async () => {
    const h = await harness(6603);
    const fresh = await opened(h);
    await h.run('claimTicket', { ticketId: fresh }, h.technicianId);
    expect(await refusal(giveUp(h, fresh))).toBe('repair.refusal.notStarted');
    const ticketId = await started(h);
    await expect(giveUp(h, ticketId, {}, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(giveUp(h, ticketId, { photos: [] })).rejects.toThrow();
    await expect(giveUp(h, ticketId, { reason: 'other', note: '  ' })).rejects.toThrow();
    // Parked for a part that turned out not to exist.
    await h.run('markWaitingForParts', { ticketId, note: 'LCD' }, h.technicianId);
    await giveUp(h, ticketId, { reason: 'noPart' });
    expect(await refusal(giveUp(h, ticketId))).toBe('repair.refusal.cancelled');
  });

  test('only an owner opens it again, back to where it stood, and it can then be repaired', async () => {
    const h = await harness(6604);
    const ticketId = await started(h);
    await giveUp(h, ticketId);
    await expect(
      h.run('reopenCancelled', { ticketId, reason: 'Coba lagi' }, h.technicianId),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await h.run('reopenCancelled', { ticketId, reason: 'Coba lagi' }, h.storeOwnerId);
    expect(await ticketOf(h, ticketId)).toMatchObject({
      outcome: 'in_repair',
      unrepairableReason: null,
      cancelFee: null,
    });
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(3)] }, h.technicianId);
    expect((await ticketOf(h, ticketId)).outcome).toBe('repaired');
    // A cancel after it is a cancel, not beyond repair.
    await h.run('cancelTicket', { ticketId, reason: 'Batal' }, h.storeOwnerId);
    expect((await ticketOf(h, ticketId)).unrepairableReason).toBeNull();
  });

  test('the count of a technician leaves out other people, older ones and those opened again', async () => {
    const h = await harness(6605);
    for (const by of [h.technicianId, h.technicianId, h.technician2Id]) {
      const ticketId = await opened(h);
      await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, by);
      await giveUp(h, ticketId, {}, by);
    }
    const again = await started(h);
    await giveUp(h, again);
    await h.run('reopenCancelled', { ticketId: again, reason: 'Coba lagi' }, h.storeOwnerId);
    const counts = async (since: number) =>
      new Map(
        (
          (await h.query('unrepairableCounts', { since }, h.storeOwnerId)).rows as {
            technicianId: string;
            count: number;
          }[]
        ).map((row) => [row.technicianId, row.count]),
      );
    expect(await counts(0)).toEqual(
      new Map([
        [h.technicianId, 2],
        [h.technician2Id, 1],
      ]),
    );
    const last = (await ticketOf(h, again)).updatedAt;
    expect(await counts(last + 1)).toEqual(new Map());
  });

  test('it waits under Lainnya, for whoever holds the servisan', async () => {
    const h = await harness(6606);
    const ticket = await ticketOf(h, await started(h));
    const can = repairAbilities((id) => id === 'repair.work' || id === 'repair.read');
    const actions = ticketActions(ticket, can, h.technicianId);
    expect(arrangeTicketActions(actions, ticket, h.technicianId).more).toContain(
      'markUnrepairable',
    );
    const others = ticketActions(ticket, can, h.technician2Id);
    expect(arrangeTicketActions(others, ticket, h.technician2Id).more).not.toContain(
      'markUnrepairable',
    );
  });
});

test('the server refuses a forged fee, another person’s servisan and one without its photo', async () => {
  const { first, server, push, refused } = await judgedStore(6610, open);
  await setFee(first, 25_000);
  const ticketId = await started(first);
  await push(first);
  await giveUp(first, ticketId);
  const ops = await first.ownOps();
  const mark = ops.find((op) => op.type === REPAIR_OP.unrepairableMarked)!;
  // Its photo has not arrived.
  expect(await refusal(server.checkRule(mark))).toBe('repair.refusal.needsAfterPhoto');
  const photos = ops.filter((op) => op.type === REPAIR_OP.workPhotosAdded).at(-1)!;
  await server.deliverPulled(photos, 900);
  const forged = { ...mark, payload: { ...mark.payload, fee: 5_000 } };
  expect(await refusal(server.checkRule(forged))).toBe('repair.refusal.unrepairableFeeChanged');
  expect(await refusal(server.checkRule({ ...mark, userId: first.technician2Id }))).toBe(
    'repair.refusal.takenElsewhere',
  );
  // The fee a phone knew before the owner's change still stands.
  await setFee(first, 40_000);
  const changed = (await first.ownOps()).at(-1)!;
  await server.deliverPulled(changed, 901);
  await expect(server.checkRule(mark)).resolves.toBeUndefined();
  expect(refused).toEqual([]);
});

test('a fee held to the price a phone knew stands after the counter raised that price', async () => {
  const { first, second, push, pull, refused } = await judgedStore(6630, open);
  await setFee(first, 900_000_000);
  const [ticketId, cancelled] = [await started(first), await started(first)];
  await push(first);
  await pull(second);
  for (const id of [ticketId, cancelled]) {
    await second.run(
      'changeQuote',
      {
        ticketId: id,
        kind: 'part',
        description: 'Baterai',
        amount: 75_000,
        customerAgreed: true,
        reason: 'Baterai juga rusak',
      },
      second.cashierId,
    );
  }
  await first.run(
    'setCancelFees',
    { beforeWork: 900_000_000, afterWork: 900_000_000, unrepairable: 900_000_000 },
    first.storeOwnerId,
  );
  await giveUp(first, ticketId);
  await first.run('cancelTicket', { ticketId: cancelled, reason: 'Batal' }, first.storeOwnerId);
  await push(second);
  await push(first);
  expect(refused).toEqual([]);
});

test('an owner’s fee change folds the same before or after it', async () => {
  const h = await harness(6620);
  const ticketId = await started(h);
  await giveUp(h, ticketId);
  await h.run(
    'changeCancelFee',
    { ticketId, fee: 15_000, reason: 'Sudah sepakat' },
    h.storeOwnerId,
  );
  const ops = await h.ownOps();
  const b = await openRepairHarness(6621, {
    tenantId: h.tenantId,
    storeId: h.storeId,
    users: [h.cashierId, h.technicianId, h.technician2Id, h.zeroUserId, h.ownerId, h.storeOwnerId],
  });
  open.push(b);
  const order = [...ops.slice(0, -2), ops.at(-1)!, ops.at(-2)!];
  for (const [i, op] of order.entries()) await b.deliverPulled(op, i + 1);
  expect(await ticketOf(b, ticketId)).toMatchObject({
    unrepairableReason: 'board',
    cancelFee: 15_000,
    cancelStandardFee: 0,
  });
});
