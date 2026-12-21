// A part taken in another Kualitas than the customer agreed to (Joseph, 2026-11-28): the take is
// never blocked, the servisan shows in Perlu dicek until the part goes back or an owner or Manajer
// marks it checked, and a later take flags it again.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { readWrongGrades } from '../src/repair/attention.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { wrongPartText } from '../src/repair/part-grade-notice.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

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

const LCD = {
  name: 'LCD',
  isPart: true,
  fields: [
    { id: 'q', label: 'Kualitas', kind: 'one', options: ['Original', 'OEM', 'KW'] },
    { id: 't', label: 'Tipe', kind: 'one', options: [] },
  ],
  nameFormat: 'LCD {Tipe} {Kualitas}',
} as const;

interface Servisan {
  readonly ticketId: string;
  readonly use: { kind: 'repair_ticket'; id: string; label: string };
}

/** A servisan for a new screen at the default grade (Original), being worked on. */
async function inWork(
  h: RepairHarness,
  overrides: Record<string, unknown> = {},
): Promise<Servisan> {
  const { ticketId, ticketNumber } = (await h.run(
    'openTicket',
    { ...intake(h), repairTypes: ['screen'], ...overrides },
    h.cashierId,
  )) as { ticketId: string; ticketNumber: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  return { ticketId, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } };
}

async function lcd(h: RepairHarness, grade: string | null): Promise<string> {
  const categoryId = (
    (await h.runInventory('addCategory', LCD, h.ownerId)) as { categoryId: string }
  ).categoryId;
  const { itemId } = (await h.runInventory(
    'addItem',
    {
      nameAuto: true,
      categoryId,
      values: grade === null ? { t: ['A14'] } : { q: [grade], t: ['A14'] },
      fits: [],
    },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
  return itemId;
}

/** Perlu dicek as the store owner reads it on their device. */
function ownerView(h: RepairHarness): RepairRuntime {
  return {
    userId: h.storeOwnerId,
    hasPermission: () => true,
    query: (name: string, input: unknown) => h.query(name as 'listTickets', input, h.storeOwnerId),
    inventory: {
      hasPermission: () => true,
      query: (name: string, input: unknown) =>
        h.queryInventory(name as 'partsForUse', input, h.storeOwnerId),
    },
  } as unknown as RepairRuntime;
}

async function flagged(h: RepairHarness): Promise<{ ticketId: string; parts: string[] }[]> {
  return (await readWrongGrades(ownerView(h), h.now())).map((row) => ({
    ticketId: row.ticket.id,
    parts: row.parts.map((part) => part.name),
  }));
}

describe('a part in another Kualitas', () => {
  test('is taken, and puts its servisan in Perlu dicek; the agreed grade does not', async () => {
    const h = await harness(8301);
    const kw = await lcd(h, 'KW');
    const original = await lcd(h, 'Original');
    const wrong = await inWork(h);
    const right = await inWork(h);

    await h.runInventory('takePart', { itemId: kw, qty: 1, use: wrong.use }, h.technicianId);
    await h.runInventory('takePart', { itemId: original, qty: 1, use: right.use }, h.technicianId);

    expect(await flagged(h)).toEqual([{ ticketId: wrong.ticketId, parts: ['LCD A14 KW'] }]);
    const [row] = await readWrongGrades(ownerView(h), h.now());
    expect(row!.agreed.map((type) => type.grade?.item)).toEqual(['original']);
  });

  test('leaves Perlu dicek when it goes back, or once checked; a later take flags it again', async () => {
    const h = await harness(8302);
    const kw = await lcd(h, 'KW');
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: kw, qty: 1, use: s.use }, h.technicianId);
    await h.runInventory('putBackPart', { itemId: kw, qty: 1, use: s.use }, h.technicianId);
    expect(await flagged(h)).toEqual([]);

    h.advance(1000);
    await h.runInventory('takePart', { itemId: kw, qty: 1, use: s.use }, h.technicianId);
    expect(await flagged(h)).toHaveLength(1);
    h.advance(1000);
    await h.run('markPartGradesChecked', { ticketId: s.ticketId }, h.managerId);
    expect(await flagged(h)).toEqual([]);

    h.advance(1000);
    await h.runInventory('takePart', { itemId: kw, qty: 1, use: s.use }, h.technicianId);
    expect(await flagged(h)).toHaveLength(1);
  });

  test('changing the grade to the part’s takes it off', async () => {
    const h = await harness(8303);
    const kw = await lcd(h, 'KW');
    const s = await inWork(h);
    await h.runInventory('takePart', { itemId: kw, qty: 1, use: s.use }, h.technicianId);
    await h.run(
      'setRepairTypes',
      { ticketId: s.ticketId, repairTypes: ['screen'], grades: { screen: 'kw' } },
      h.cashierId,
    );
    expect(await flagged(h)).toEqual([]);
  });

  test('only an owner or Manajer marks it checked', async () => {
    const h = await harness(8304);
    const s = await inWork(h);
    for (const userId of [h.cashierId, h.technicianId]) {
      const err = await h.run('markPartGradesChecked', { ticketId: s.ticketId }, userId).then(
        () => null,
        (e: unknown) => e,
      );
      expect((err as DomainError).code).toBe('PERMISSION_DENIED');
    }
    await h.run('markPartGradesChecked', { ticketId: s.ticketId }, h.storeOwnerId);
  });

  test('a part with no Kualitas, or a servisan that agreed no grade, is never flagged', async () => {
    const h = await harness(8305);
    const blank = await lcd(h, null);
    const kw = await lcd(h, 'KW');
    const screen = await inWork(h);
    const software = await inWork(h, { repairTypes: ['software'], grades: {} });
    await h.runInventory('takePart', { itemId: blank, qty: 1, use: screen.use }, h.technicianId);
    await h.runInventory('takePart', { itemId: kw, qty: 1, use: software.use }, h.technicianId);
    expect(await flagged(h)).toEqual([]);
  });
});

test('the server takes a check only on a servisan of the store', async () => {
  const h = await harness(8306);
  const err = await h.run('markPartGradesChecked', { ticketId: 'missing' }, h.storeOwnerId).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
});

test('a part whose name leaves out its Kualitas is shown with it', () => {
  expect(wrongPartText({ itemId: 'a', name: 'LCD A14', grade: 'KW' })).toBe('LCD A14 (KW)');
  expect(wrongPartText({ itemId: 'b', name: 'LCD A14 KW', grade: 'KW' })).toBe('LCD A14 KW');
});
