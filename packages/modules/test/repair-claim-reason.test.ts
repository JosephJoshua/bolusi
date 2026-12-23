// Why a phone came back under warranty, through the real runtime: whoever finishes a claim must say
// it, a failed part is one the earlier repair took, an owner or Manajer puts it right later, and a
// failed part nobody put into Rusak is what the server flags.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { claimReasonOf, type ClaimReason } from '../src/repair/claim-reason.js';
import { REPAIR_OP } from '../src/repair/constants.js';
import { eventNote } from '../src/repair/labels.js';
import { claimPartMissing } from '../src/repair/rules.js';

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

const WORK: ClaimReason = { reason: 'work', part: null };

async function expectRefused(p: Promise<unknown>, code: string, refusal?: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  if (refusal !== undefined) expect(refusalKeyOf(err)).toBe(`repair.refusal.${refusal}`);
}

async function ticket(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
}

async function reasonOf(h: RepairHarness, ticketId: string): Promise<ClaimReason | null> {
  const row = await ticket(h, ticketId);
  return claimReasonOf(row.outcome, row.events);
}

async function addPart(h: RepairHarness, name: string): Promise<{ itemId: string; name: string }> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
  return { itemId, name };
}

/** A phone repaired with an LCD and back under warranty, its claim in work; a battery unused. */
async function claimed(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const lcd = await addPart(h, 'LCD A15');
  const battery = await addPart(h, 'Baterai A15');
  const take = async (ticketId: string, itemId: string): Promise<void> => {
    const { ticketNumber } = await ticket(h, ticketId);
    await h.runInventory(
      'takePart',
      { itemId, qty: 1, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } },
      h.technicianId,
    );
  };
  const { ticketId: original } = (await h.run(
    'openTicket',
    intake(h, { repairTypes: ['screen'] }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId: original, beforePhotos: [h.photo(1)] }, h.technicianId);
  await take(original, lcd.itemId);
  await h.run('markRepaired', { ticketId: original, afterPhotos: [h.photo(2)] }, h.technicianId);
  await h.run('returnDevice', (await paidHandover(h, original, {}, [3, 4])) as never, h.cashierId);
  const { customerId } = await ticket(h, original);
  const { ticketId: claim } = (await h.run(
    'openTicket',
    intake(h, {
      customer: { customerId },
      quoteLines: [{ kind: 'labour', description: 'Klaim garansi', amount: 0 }],
      claimOf: original,
    }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId: claim, beforePhotos: [h.photo(5)] }, h.technicianId);
  const finish = (claimReason: ClaimReason | null, userId = h.technicianId): Promise<unknown> =>
    h.run('markRepaired', { ticketId: claim, afterPhotos: [h.photo(6)], claimReason }, userId);
  const change = (claimReason: ClaimReason, userId: string, ticketId = claim): Promise<unknown> =>
    h.run('changeClaimReason', { ticketId, claimReason }, userId);
  return { h, lcd, battery, take, original, claim, finish, change };
}

describe('finishing a claim', () => {
  test('needs a reason, which the servisan’s history then says', async () => {
    const { h, lcd, claim, finish } = await claimed(7101);
    await expectRefused(finish(null), 'VALIDATION_FAILED', 'claimReasonNeeded');
    expect(await reasonOf(h, claim)).toBeNull();
    await finish({ reason: 'part', part: lcd });
    expect(await reasonOf(h, claim)).toEqual({ reason: 'part', part: lcd });
    const finished = (await ticket(h, claim)).events.at(-1)!;
    expect(eventNote(finished.detail)).toBe('Sparepart rusak · LCD A15');
  });

  test('a failed part is one taken for the earlier repair; an unlisted one names none', async () => {
    const { h, battery, claim, finish } = await claimed(7102);
    await expectRefused(
      finish({ reason: 'part', part: battery }),
      'VALIDATION_FAILED',
      'claimPartNotUsed',
    );
    await finish({ reason: 'part', part: null });
    expect(await reasonOf(h, claim)).toEqual({ reason: 'part', part: null });
  });

  test('only a failed part names a part', async () => {
    const { lcd, finish } = await claimed(7103);
    await expectRefused(finish({ reason: 'work', part: lcd }), 'VALIDATION_FAILED');
  });

  test('an ordinary servisan has no reason', async () => {
    const { h, original } = await claimed(7104);
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(7)] }, h.technicianId);
    await expectRefused(
      h.run(
        'markRepaired',
        { ticketId, afterPhotos: [h.photo(8)], claimReason: WORK },
        h.technicianId,
      ),
      'VALIDATION_FAILED',
      'claimReasonOnlyClaim',
    );
    expect(await reasonOf(h, original)).toBeNull();
  });

  test('a finish taken back takes its reason with it, and the next one says its own', async () => {
    const { h, claim, finish } = await claimed(7105);
    await finish(WORK);
    await h.run(
      'undoChange',
      { ticketId: claim, change: REPAIR_OP.markedRepaired },
      h.technicianId,
    );
    expect(await reasonOf(h, claim)).toBeNull();
    await finish({ reason: 'none', part: null });
    expect(await reasonOf(h, claim)).toEqual({ reason: 'none', part: null });
  });
});

describe('putting the reason right', () => {
  test('an owner does, even once the phone went home; a technician and the counter do not', async () => {
    const { h, lcd, claim, finish, change } = await claimed(7111);
    await finish({ reason: 'part', part: lcd });
    await h.run('returnDevice', (await paidHandover(h, claim, {}, [7, 8])) as never, h.cashierId);
    await expectRefused(change(WORK, h.technicianId), 'PERMISSION_DENIED');
    await expectRefused(change(WORK, h.cashierId), 'PERMISSION_DENIED');
    expect(await reasonOf(h, claim)).toEqual({ reason: 'part', part: lcd });
    await change(WORK, h.storeOwnerId);
    expect(await reasonOf(h, claim)).toEqual(WORK);
  });

  test('only on a finished claim, and only to a part the earlier repair took', async () => {
    const { h, battery, original, finish, change } = await claimed(7112);
    await expectRefused(change(WORK, h.ownerId), 'INVALID_TRANSITION', 'notFinished');
    await expectRefused(
      change(WORK, h.ownerId, original),
      'INVALID_TRANSITION',
      'claimReasonOnlyClaim',
    );
    await finish(WORK);
    await expectRefused(
      change({ reason: 'part', part: battery }, h.ownerId),
      'VALIDATION_FAILED',
      'claimPartNotUsed',
    );
  });
});

describe('a failed part that is not in Rusak', () => {
  async function flags(h: RepairHarness, claim: string): Promise<boolean> {
    const finished = (await h.ownOps())
      .filter((op) => op.type === REPAIR_OP.markedRepaired && op.entityId === claim)
      .at(-1);
    return claimPartMissing(h.db as never, finished as unknown as SignedOperation);
  }

  test('is flagged when nothing went into Rusak for the claim', async () => {
    const { h, lcd, claim, finish } = await claimed(7121);
    await finish({ reason: 'part', part: lcd });
    expect(await flags(h, claim)).toBe(true);
  });

  test('is not once the old part went into Rusak, nor for another reason', async () => {
    const { h, lcd, take, claim, finish } = await claimed(7122);
    await take(claim, lcd.itemId);
    const { ticketNumber } = await ticket(h, claim);
    await h.runInventory(
      'putBackPart',
      {
        itemId: lcd.itemId,
        qty: 1,
        rusak: true,
        note: 'Layar bergaris',
        cause: 'supplier',
        use: { kind: 'repair_ticket', id: claim, label: ticketNumber },
      },
      h.technicianId,
    );
    await finish({ reason: 'part', part: lcd });
    expect(await flags(h, claim)).toBe(false);

    const other = await claimed(7123);
    await other.finish(WORK);
    expect(await flags(other.h, other.claim)).toBe(false);
  });
});
