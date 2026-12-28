// Two or three prices for the customer to pick from (owner decision 2026-12-27): none counts until
// one is picked, the pick is a no to the others and sets the grade the phone is repaired with, and
// they are only for a servisan that charges nothing yet.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { REPAIR_OP } from '../src/repair/constants.js';
import { customerMessage } from '../src/repair/customer-message.js';
import { customerPriceAnswer, readCustomerStatus } from '../src/repair/customer-status.js';
import { customerPageView } from '../src/repair/customer-page.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const CHOICES = [
  {
    description: 'Ganti layar (Original)',
    amount: 850_000,
    repairType: { item: 'screen', grade: 'original' },
  },
  { description: 'Ganti layar (KW)', amount: 450_000, repairType: { item: 'screen', grade: 'kw' } },
];

/** A servisan taken in to be checked first, at Rp 0, for a screen in the original grade. */
async function unpriced(seed: number, overrides: Record<string, unknown> = {}) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, {
      repairTypes: ['screen', 'battery'],
      quoteLines: [{ kind: 'labour', description: 'Cek dulu', amount: 0 }],
      ...overrides,
    }),
    h.cashierId,
  )) as { ticketId: string };
  return { h, ticketId };
}

const ticketOf = async (h: RepairHarness, ticketId: string) =>
  (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];

const lines = async (h: RepairHarness, ticketId: string) =>
  Object.fromEntries(
    (await ticketOf(h, ticketId)).quoteLines.map((line: { description: string }) => [
      line.description,
      line,
    ]),
  );

const offer = (
  h: RepairHarness,
  ticketId: string,
  choices: readonly unknown[] = CHOICES,
  by = h.cashierId,
) => h.run('offerPriceChoices', { ticketId, choices }, by);

const pick = async (h: RepairHarness, ticketId: string, description: string) =>
  h.run(
    'applyProposal',
    { ticketId, lineId: (await lines(h, ticketId))[description].id, customerAgreed: true },
    h.cashierId,
  );

async function refused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but it was saved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).toContain(reason);
}

const grades = (ticket: { repairTypes: { item: string; grade: { item: string } | null }[] }) =>
  Object.fromEntries(ticket.repairTypes.map((type) => [type.item, type.grade?.item ?? null]));

describe('two or three prices to pick from', () => {
  test('the repairs stay as offered until the pick, and the pick is at the price offered', async () => {
    const { h, ticketId } = await unpriced(9120);
    await offer(h, ticketId);
    const types = { ticketId, repairTypes: ['battery'], grades: { battery: 'original' } };
    await refused(h.run('setRepairTypes', types, h.technicianId), 'choicesWaiting');
    const lineId = (await lines(h, ticketId))['Ganti layar (Original)'].id;
    await refused(
      h.run(
        'applyProposal',
        { ticketId, lineId, amount: 450_000, customerAgreed: true },
        h.cashierId,
      ),
      'priceChangeDifferent',
    );
    await pick(h, ticketId, 'Ganti layar (KW)');
    await h.run('setRepairTypes', types, h.technicianId);
  });

  test('none counts until one is picked, and the pick settles price, grade and the others', async () => {
    const { h, ticketId } = await unpriced(9101);
    await offer(h, ticketId);
    const waiting = await ticketOf(h, ticketId);
    expect(waiting).toMatchObject({ quoteTotal: 0, pendingProposals: 2 });
    expect(grades(waiting)).toEqual({ screen: 'original', battery: 'original' });

    await pick(h, ticketId, 'Ganti layar (KW)');
    const picked = await ticketOf(h, ticketId);
    expect(picked).toMatchObject({ quoteTotal: 450_000, pendingProposals: 0 });
    expect(grades(picked)).toEqual({ screen: 'kw', battery: 'original' });
    const now = await lines(h, ticketId);
    expect(now['Ganti layar (KW)']).toMatchObject({ status: 'applied', customerAgreed: true });
    expect(now['Ganti layar (Original)']).toMatchObject({ status: 'declined' });
    // The other can no longer be picked too.
    await refused(pick(h, ticketId, 'Ganti layar (Original)'), 'priceChangeDecided');
  });

  test('one no is a no to them all, and new ones may be offered after', async () => {
    const { h, ticketId } = await unpriced(9102);
    await offer(h, ticketId);
    const { id } = (await lines(h, ticketId))['Ganti layar (KW)'];
    await h.run('declineProposal', { ticketId, lineId: id }, h.cashierId);
    const after = await ticketOf(h, ticketId);
    expect(after).toMatchObject({ quoteTotal: 0, pendingProposals: 0 });
    expect(grades(after)['screen']).toBe('original');
    await offer(h, ticketId, [
      { description: 'LCD bekas', amount: 300_000, repairType: null },
      { description: 'LCD baru', amount: 500_000, repairType: null },
      { description: 'LCD asli', amount: 900_000, repairType: null },
    ]);
    await pick(h, ticketId, 'LCD bekas');
    const priced = await ticketOf(h, ticketId);
    expect(priced.quoteTotal).toBe(300_000);
    // A price that names no grade leaves the repairs as they were.
    expect(grades(priced)['screen']).toBe('original');
  });

  test('only where nothing is charged or waits, never on a claim-free price twice', async () => {
    const { h, ticketId } = await unpriced(9103);
    await offer(h, ticketId);
    await refused(offer(h, ticketId), 'choicesOnlyUnpriced');
    await pick(h, ticketId, 'Ganti layar (KW)');
    await refused(offer(h, ticketId), 'choicesOnlyUnpriced');
  });

  test('no other price joins them before the pick, so the customer never pays two', async () => {
    const { h, ticketId } = await unpriced(9105);
    await offer(h, ticketId);
    const extra = {
      ticketId,
      kind: 'labour',
      description: 'Ganti konektor',
      amount: 50_000,
      reason: 'Aus',
    };
    await refused(
      h.run('changeQuote', { ...extra, customerAgreed: true }, h.cashierId),
      'choicesWaiting',
    );
    await refused(
      h.run('changeQuote', { ...extra, customerAgreed: false }, h.cashierId),
      'choicesWaiting',
    );
    await refused(h.run('proposeQuoteChange', extra, h.technicianId), 'choicesWaiting');
    await pick(h, ticketId, 'Ganti layar (KW)');
    await h.run('changeQuote', { ...extra, customerAgreed: true }, h.cashierId);
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(500_000);
  });

  test('a technician may offer them too, but not whoever neither prices nor repairs', async () => {
    const { h, ticketId } = await unpriced(9104);
    await offer(h, ticketId, CHOICES, h.technicianId);
    expect((await ticketOf(h, ticketId)).pendingProposals).toBe(2);
    const op = (await h.ownOps()).find((one) => one.type === REPAIR_OP.priceChoicesOffered)!;
    await refused(
      h.checkRule(op, undefined, { holdsPermission: () => Promise.resolve(false) }),
      'choicesNotYours',
    );
  });

  test('one price, four, one of Rp 0 or terms the owner never gave are refused', async () => {
    const { h, ticketId } = await unpriced(9106);
    const [first] = CHOICES;
    for (const choices of [
      [first],
      [first, first, first, first],
      [first, { ...CHOICES[1], amount: 0 }],
      [first, { ...CHOICES[1], amount: -5_000 }],
      [first, { ...CHOICES[1], repairType: { item: 'screen', grade: 'emas' } }],
    ]) {
      await expect(offer(h, ticketId, choices)).rejects.toThrow();
    }
    await offer(h, ticketId);
    const op = (await h.ownOps()).find((one) => one.type === REPAIR_OP.priceChoicesOffered)!;
    const { choices } = op.payload as { choices: { lineId: string; repairType: object }[] };
    await h.run('declineProposal', { ticketId, lineId: choices[0]!.lineId }, h.cashierId);
    await refused(
      h.checkRule({
        ...op,
        payload: {
          choices: choices.map((choice, i) => ({
            ...choice,
            lineId: `0191e000-0000-7000-8000-00000000000${String(i)}`,
            repairType: { ...choice.repairType, warrantyDays: 365 },
          })),
        },
      } as SignedOperation),
      'repairTypeTerms',
    );
  });

  test('a pick that folds before the offer, from a phone whose clock ran behind, still counts once', async () => {
    const { h, ticketId } = await unpriced(9107);
    await offer(h, ticketId);
    await pick(h, ticketId, 'Ganti layar (KW)');
    const ops = await h.ownOps();
    const offered = ops.find((one) => one.type === REPAIR_OP.priceChoicesOffered)!;
    const picked = ops.find((one) => one.type === REPAIR_OP.quoteChanged)!;
    const twin = await openRepairHarness(9108, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      users: [h.cashierId, h.technicianId, h.technician2Id, h.zeroUserId, h.ownerId],
    });
    open.push(twin);
    for (const op of ops) {
      if (op.id === offered.id || op.id === picked.id) continue;
      await twin.engine.applyPulledOp(op);
    }
    await twin.engine.applyPulledOp({ ...picked, timestamp: offered.timestamp - 60_000 });
    await twin.engine.applyPulledOp(offered);
    const after = await ticketOf(twin, ticketId);
    expect(after).toMatchObject({ quoteTotal: 450_000, pendingProposals: 0 });
    expect(grades(after)['screen']).toBe('kw');
  });

  test('the message lists them and asks which, with no total', async () => {
    const { h, ticketId } = await unpriced(9109);
    await offer(h, ticketId);
    const text = customerMessage('priceChange', await ticketOf(h, ticketId), 'Bolusi Cell');
    expect(text).toMatch(/Ganti layar \(Original\): Rp\s850\.000/);
    expect(text).toMatch(/Ganti layar \(KW\): Rp\s450\.000/);
    expect(text).toContain('Anda pilih yang mana?');
    expect(text).not.toContain('Total');
  });

  test('the customer picks on their status page', async () => {
    const { h, ticketId } = await unpriced(9110);
    await offer(h, ticketId);
    const where = { tenantId: h.tenantId, storeId: h.storeId, ticketId };
    const read = await readCustomerStatus(h.db as never, where, 'Toko', h.now());
    if (read.kind !== 'found') throw new Error(read.kind);
    const page = customerPageView(read.status, h.now());
    expect(page.pickOne.map((one) => one.label)).toEqual([
      'Ganti layar (Original)',
      'Ganti layar (KW)',
    ]);
    // Not summed, and not asked about one by one.
    // Nor does the page say the repair costs Rp 0 meanwhile.
    expect(page).toMatchObject({ pendingPrices: [], allAgreedTotal: null, money: null });
    const { id } = (await lines(h, ticketId))['Ganti layar (KW)'];
    const answer = await customerPriceAnswer(h.db as never, where, id, 'agree');
    expect(answer).toMatchObject({
      kind: 'write',
      type: REPAIR_OP.quoteChanged,
      payload: { lineId: id, amount: 450_000, fromProposal: true, customerAgreed: true },
    });
  });
});
