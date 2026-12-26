// Every pair of steps two offline phones can take on one servisan, from every situation it can be in
// (support/races.ts). The random walks in repair-flows.test.ts go further than two steps apart.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { MONEY_CONFLICT_KEY } from '../src/money/constants.js';
import type { DocumentMoney } from '../src/money/queries.js';
import {
  intake,
  paidHandover,
  type QueryRow,
  type RepairHarness,
} from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';
import { refundedTwice } from './support/refunded-twice.js';

const ticketOn = async (h: RepairHarness, ticketId: string): Promise<QueryRow> =>
  (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];

/** The price change waiting for an answer; there is nothing to answer when none waits. */
async function waitingLine(h: RepairHarness, ticketId: string): Promise<string> {
  const lines = (await ticketOn(h, ticketId)).quoteLines as { id: string; status: string }[];
  const line = lines.find((each) => each.status === 'proposed');
  if (line === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
  return line.id;
}

const part = (ticketId: string, amount: number) =>
  ({ ticketId, kind: 'part', description: 'LCD', amount, reason: 'Pecah' }) as const;

const STEPS: Readonly<Record<string, RaceStep<string>>> = {
  claim: { run: (h, ticketId) => h.run('claimTicket', { ticketId }, h.technicianId) },
  start: {
    sets: 'status',
    run: (h, ticketId) =>
      h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId),
  },
  'start as the second technician': {
    sets: 'status',
    run: (h, ticketId) =>
      h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technician2Id),
  },
  'wait for parts': {
    sets: 'status',
    run: (h, ticketId) => h.run('markWaitingForParts', { ticketId, note: 'LCD' }, h.technicianId),
  },
  finish: {
    run: (h, ticketId) =>
      h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId),
  },
  'assign the second technician': {
    run: (h, ticketId) =>
      h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId),
  },
  undo: {
    run: async (h, ticketId) => {
      const change = (await ticketOn(h, ticketId)).events.at(-1).kind;
      return h.run('undoChange', { ticketId, change }, h.technicianId);
    },
  },
  'raise the price': {
    run: (h, ticketId) =>
      h.run('changeQuote', { ...part(ticketId, 150_000), customerAgreed: true }, h.cashierId),
  },
  propose: {
    run: (h, ticketId) => h.run('proposeQuoteChange', part(ticketId, 70_000), h.technicianId),
  },
  agree: {
    run: async (h, ticketId) => {
      const lineId = await waitingLine(h, ticketId);
      return h.run('applyProposal', { ticketId, lineId, customerAgreed: true }, h.cashierId);
    },
  },
  decline: {
    run: async (h, ticketId) => {
      const lineId = await waitingLine(h, ticketId);
      return h.run('declineProposal', { ticketId, lineId, note: '' }, h.cashierId);
    },
  },
  'take a DP': {
    run: (h, ticketId) => h.run('recordDownPayment', { ticketId, amount: 100_000 }, h.cashierId),
  },
  'correct the DP': {
    run: (h, ticketId) =>
      h.run('correctDownPayment', { ticketId, amount: 60_000, reason: 'Salah' }, h.ownerId),
  },
  'hand over': {
    run: async (h, ticketId) =>
      h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
  },
  'hand over unpaid': {
    run: async (h, ticketId) => {
      const unpaid = { payments: [], unpaidReason: 'Nanti' };
      return h.run('returnDevice', (await paidHandover(h, ticketId, unpaid)) as never, h.ownerId);
    },
  },
  'take the handover back': {
    run: (h, ticketId) => h.run('undoHandover', { ticketId, reason: 'Salah' }, h.ownerId),
  },
  cancel: {
    run: (h, ticketId) =>
      h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 20_000 }, h.ownerId),
  },
  'change the fee': {
    run: (h, ticketId) =>
      h.run('changeCancelFee', { ticketId, fee: 30_000, reason: 'Salah' }, h.ownerId),
  },
  reopen: {
    run: (h, ticketId) => h.run('reopenCancelled', { ticketId, reason: 'Jadi' }, h.ownerId),
  },
  lost: {
    run: (h, ticketId) => h.run('markDeviceLost', { ticketId, reason: 'Hilang' }, h.ownerId),
  },
};

/** What a servisan and its bill come to, as the screens read them. */
async function standing(h: RepairHarness, ticketId: string) {
  const ticket = await ticketOn(h, ticketId);
  const money = (
    await h.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h.ownerId)
  ).rows[0] as DocumentMoney | undefined;
  const lines = ticket.quoteLines as { amount: number; status: string }[];
  return {
    outcome: ticket.outcome as string,
    location: ticket.location as string,
    technicianId: ticket.technicianId as string | null,
    ready: ticket.readyAt !== null,
    handedOver: ticket.returnedAt !== null,
    total: ticket.quoteTotal as number,
    lines: lines
      .filter((line) => line.status === 'intake' || line.status === 'applied')
      .reduce((sum, line) => sum + line.amount, 0),
    waiting: ticket.pendingProposals as number,
    fee: ticket.cancelFee as number | null,
    downPayment: ticket.downPayment as number | null,
    bill: (money?.charged ?? 0) - (money?.reduced ?? 0),
    paid: money?.paid ?? 0,
    refundedTwice: await refundedTwice(h, money),
    balance: money?.balance ?? 0,
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: amounts only matter by their sign. */
const situation = (s: Standing): string =>
  JSON.stringify([
    s.outcome,
    s.location,
    s.technicianId === null,
    s.handedOver,
    s.waiting > 0,
    s.downPayment === null,
    s.bill > 0,
    Math.sign(s.balance),
  ]);

/** What is wrong with a servisan however it came to be. */
function wrongWith(
  s: Standing,
  _before: Standing,
  _step: string,
  flagged: ReadonlySet<string>,
): string[] {
  const finished = s.outcome === 'repaired' || s.outcome === 'cancelled';
  return [
    s.location === 'returned' && !finished ? 'handed over unfinished' : '',
    s.location === 'returned' && s.outcome === 'repaired' && s.bill !== s.total
      ? `handed over for ${s.total}, billed ${s.bill}`
      : '',
    s.total !== s.lines ? `the price is ${s.total}, its lines ${s.lines}` : '',
    // Two refunds unheard of each other, or one of a payment cancelled unheard: the cash is gone.
    s.paid < 0 && !s.refundedTwice && !flagged.has(MONEY_CONFLICT_KEY.refundedTooMuch)
      ? 'more given back than came in'
      : '',
    s.outcome !== 'cancelled' && s.fee !== null ? 'a cancel fee without a cancel' : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline phones do to a servisan, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5001,
      start: async (h) =>
        ((await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string }).ticketId,
      steps: STEPS,
      standing,
      situation,
      wrongWith,
      tables: [
        'repair_tickets',
        'repair_quote_lines',
        'repair_ticket_photos',
        'repair_ticket_events',
        'money_entries',
      ],
    });
    expect(problems).toEqual([]);
    // Fewer means steps stopped working, and the races above no longer reach what they should.
    expect(situations).toBeGreaterThan(90);
  },
);
