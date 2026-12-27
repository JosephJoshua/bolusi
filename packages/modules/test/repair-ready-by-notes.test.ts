// The day a phone is promised for, moved; notes staff leave for each other; who collected a phone
// when not its customer; and the screen lock, which nobody reads once the phone went home.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { REPAIR_OP } from '../src/repair/constants.js';
import { customerMessageUrl } from '../src/repair/customer-message.js';
import { collectedBy, repairAbilities, ticketActions } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { historyEntry } from '../src/repair/labels.js';
import type { TicketDetailRow, TicketEventRow } from '../src/repair/queries.js';
import { ticketNotes } from '../src/repair/ticket-view.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const DAY = 86_400_000;

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function received(seed: number, overrides: Record<string, unknown> = {}) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { ticketId } = (await h.run('openTicket', intake(h, overrides), h.cashierId)) as {
    ticketId: string;
  };
  return { h, ticketId };
}

const read = async (h: RepairHarness, ticketId: string): Promise<TicketDetailRow> =>
  (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0];

async function repair(h: RepairHarness, ticketId: string): Promise<void> {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
}

async function refused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but it was saved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).toContain(reason);
}

const entry = (row: TicketDetailRow, kind: string) =>
  historyEntry(row.events.filter((event: TicketEventRow) => event.kind === kind).at(-1)!);

describe('the promised day', () => {
  test('is moved by the counter, stays in the history, and is what the customer is told', async () => {
    const { h, ticketId } = await received(7301);
    const at = h.now() + 7 * DAY;
    await h.run('changeReadyBy', { ticketId, estimatedReadyAt: at }, h.cashierId);
    const row = await read(h, ticketId);
    expect(row.estimatedReadyAt).toBe(at);
    expect(entry(row, REPAIR_OP.readyByChanged).title).toBe('Estimasi selesai diubah');
    expect(entry(row, REPAIR_OP.readyByChanged).detail).toMatch(/\d/);
    const text = (ticket: TicketDetailRow) =>
      decodeURIComponent(customerMessageUrl('readyBy', ticket, 'Toko')!);
    expect(text(row)).toContain('diperkirakan selesai');
    // Nobody can say yet.
    await h.run('changeReadyBy', { ticketId, estimatedReadyAt: null }, h.cashierId);
    const unknown = await read(h, ticketId);
    expect(unknown.estimatedReadyAt).toBeNull();
    expect(entry(unknown, REPAIR_OP.readyByChanged).detail).toBe('Belum pasti');
    expect(text(unknown)).toContain('masih kami kerjakan');
  });

  test('is not the technician’s to move, nor anyone’s once the phone is finished', async () => {
    const { h, ticketId } = await received(7302);
    const at = h.now() + 7 * DAY;
    await refused(
      h.run('changeReadyBy', { ticketId, estimatedReadyAt: at }, h.technicianId),
      'PERMISSION_DENIED',
    );
    await h.run('changeReadyBy', { ticketId, estimatedReadyAt: at }, h.cashierId);
    await refused(
      h.run('changeReadyBy', { ticketId, estimatedReadyAt: at }, h.cashierId),
      'nothingChanged',
    );
    await repair(h, ticketId);
    await refused(
      h.run('changeReadyBy', { ticketId, estimatedReadyAt: at + DAY }, h.cashierId),
      'repaired',
    );
    const can = repairAbilities(() => true);
    expect(ticketActions(await read(h, ticketId), can, h.cashierId)).not.toContain('changeReadyBy');
  });
});

describe('notes', () => {
  test('are written by the counter and the technicians, the newest first', async () => {
    const { h, ticketId } = await received(7303);
    await h.run('addNote', { ticketId, note: 'Baut kanan bawah hilang' }, h.technicianId);
    h.advance(60_000);
    await h.run('addNote', { ticketId, note: 'Telepon sore saja' }, h.cashierId);
    const row = await read(h, ticketId);
    expect(ticketNotes(row).map((note) => note.text)).toEqual([
      'Telepon sore saja',
      'Baut kanan bawah hilang',
    ]);
    await refused(h.run('addNote', { ticketId, note: '  ' }, h.cashierId), 'VALIDATION_FAILED');
    await refused(h.run('addNote', { ticketId, note: 'x' }, h.zeroUserId), 'PERMISSION_DENIED');
  });

  test('stop once the phone went home', async () => {
    const { h, ticketId } = await received(7304);
    await repair(h, ticketId);
    await h.run('addNote', { ticketId, note: 'Siap diambil' }, h.cashierId);
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    await refused(h.run('addNote', { ticketId, note: 'x' }, h.cashierId), 'returned');
  });
});

describe('the handover', () => {
  test('names who took the phone when it was not the customer, until it is taken back', async () => {
    const { h, ticketId } = await received(7305);
    await repair(h, ticketId);
    const handover = await paidHandover(h, ticketId);
    await h.run('returnDevice', { ...handover, collectedBy: ' Maria (adik) ' }, h.cashierId);
    const home = await read(h, ticketId);
    expect(collectedBy(home)).toBe('Maria (adik)');
    expect(entry(home, REPAIR_OP.deviceReturned).detail).toContain('Diambil oleh Maria (adik)');
    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.ownerId);
    expect(collectedBy(await read(h, ticketId))).toBeNull();
    // The customer comes for it after all.
    await h.run('returnDevice', { ...handover, payments: [] }, h.cashierId);
    expect(collectedBy(await read(h, ticketId))).toBeNull();
  });

  test('puts the screen lock out of sight, and taking it back shows it again', async () => {
    const { h, ticketId } = await received(7306, {
      device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', passcode: 'pin:1234' },
    });
    expect((await read(h, ticketId)).devicePasscode).toBe('pin:1234');
    await repair(h, ticketId);
    await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
    expect((await read(h, ticketId)).devicePasscode).toBeNull();
    await h.run('undoHandover', { ticketId, reason: 'Salah servisan' }, h.ownerId);
    expect((await read(h, ticketId)).devicePasscode).toBe('pin:1234');
  });
});
