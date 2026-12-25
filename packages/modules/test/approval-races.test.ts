// Every pair of steps two offline phones can take on one servisan with requests on it, from every
// situation it can be in (support/races.ts): one owner says yes while the other says no, the asker
// takes it back, or the servisan moves on. A decision stands only with its approval.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { runRaces, type RaceStep } from './support/races.js';
import { intake, type RepairHarness } from './support/repair-harness.js';

const CANCEL = 'repair.cancel';
const DISCOUNT = 'repair.discount';

async function requestsOn(h: RepairHarness, ticketId: string) {
  const { rows } = await h.approvalsQuery('approvalRequests', { targetId: ticketId }, h.ownerId);
  return rows as unknown as { id: string; kind: string; status: string }[];
}

/** The request of `kind` still waiting; there is nothing to answer when none is. */
async function waiting(h: RepairHarness, ticketId: string, kind: string): Promise<string> {
  const row = (await requestsOn(h, ticketId)).find(
    (one) => one.kind === kind && one.status === 'waiting',
  );
  if (row === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
  return row.id;
}

/** Asked once each, so the situations end; two phones may still ask at the same time. */
const ask = (kind: string, input: (ticketId: string) => Record<string, unknown>) => ({
  run: async (h: RepairHarness, ticketId: string) => {
    if ((await requestsOn(h, ticketId)).some((one) => one.kind === kind)) {
      throw new DomainError('VALIDATION_FAILED', {});
    }
    return h.approvals(
      'requestApproval',
      { kind, input: input(ticketId), reason: 'Pelanggan minta' },
      h.cashierId,
    );
  },
});

const answer = (
  command: 'approveRequest' | 'rejectRequest' | 'withdrawRequest',
  kind: string,
  by: (h: RepairHarness) => string,
) => ({
  run: async (h: RepairHarness, ticketId: string) =>
    h.approvals(command, { requestId: await waiting(h, ticketId, kind) }, by(h)),
});

const STEPS: Readonly<Record<string, RaceStep<string>>> = {
  'ask the cancel': ask(CANCEL, (ticketId) => ({ ticketId, reason: 'Batal', fee: 5_000 })),
  'ask the discount': ask(DISCOUNT, (ticketId) => ({
    ticketId,
    kind: 'discount',
    description: 'Diskon langganan',
    amount: -20_000,
    reason: 'Langganan',
    customerAgreed: true,
  })),
  'approve the cancel': answer('approveRequest', CANCEL, (h) => h.ownerId),
  'reject the cancel': answer('rejectRequest', CANCEL, (h) => h.storeOwnerId),
  'approve the discount': answer('approveRequest', DISCOUNT, (h) => h.ownerId),
  'reject the discount': answer('rejectRequest', DISCOUNT, (h) => h.storeOwnerId),
  'take the discount back': answer('withdrawRequest', DISCOUNT, (h) => h.cashierId),
  'send it out': {
    run: (h, ticketId) =>
      h.run('sendDeviceOut', { ticketId, to: 'Pak Budi', photo: h.photo(40) }, h.cashierId),
  },
};

async function standing(h: RepairHarness, ticketId: string) {
  const ticket = (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];
  const requests = await requestsOn(h, ticketId);
  const lines = ticket.quoteLines as { id: string; amount: number }[];
  return {
    outcome: ticket.outcome as string,
    out: ticket.outAt !== null,
    /** Each request with whether its decision was made. */
    requests: requests
      .map(({ id, kind, status }) => ({
        kind,
        status,
        made:
          kind === CANCEL
            ? ticket.outcome === 'cancelled'
            : lines.some((line) => line.id === id && line.amount === -20_000),
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

test('an approval and its decision stand or fall together, whatever another owner did', async () => {
  const { situations, problems } = await runRaces<string, Standing>({
    seed: 9700,
    start: async (h) =>
      ((await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string }).ticketId,
    steps: STEPS,
    standing,
    situation: (now) => JSON.stringify(now),
    // The cancel is only ever made by its approval here, and one approved request makes it.
    wrongWith: ({ outcome, requests }) => [
      ...requests
        .filter(({ kind, status, made }) => kind === DISCOUNT && made !== (status === 'approved'))
        .map(({ status, made }) => `the discount is ${status}, its line made: ${String(made)}`),
      ...((outcome === 'cancelled') !==
      requests.some(({ kind, status }) => kind === CANCEL && status === 'approved')
        ? [`the servisan is ${outcome} with ${JSON.stringify(requests)}`]
        : []),
    ],
    tables: ['approval_requests', 'repair_tickets', 'repair_quote_lines'],
  });
  expect(problems).toEqual([]);
  expect(situations).toBeGreaterThan(10);
}, 600_000);
