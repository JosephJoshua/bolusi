// A mistyped price put right on its own line (Koreksi harga, owner decision 2026-12-27): the total
// and the bill follow the right price, the history keeps the old one, and a lower price goes by the
// discount's permission and limit, so it is no way around them.
import { sql } from 'kysely';
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { REPAIR_OP } from '../src/repair/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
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

async function harness(seed: number, shared?: Parameters<typeof openRepairHarness>[1]) {
  const h = await openRepairHarness(seed, shared);
  open.push(h);
  return h;
}

/** A store with one servisan of a 3.500.000 part, typed one zero too many, and 100.000 labour. */
async function mistyped(seed: number, overrides: Record<string, unknown> = {}) {
  const h = await harness(seed);
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, {
      quoteLines: [
        { kind: 'part', description: 'LCD A14', amount: 3_500_000 },
        { kind: 'labour', description: 'Pasang LCD', amount: 100_000 },
      ],
      ...overrides,
    }),
    h.cashierId,
  )) as { ticketId: string };
  return { h, ticketId };
}

async function ticketOf(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
}

async function lineOf(h: RepairHarness, ticketId: string, description: string) {
  return (await ticketOf(h, ticketId)).quoteLines.find(
    (line: { description: string }) => line.description === description,
  );
}

async function correction(
  h: RepairHarness,
  ticketId: string,
  amount: number,
  { description = 'LCD A14', ...over }: Record<string, unknown> = {},
) {
  const line = await lineOf(h, ticketId, String(description));
  return {
    ticketId,
    lineId: line.id,
    was: line.amount,
    amount,
    reason: 'Salah ketik',
    customerAgreed: amount > line.amount,
    ...over,
  };
}

async function refused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but it was saved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).toContain(reason);
}

describe('what a correction leaves', () => {
  test('the line and the total read right, and the history keeps the old price and who changed it', async () => {
    const { h, ticketId } = await mistyped(7101);
    await h.run('correctPrice', await correction(h, ticketId, 350_000), h.storeOwnerId);

    const ticket = await ticketOf(h, ticketId);
    expect(ticket.quoteTotal).toBe(450_000);
    expect(ticket.quoteLines).toHaveLength(2);
    expect(await lineOf(h, ticketId, 'LCD A14')).toMatchObject({
      kind: 'part',
      amount: 350_000,
      typedAmount: 3_500_000,
      loweredBy: 3_150_000,
    });
    const event = ticket.events.find(
      (one: { kind: string }) => one.kind === REPAIR_OP.quoteCorrected,
    );
    expect(event).toMatchObject({
      actorId: h.storeOwnerId,
      detail: { description: 'LCD A14', was: 3_500_000, amount: 350_000, reason: 'Salah ketik' },
    });
  });

  test('the customer is billed the right price, with no discount on it', async () => {
    const { h, ticketId } = await mistyped(7102);
    await h.run('correctPrice', await correction(h, ticketId, 350_000), h.storeOwnerId);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(30)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(31)] }, h.technicianId);
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    const bill = (
      await h.moneyQuery('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId }, h.ownerId)
    ).rows[0];
    expect(bill).toMatchObject({ charged: 450_000, reduced: 0, balance: 0 });
  });

  test('a price put right twice remembers the first, and every lowering', async () => {
    const { h, ticketId } = await mistyped(7103);
    for (const amount of [350_000, 400_000, 380_000])
      await h.run('correctPrice', await correction(h, ticketId, amount), h.ownerId);
    expect(await lineOf(h, ticketId, 'LCD A14')).toMatchObject({
      amount: 380_000,
      typedAmount: 3_500_000,
      loweredBy: 3_170_000,
    });
  });

  test('a price may come down to nothing, never below, nor stay the same', async () => {
    const { h, ticketId } = await mistyped(7104);
    await refused(
      h.run('correctPrice', await correction(h, ticketId, 3_500_000), h.ownerId),
      'nothingChanged',
    );
    await refused(
      h.run('correctPrice', await correction(h, ticketId, -1), h.ownerId),
      'VALIDATION',
    );
    await h.run('correctPrice', await correction(h, ticketId, 0), h.ownerId);
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(100_000);
    // A nothing typed by mistake is put right too.
    await h.run('correctPrice', await correction(h, ticketId, 350_000), h.ownerId);
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(450_000);
  });
});

describe('who may put a price right', () => {
  test('lowering is a discount: not the counter, a manager only within their limit', async () => {
    const { h, ticketId } = await mistyped(7111);
    const labour = (amount: number) =>
      correction(h, ticketId, amount, { description: 'Pasang LCD' });
    await refused(h.run('correctPrice', await labour(90_000), h.cashierId), 'discountOwnerOnly');
    // The manager's limit is 50.000 a servisan, however it is taken: two corrections and a discount.
    await refused(h.run('correctPrice', await labour(49_999), h.managerId), 'overLimit');
    await h.run('correctPrice', await labour(70_000), h.managerId);
    await refused(h.run('correctPrice', await labour(49_999), h.managerId), 'overLimit');
    // Raising it again gives nothing back.
    await h.run('correctPrice', await labour(100_000), h.managerId);
    await refused(h.run('correctPrice', await labour(79_999), h.managerId), 'overLimit');
    const discount = (amount: number) => ({
      ticketId,
      kind: 'discount',
      description: 'Potongan',
      amount: -amount,
      reason: 'Langganan',
      customerAgreed: true,
    });
    await refused(h.run('changeQuote', discount(20_001), h.managerId), 'overLimit');
    await h.run('changeQuote', discount(20_000), h.managerId);
  });

  test('a correction signed under the id of a price line still counts every drop before it', async () => {
    const { h, ticketId } = await mistyped(7116);
    await h.run(
      'correctPrice',
      await correction(h, ticketId, 60_000, { description: 'Pasang LCD' }),
      h.managerId,
    );
    await h.run('correctPrice', await correction(h, ticketId, 3_490_000), h.managerId);
    const signed = (await h.ownOps()).at(-1)!;
    const again = {
      ...signed,
      payload: { ...(signed.payload as object), was: 3_490_000, amount: 3_480_000 },
    };
    const within = (_user: string, _permission: string, amount: number) =>
      Promise.resolve(amount <= 50_000);
    const labour = await lineOf(h, ticketId, 'Pasang LCD');
    for (const id of [signed.id, labour.id])
      await refused(h.checkRule({ ...again, id }, within), 'overLimit');
  });

  test('raising needs the customer’s yes; a technician only proposes', async () => {
    const { h, ticketId } = await mistyped(7112);
    await refused(
      h.run(
        'correctPrice',
        await correction(h, ticketId, 3_600_000, { customerAgreed: false }),
        h.cashierId,
      ),
      'customerAgreementMismatch',
    );
    await refused(
      h.run('correctPrice', await correction(h, ticketId, 3_600_000), h.technicianId),
      'PERMISSION_DENIED',
    );
    await h.run('correctPrice', await correction(h, ticketId, 3_600_000), h.cashierId);
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(3_700_000);
  });

  test('the counter asks, and the owner’s yes puts it right as the owner’s', async () => {
    const { h, ticketId } = await mistyped(7113);
    const input = await correction(h, ticketId, 350_000);
    const { requestId } = (await h.approvals(
      'requestApproval',
      { kind: 'repair.correctPrice', input, reason: 'Salah ketik' },
      h.cashierId,
    )) as { requestId: string };
    const waiting = (
      await h.approvalsQuery('approvalRequest', { requestId, now: h.now() }, h.managerId)
    ).rows[0];
    expect(waiting).toMatchObject({
      amount: 3_150_000,
      subject: { line: 'LCD A14', total: 3_600_000 },
    });
    await refused(h.approvals('approveRequest', { requestId }, h.managerId), 'overLimit');
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(3_600_000);
    await h.approvals('approveRequest', { requestId }, h.storeOwnerId);
    const ticket = await ticketOf(h, ticketId);
    expect(ticket.quoteTotal).toBe(450_000);
    expect(
      ticket.events.find((one: { kind: string }) => one.kind === REPAIR_OP.quoteCorrected).actorId,
    ).toBe(h.storeOwnerId);
  });

  test('a request closes once another correction moved the price, even back to the same total', async () => {
    const { h, ticketId } = await mistyped(7114);
    const { requestId } = (await h.approvals(
      'requestApproval',
      {
        kind: 'repair.correctPrice',
        input: await correction(h, ticketId, 350_000),
        reason: 'Salah ketik',
      },
      h.cashierId,
    )) as { requestId: string };
    await h.run('correctPrice', await correction(h, ticketId, 3_600_000), h.cashierId);
    await h.run('correctPrice', await correction(h, ticketId, 3_500_000), h.ownerId);
    await refused(h.approvals('approveRequest', { requestId }, h.ownerId), 'approvals.refusal');
  });

  test('once the phone went home its price stands', async () => {
    const { h, ticketId } = await mistyped(7115);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(30)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(31)] }, h.technicianId);
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    expect((await ticketOf(h, ticketId)).location).toBe('returned');
    await refused(
      h.run('correctPrice', await correction(h, ticketId, 350_000), h.ownerId),
      'INVALID_TRANSITION',
    );
  });
});

describe('what cannot be put right', () => {
  test('a price another device changed since, a discount, or a price not agreed yet', async () => {
    const { h, ticketId } = await mistyped(7121);
    await refused(
      h.run('correctPrice', await correction(h, ticketId, 350_000, { was: 3_400_000 }), h.ownerId),
      'priceCorrectedSince',
    );
    const line = (kind: string, amount: number, customerAgreed: boolean) => ({
      ticketId,
      kind,
      description: kind,
      amount,
      reason: 'Uji',
      customerAgreed,
    });
    await h.run('changeQuote', line('discount', -20_000, true), h.ownerId);
    await h.run('changeQuote', line('labour', 60_000, false), h.cashierId);
    for (const description of ['discount', 'labour'])
      await refused(
        h.run('correctPrice', await correction(h, ticketId, 10_000, { description }), h.ownerId),
        'priceNotCorrectable',
      );
  });

  test('a line of another servisan, or of another store', async () => {
    const { h, ticketId } = await mistyped(7122);
    const other = (await h.run(
      'openTicket',
      intake(h, { customer: { name: 'Yakob Wenda', phone: '081299990000' } }),
      h.cashierId,
    )) as { ticketId: string };
    const input = await correction(h, ticketId, 350_000);
    await refused(
      h.run('correctPrice', { ...input, ticketId: other.ticketId }, h.ownerId),
      'NOT_FOUND',
    );
    const elsewhere = await harness(7123);
    await refused(elsewhere.run('correctPrice', input, elsewhere.ownerId), 'NOT_FOUND');
    expect((await ticketOf(h, ticketId)).quoteTotal).toBe(3_600_000);
  });
});

test('corrections fold to what the server judged, whatever order they and their line arrive in', async () => {
  const { h, ticketId } = await mistyped(7131);
  // A price proposed, agreed and then put right twice.
  const { lineId } = (await h.run(
    'proposeQuoteChange',
    { ticketId, kind: 'part', description: 'Baterai', amount: 1_500_000, reason: 'Kembung' },
    h.technicianId,
  )) as { lineId: string };
  await h.run('applyProposal', { ticketId, lineId, customerAgreed: true }, h.cashierId);
  await h.run(
    'correctPrice',
    await correction(h, ticketId, 150_000, { description: 'Baterai' }),
    h.ownerId,
  );
  await h.run(
    'correctPrice',
    await correction(h, ticketId, 160_000, { description: 'Baterai' }),
    h.ownerId,
  );
  await h.run('correctPrice', await correction(h, ticketId, 350_000), h.ownerId);
  const ops = await h.ownOps();
  const dump = async (one: RepairHarness) =>
    (
      await sql<Record<string, unknown>>`
        SELECT id, amount, typed_amount, lowered_by, status FROM repair_quote_lines ORDER BY id
      `.execute(one.db)
    ).rows;
  const orders = [
    [...ops],
    [...ops].reverse(),
    // The corrections first, then what they correct.
    [...ops].sort(
      (a, b) =>
        Number(b.type === REPAIR_OP.quoteCorrected) - Number(a.type === REPAIR_OP.quoteCorrected),
    ),
  ];
  const [seeds, shared] = [
    [7132, 7133, 7134],
    { tenantId: h.tenantId, storeId: h.storeId, users: [h.cashierId, h.technicianId, h.ownerId] },
  ];
  for (const [i, order] of orders.entries()) {
    const other = await harness(seeds[i]!, shared);
    let seq = 1;
    for (const op of order) await other.deliverPulled(op, seq++);
    expect(await dump(other), `order ${String(i)}`).toStrictEqual(await dump(h));
    expect((await ticketOf(other, ticketId)).quoteTotal).toBe(610_000);
  }
});
