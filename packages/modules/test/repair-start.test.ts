// Mulai's technician half (src/repair/start.ts, start-hooks.tsx): which servisan is the one to
// repair now, and what it says about why.
import { initI18n } from '@bolusi/i18n';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import repairEn from '../src/repair/i18n/en.json' with { type: 'json' };
import repairId from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { DAY_MS } from '../src/repair/flows.js';
import type { TicketSummaryRow } from '../src/repair/queries.js';
import { workNowFilter } from '../src/repair/start.js';
import { dueOf, startDevice } from '../src/repair/start-hooks.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function taken(h: RepairHarness, overrides: Record<string, unknown> = {}): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h, overrides), h.cashierId)) as {
    ticketId: string;
  };
  await h.run('claimTicket', { ticketId }, h.technicianId);
  return ticketId;
}

async function workNow(h: RepairHarness): Promise<TicketSummaryRow | undefined> {
  const page = await h.query(
    'listTickets',
    { filter: workNowFilter(h.technicianId), sort: 'queue.asc', limit: 1 },
    h.technicianId,
  );
  return (page.rows as readonly TicketSummaryRow[])[0];
}

describe('the servisan to repair now', () => {
  test('is the technician own first in the queue, a waiting customer before an older one', async () => {
    const h = await harness(7301);
    await taken(h);
    const waiting = await taken(h, { waiting: true });
    expect((await workNow(h))?.id).toBe(waiting);
  });

  test('never one nobody took, nor one that waits for a part', async () => {
    const h = await harness(7302);
    await h.run('openTicket', intake(h), h.cashierId);
    expect(await workNow(h)).toBeUndefined();
    const ticketId = await taken(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markWaitingForParts', { ticketId, note: 'LCD' }, h.technicianId);
    expect(await workNow(h)).toBeUndefined();
  });

  test('never one sent out to someone else, until it is back', async () => {
    const h = await harness(7303);
    const ticketId = await taken(h);
    await h.run('sendDeviceOut', { ticketId, to: 'Pak Budi', photo: h.photo(40) }, h.technicianId);
    expect(await workNow(h)).toBeUndefined();
    await h.run('takeDeviceBack', { ticketId, note: '' }, h.technicianId);
    expect((await workNow(h))?.id).toBe(ticketId);
  });
});

describe('why it comes first', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: repairId, en: repairEn });
  });

  const NOW = Date.UTC(2026, 11, 22, 3);
  const ticket = (over: Partial<TicketSummaryRow>): TicketSummaryRow =>
    ({
      outcome: 'received',
      location: 'in_store',
      waiting: false,
      createdAt: NOW - DAY_MS / 2,
      estimatedReadyAt: null,
      ...over,
    }) as TicketSummaryRow;

  test('a customer in the shop outranks lateness, and lateness the promised time', () => {
    const late = { createdAt: NOW - 9 * DAY_MS, estimatedReadyAt: NOW + 5 * DAY_MS };
    expect(dueOf(ticket({ ...late, waiting: true }), 3, NOW)?.text).toBe('Ditunggu di toko');
    expect(dueOf(ticket(late), 3, NOW)).toEqual({ kind: 'late', text: 'Terlambat 9 hari' });
  });

  test('a promise says when, stands out once passed, and nothing is said without one', () => {
    expect(dueOf(ticket({ estimatedReadyAt: NOW + 3 * DAY_MS }), 3, NOW)?.kind).toBe('promised');
    expect(dueOf(ticket({ estimatedReadyAt: NOW - 1 }), 3, NOW)?.kind).toBe('overdue');
    expect(dueOf(ticket({}), 3, NOW)).toBeNull();
  });

  test('a phone is named with its colour, and without gaps where one is unknown', () => {
    const device = { deviceBrand: 'Samsung', deviceModel: 'A12', deviceColor: '' };
    expect(startDevice(device)).toBe('Samsung A12');
    expect(startDevice({ ...device, deviceColor: 'Biru' })).toBe('Samsung A12 Biru');
  });
});
