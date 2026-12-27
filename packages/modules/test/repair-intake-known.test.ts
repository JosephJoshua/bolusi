// What intake says it already knows (intake-known.tsx): the phone still in the store under another
// servisan, the customer's open booking, and a customer registered under the very name typed.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import type { BookingRow } from '../src/repair/bookings.queries.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { emptyIntakeDraft, type IntakeDraft } from '../src/repair/flows.js';
import {
  knownPhone,
  sameNamed,
  stillHere,
  withBooking,
  withoutBooking,
} from '../src/repair/intake-known.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import type { CustomerRow, TicketSummaryRow } from '../src/repair/queries.js';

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

const IMEI = '356789104455660';

async function here(h: RepairHarness, imei = IMEI, ticketId?: string) {
  const { rows } = await h.query('searchTickets', { text: imei }, h.cashierId);
  return stillHere(rows as readonly TicketSummaryRow[], imei, ticketId);
}

test('a phone still in the store is known by its IMEI, until it goes home', async () => {
  const h = await harness(6901);
  expect(await here(h)).toBeNull();
  const { ticketId, ticketNumber } = (await h.run('openTicket', intake(h), h.cashierId)) as {
    ticketId: string;
    ticketNumber: string;
  };
  expect((await here(h))?.ticketNumber).toBe(ticketNumber);
  // A kept draft of that very servisan is not warned about itself, nor another phone about this one.
  expect(await here(h, IMEI, ticketId)).toBeNull();
  expect(await here(h, '490154203237518')).toBeNull();

  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
  // Finished but not collected, it is in the store all the same.
  expect((await here(h))?.id).toBe(ticketId);
  await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
  expect(await here(h)).toBeNull();

  // Home again, the next intake still hears it was here; a claim, of that servisan already, does not.
  const found = (await h.query('searchTickets', { text: IMEI }, h.cashierId))
    .rows as readonly TicketSummaryRow[];
  expect(knownPhone(found, IMEI, undefined, false)).toMatchObject({ ticketId, tone: 'info' });
  expect(knownPhone(found, IMEI, undefined, true)).toBeNull();
  expect(knownPhone(found, '490154203237518', undefined, false)).toBeNull();
});

const booking: BookingRow = {
  id: 'b-1',
  customerName: 'Yohana Wenda',
  customerPhone: '081344556601',
  deviceBrand: 'Samsung',
  deviceModel: 'Galaxy A14',
  repairTypes: [{ item: 'screen', label: null }],
  problem: 'Layar retak',
  at: 0,
  madeAt: 0,
  madeByName: null,
  requestedAt: null,
  requestedSlotAt: null,
  proposedAt: null,
  proposedByName: null,
  confirmedAt: null,
  confirmedByName: null,
  remindedAt: null,
  remindedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  arrivedAt: null,
  ticketId: null,
  ticketNumber: null,
  part: null,
};

describe('a booking used for an intake already begun', () => {
  test('fills in what nobody typed yet, and is the booking the phone came for', () => {
    const empty = emptyIntakeDraft();
    const draft: IntakeDraft = {
      ...empty,
      customer: { kind: 'new', name: '', phone: '0813-4455-6601' },
      device: { ...empty.device, color: 'Hitam' },
    };
    expect(withBooking(draft, booking, null)).toMatchObject({
      bookingId: 'b-1',
      customer: { kind: 'new', name: 'Yohana Wenda', phone: '0813-4455-6601' },
      device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam' },
      complaint: 'Layar retak',
      repairTypes: ['screen'],
    });
  });

  test('never writes over what the counter typed', () => {
    const empty = emptyIntakeDraft();
    const draft: IntakeDraft = {
      ...empty,
      customer: { kind: 'existing', customerId: 'c-1', name: 'Yohana W', phone: '081344556601' },
      device: { ...empty.device, model: 'Redmi 12' },
      complaint: 'Tidak bisa mengisi daya',
      repairTypes: ['charging'],
      downPayment: '50000',
    };
    expect(withBooking(draft, booking, null)).toEqual({ ...draft, bookingId: 'b-1' });
  });

  test('taken off again, it leaves with what it filled in and nothing the counter typed', () => {
    const empty = emptyIntakeDraft();
    const draft: IntakeDraft = {
      ...empty,
      customer: { kind: 'new', name: 'Yohana', phone: '0813-4455-6601' },
      device: { ...empty.device, color: 'Hitam' },
    };
    const used = withBooking(draft, booking, null);
    expect(withoutBooking(used, booking, null)).toEqual(draft);
    const retyped = { ...used, complaint: 'Tidak bisa mengisi daya', repairTypes: ['charging'] };
    expect(withoutBooking(retyped, booking, null)).toEqual({
      ...draft,
      complaint: 'Tidak bisa mengisi daya',
      repairTypes: ['charging'],
    });
  });
});

test('a customer of the very name typed is asked about, unless saving takes them anyway', () => {
  const row = (id: string, name: string, phone: string | null, joined: object[] = []) =>
    ({ id, name, phone, createdAt: 0, joined }) as unknown as CustomerRow;
  const rows = [
    row('same-number', 'Budi Santoso', '081211112222'),
    row('other-number', 'budi  santoso', '081299998888'),
    row('no-number', 'Budi Santoso', null),
    row('longer', 'Budi Santoso Jaya', null),
    row('joined', 'Pak Budi', '081233334444', [{ name: 'Budi Santoso', phone: null }]),
  ];
  const ids = (typed: { name: string; phone: string }) => sameNamed(rows, typed).map((r) => r.id);
  expect(ids({ name: ' Budi Santoso ', phone: '0812-1111-2222' })).toEqual([
    'other-number',
    'no-number',
    'joined',
  ]);
  expect(ids({ name: 'Budi Santoso', phone: '' })).toContain('same-number');
  expect(ids({ name: 'Budi', phone: '' })).toEqual([]);
});
