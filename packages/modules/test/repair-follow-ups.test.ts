// Follow-ups after pickup, through the real runtime: a customer is told a few days before the
// repair's warranty ends, and asked how the phone is doing three months after pickup. A tap on
// WhatsApp records it and the servisan leaves Pelanggan's "Perlu dihubungi" list; one not sent within
// two weeks is let go. Only phones that went home repaired, never a warranty claim.
import { afterEach, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { REPAIR_OP } from '../src/repair/constants.js';
import { followUpMessage, followUpReason, type FollowUpRow } from '../src/repair/follow-ups.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const DAY = 86_400_000;

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

/** A screen repair (30 days' warranty) taken home today; returns its ticket. */
async function wentHome(
  h: RepairHarness,
  n: number,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, { repairTypes: ['screen'], ...overrides }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(n)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(n + 1)] }, h.technicianId);
  await h.run('returnDevice', await paidHandover(h, ticketId, {}, [n + 2, n + 3]), h.cashierId);
  return ticketId;
}

async function due(h: RepairHarness): Promise<readonly FollowUpRow[]> {
  return (await h.query('listFollowUps', { now: h.now() }, h.cashierId))
    .rows as readonly FollowUpRow[];
}

const kinds = async (h: RepairHarness) =>
  (await due(h)).map((row) => `${row.kind}:${row.ticketId}`);

describe('follow-ups after pickup', () => {
  test('the warranty notice comes 3 days before it ends; a tap takes it off the list', async () => {
    const h = await harness(7601);
    const ticketId = await wentHome(h, 1);
    expect(await kinds(h)).toEqual([]);

    h.advance(26 * DAY);
    expect(await kinds(h)).toEqual([]);
    h.advance(1 * DAY);
    const [row] = await due(h);
    expect(row).toMatchObject({
      ticketId,
      kind: 'warranty',
      customerName: 'Yohanis Wenda',
      device: 'Samsung Galaxy A14',
    });
    expect(row!.warrantyEnds).not.toBeNull();

    await h.run('recordReminder', { ticketId, about: 'warranty' }, h.cashierId);
    expect(await kinds(h)).toEqual([]);
    // Each kind once per servisan.
    await expect(
      h.run('recordReminder', { ticketId, about: 'warranty' }, h.cashierId),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  test('the check-in comes 90 days after pickup and is let go two weeks later', async () => {
    const h = await harness(7602);
    const ticketId = await wentHome(h, 1);
    // The warranty notice was sent in time, so only the check-in is left.
    h.advance(27 * DAY);
    await h.run('recordReminder', { ticketId, about: 'warranty' }, h.cashierId);

    h.advance(62 * DAY);
    expect(await kinds(h)).toEqual([]);
    h.advance(1 * DAY);
    expect(await kinds(h)).toEqual([`checkIn:${ticketId}`]);
    h.advance(13 * DAY);
    expect(await kinds(h)).toEqual([`checkIn:${ticketId}`]);
    h.advance(1 * DAY);
    expect(await kinds(h)).toEqual([]);
  });

  test('a warranty that ended unsent is let go; no warranty, no notice', async () => {
    const h = await harness(7603);
    const screen = await wentHome(h, 1);
    const none = await wentHome(h, 11, { repairTypes: [] });
    h.advance(27 * DAY);
    expect(await kinds(h)).toEqual([`warranty:${screen}`]);
    h.advance(4 * DAY);
    expect(await kinds(h)).toEqual([]);
    h.advance(59 * DAY);
    expect((await kinds(h)).sort()).toEqual([`checkIn:${none}`, `checkIn:${screen}`].sort());
  });

  test('only phones that went home repaired, with a number, are followed up', async () => {
    const h = await harness(7604);
    const { ticketId: inStore } = (await h.run(
      'openTicket',
      intake(h, { repairTypes: ['screen'] }),
      h.cashierId,
    )) as { ticketId: string };
    await wentHome(h, 1, { customer: { name: 'Tanpa Nomor', phone: null } });
    h.advance(27 * DAY);
    expect(await kinds(h)).toEqual([]);
    await expect(
      h.run('recordReminder', { ticketId: inStore, about: 'warranty' }, h.cashierId),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  test('a phone that came back under its warranty is left to its claim', async () => {
    const h = await harness(7609);
    const ticketId = await wentHome(h, 1);
    h.advance(27 * DAY);
    const [row] = await due(h);
    expect(row?.ticketId).toBe(ticketId);
    await h.run(
      'openTicket',
      intake(h, {
        customer: { customerId: row!.customerId },
        claimOf: ticketId,
        quoteLines: [{ kind: 'labour', description: 'Klaim garansi', amount: 0 }],
      }),
      h.ownerId,
    );
    expect(await kinds(h)).toEqual([]);
  });

  test('a technician has no list: following up is the counter’s', async () => {
    const h = await harness(7605);
    await wentHome(h, 1);
    await expect(h.query('listFollowUps', { now: h.now() }, h.technicianId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  test('the history names the follow-up', async () => {
    const h = await harness(7606);
    const ticketId = await wentHome(h, 1);
    h.advance(90 * DAY);
    await h.run('recordReminder', { ticketId, about: 'checkIn' }, h.cashierId);
    const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as {
      events: { kind: string }[];
    };
    expect(ticket.events.map((e) => e.kind)).toContain(REPAIR_OP.checkInAsked);
  });
});

describe('the message', () => {
  test('names the warranty end, or how long it has been, and the servisan', () => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    const row: FollowUpRow = {
      ticketId: 't1',
      kind: 'warranty',
      customerId: 'c1',
      customerName: 'Yakob Tabuni',
      customerPhone: '0812-7788-9900',
      ticketNumber: 'K7Q-0005',
      device: 'Xiaomi Redmi Note 12',
      returnedAt: Date.UTC(2026, 10, 18, 3),
      warrantyEnds: Date.UTC(2026, 11, 18, 3),
    };
    expect(followUpReason(row, Date.UTC(2026, 11, 16, 3))).toBe('Garansi berakhir 2 hari lagi');
    expect(followUpReason(row, Date.UTC(2026, 11, 17, 3))).toBe('Garansi berakhir besok');
    expect(followUpReason(row, Date.UTC(2026, 11, 18, 1))).toBe('Garansi berakhir hari ini');
    expect(followUpMessage(row, 'Bolusi Cell Sorong')).toBe(
      [
        'Halo Yakob, garansi servisan HP Xiaomi Redmi Note 12 di Bolusi Cell Sorong berakhir 18/12/2026.',
        'No. servisan: K7Q-0005',
        'Jika masih ada keluhan pada HP, silakan datang ke toko sebelum tanggal tersebut.',
        'Terima kasih.',
      ].join('\n'),
    );
    const checkIn = { ...row, kind: 'checkIn' as const, warrantyEnds: null };
    expect(followUpReason(checkIn, Date.UTC(2026, 11, 16, 3))).toBe('Sudah 3 bulan sejak servis');
    expect(followUpMessage(checkIn, null).split('\n')[0]).toBe(
      'Halo Yakob, sudah 3 bulan sejak HP Xiaomi Redmi Note 12 diperbaiki.',
    );
  });
});

test('a customer recorded twice is written to under the record kept', async () => {
  const h = await harness(7631);
  await wentHome(h, 1);
  h.advance(27 * DAY);
  const [before] = await due(h);
  const { customerId: into } = (await h.run(
    'registerCustomer',
    { name: 'Ibu Ana Wanma', phone: null },
    h.cashierId,
  )) as { customerId: string };
  await h.run('joinCustomers', { customerId: before!.customerId, into }, h.ownerId);
  const [row] = await due(h);
  // The record kept has no number, so theirs is the one on the other.
  expect(row).toMatchObject({
    customerName: 'Ibu Ana Wanma',
    customerPhone: before!.customerPhone,
  });
  expect(followUpMessage(row!, null)).toContain('Ibu Ana,');
});
