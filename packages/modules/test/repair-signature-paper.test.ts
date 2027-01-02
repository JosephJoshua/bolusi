// A customer who signed on paper: the photo of that paper stays with the servisan beside the
// signature taken from it, leaves with a handover taken back, and can never stand for another proof.
import { DomainError } from '@bolusi/core';
import { afterEach, describe, expect, test } from 'vitest';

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

async function repaired(seed: number): Promise<{ h: RepairHarness; ticketId: string }> {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
  return { h, ticketId };
}

async function slots(h: RepairHarness, ticketId: string): Promise<Record<string, string>> {
  const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as {
    photos: { slot: string; mediaId: string }[];
  };
  return Object.fromEntries(ticket.photos.map(({ slot, mediaId }) => [slot, mediaId]));
}

const refused = async (asked: Promise<unknown>): Promise<void> => {
  const error = await asked.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe('VALIDATION_FAILED');
};

describe('handing a phone over', () => {
  test('the paper is kept with the signature, and goes with a handover taken back', async () => {
    const { h, ticketId } = await repaired(7710);
    const paper = h.photo(20);
    const signed = await paidHandover(h, ticketId, { signaturePaper: paper });
    await h.run('returnDevice', signed as never, h.cashierId);
    expect((await slots(h, ticketId))['signaturePaper']).toBe(paper.mediaId);

    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.storeOwnerId);
    expect(await slots(h, ticketId)).not.toHaveProperty('signaturePaper');

    // Handed over again, signed on the screen: no paper of the first one comes back.
    const again = await paidHandover(h, ticketId, {}, [21, 22]);
    await h.run('returnDevice', again as never, h.cashierId);
    const now = await slots(h, ticketId);
    expect(now['signature']).toBe((again['signature'] as { mediaId: string }).mediaId);
    expect(now).not.toHaveProperty('signaturePaper');
  });

  test('one picture cannot be two proofs', async () => {
    const { h, ticketId } = await repaired(7711);
    const plain = await paidHandover(h, ticketId);
    const { handoverPhoto, signature } = plain;
    for (const same of [
      { signaturePaper: signature },
      { signaturePaper: handoverPhoto },
      { signature: handoverPhoto },
    ]) {
      await refused(h.run('returnDevice', { ...plain, ...same } as never, h.cashierId));
    }
  });
});

test('a phone given to the shop keeps its signed paper, never without the signature', async () => {
  const { h, ticketId } = await repaired(7712);
  await h.run('setUncollectedDays', { days: 1 }, h.storeOwnerId);
  h.advance(2 * 86_400_000);
  const release = { ticketId, reason: 'Diberikan ke toko', photo: h.photo(30) };
  const paper = h.photo(32);
  await refused(h.run('releaseDevice', { ...release, signaturePaper: paper }, h.storeOwnerId));
  await h.run(
    'releaseDevice',
    { ...release, signature: h.photo(31), signaturePaper: paper },
    h.storeOwnerId,
  );
  expect((await slots(h, ticketId))['released_signature_paper']).toBe(paper.mediaId);
});
