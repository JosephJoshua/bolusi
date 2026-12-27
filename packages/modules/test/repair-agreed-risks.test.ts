// What a customer agrees to before their phone is opened (owner decision 2026-12-27): the risks told
// to them and whether their data may be erased, asked at the intake or later, on the slip they sign,
// and never once the work is done.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import {
  agreedRisks,
  NO_RISKS,
  risksMeta,
  risksText,
  type AgreedRisks,
} from '../src/repair/agreed-risks.js';
import { REPAIR_OP } from '../src/repair/constants.js';
import {
  arrangeTicketActions,
  claimIntakeDraft,
  emptyIntakeDraft,
  parseRepairDraft,
  repairAbilities,
  ticketActions,
} from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { historyEntry } from '../src/repair/labels.js';
import { intakeSlip } from '../src/repair/print.js';
import type { TicketDetailRow } from '../src/repair/queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const AGREED: AgreedRisks = {
  risks: ['screen', 'dead'],
  other: ' Tombol volume bisa lepas ',
  dataErase: false,
};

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

async function refused(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but it was saved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).toContain(reason);
}

const slipText = (row: TicketDetailRow): string =>
  JSON.stringify(
    intakeSlip(row, {
      storeName: 'Toko',
      header: null,
      logo: null,
      terms: null,
      link: null,
      reprint: 0,
      printedAt: 0,
      staffName: null,
      signature: null,
    } as never),
  );

const SAID = 'Data jangan dihapus, HP bisa mati total, Layar bisa pecah, Tombol volume bisa lepas';

describe('what the customer agrees to', () => {
  test('at the intake: on the servisan, its history and the slip they sign', async () => {
    const { h, ticketId } = await received(9201, { agreedRisks: AGREED });
    const row = await read(h, ticketId);
    const agreed = agreedRisks(row)!;
    expect(risksText(agreed)).toBe(SAID);
    expect(risksMeta({ ...agreed, by: 'Siti' })).toMatch(/^Siti · /);
    const event = row.events.find(({ kind }) => kind === REPAIR_OP.risksAgreed)!;
    expect(historyEntry(event)).toMatchObject({ title: 'Persetujuan pelanggan', detail: SAID });
    const slip = slipText(row);
    expect(slip).toContain('Disetujui pelanggan');
    expect(slip).toContain('Data jangan dihapus');
    expect(slip).toContain('Tombol volume bisa lepas');
  });

  test('nothing is recorded or printed for a customer who was told none', async () => {
    const { h, ticketId } = await received(9202, { agreedRisks: NO_RISKS });
    const row = await read(h, ticketId);
    expect(row.events.some(({ kind }) => kind === REPAIR_OP.risksAgreed)).toBe(false);
    expect(agreedRisks(row)).toBeNull();
    expect(slipText(row)).not.toContain('Disetujui pelanggan');
  });

  test('a technician writes one down later, the latest stands, and an empty one takes it away', async () => {
    const { h, ticketId } = await received(9203);
    const can = repairAbilities(() => true);
    const before = await read(h, ticketId);
    const more = (row: TicketDetailRow) =>
      arrangeTicketActions(ticketActions(row, can, h.cashierId), row, h.cashierId).more;
    expect(more(before)).toContain('agreeRisks');
    await h.run('agreeRisks', { ticketId, agreed: AGREED }, h.technicianId);
    // Changed beside what was agreed from now on, not from the menu.
    expect(more(await read(h, ticketId))).not.toContain('agreeRisks');
    await refused(
      h.run(
        'agreeRisks',
        { ticketId, agreed: { ...AGREED, risks: ['dead', 'screen'] } },
        h.cashierId,
      ),
      'identical',
    );
    h.advance(60_000);
    const erase = { ...NO_RISKS, dataErase: true };
    await h.run('agreeRisks', { ticketId, agreed: erase }, h.cashierId);
    expect(risksText(agreedRisks(await read(h, ticketId))!)).toBe('Data boleh dihapus');
    h.advance(60_000);
    await h.run('agreeRisks', { ticketId, agreed: NO_RISKS }, h.cashierId);
    const row = await read(h, ticketId);
    expect(agreedRisks(row)).toBeNull();
    expect(row.events.filter(({ kind }) => kind === REPAIR_OP.risksAgreed)).toHaveLength(3);
  });

  test('never once the work is done, nor by whoever neither takes in nor repairs phones', async () => {
    const { h, ticketId } = await received(9204);
    await refused(
      h.run('agreeRisks', { ticketId, agreed: AGREED }, h.zeroUserId),
      'PERMISSION_DENIED',
    );
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('agreeRisks', { ticketId, agreed: AGREED }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
    await refused(h.run('agreeRisks', { ticketId, agreed: NO_RISKS }, h.technicianId), 'repaired');
    expect(
      ticketActions(
        await read(h, ticketId),
        repairAbilities(() => true),
        h.technicianId,
      ),
    ).not.toContain('agreeRisks');
  });

  test('a draft saved before it opens still, and a claim asks anew', async () => {
    const older: Record<string, unknown> = { ...emptyIntakeDraft() };
    delete older['agreedRisks'];
    expect(parseRepairDraft(older)).toMatchObject({ agreedRisks: null });
    const { h, ticketId } = await received(9205, { agreedRisks: AGREED });
    expect(claimIntakeDraft(await read(h, ticketId), 'Klaim').agreedRisks).toBeNull();
  });
});
