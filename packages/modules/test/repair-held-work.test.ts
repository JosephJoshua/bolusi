/**
 * "Catatan tertahan": what each held change is about, by the module that wrote it, and
 * the row that says who, how many, on which device, and when they left.
 */
import { storeTime } from '@bolusi/schemas';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { beforeAll, describe, expect, test } from 'vitest';

import { formatMoney, initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import moneyEn from '../src/money/i18n/en.json' with { type: 'json' };
import moneyId from '../src/money/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '../src/money/i18n.js';
import { heldKindOf, heldLine, heldSections, heldSummary } from '../src/repair/held-work.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';

const NOW = storeTime(2026, 12, 9, 10, 0);

function group(types: readonly string[], deviceName: string | null = 'HP Kasir'): HeldWorkGroup {
  return {
    deviceId: '00000000-0000-4000-8000-0000000000d1',
    deviceName,
    userId: '00000000-0000-4000-8000-0000000000a1',
    userName: 'Selfina',
    storeId: '00000000-0000-4000-8000-0000000000c1',
    leftAt: storeTime(2026, 12, 9, 8, 30),
    changes: types.map((type, n) => {
      const id = `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`;
      const entityType = type.startsWith('repair.') ? 'repair_ticket' : 'x';
      return { id, type, entityType, entityId: id, at: NOW - 1000 * (n + 1) };
    }),
  };
}

describe('held work', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    registerMoneyCatalog({ id: moneyId, en: moneyEn });
  });

  test('each change is sorted by the module that wrote it', () => {
    expect(heldKindOf('repair.ticket_opened')).toBe('repair');
    expect(heldKindOf('money.payment_received')).toBe('money');
    expect(heldKindOf('pay.advance_granted')).toBe('money');
    expect(heldKindOf('pay.attendance_clocked')).toBe('attendance');
    expect(heldKindOf('pay.work_day_set')).toBe('attendance');
    expect(heldKindOf('pay.clock_corrected')).toBe('attendance');
    expect(heldKindOf('sales.sale_recorded')).toBe('money');
    expect(heldKindOf('inventory.item_taken')).toBe('stock');
    expect(heldKindOf('purchasing.order_received')).toBe('stock');
    expect(heldKindOf('notes.note_added')).toBe('other');
    expect(heldKindOf('untyped')).toBe('other');
  });

  test('the summary counts each kind, servisan first, leaving out kinds with none', () => {
    const summary = heldSummary(
      group([
        'money.payment_received',
        'repair.ticket_opened',
        'repair.work_started',
        'inventory.item_taken',
      ]),
    );
    expect(summary).toBe('2 servisan · 1 kas · 1 stok');
    expect(heldSummary(group(['notes.note_added']))).toBe('1 lainnya');
  });

  test('three steps on one servisan count it once', () => {
    const one = group(['repair.ticket_opened', 'repair.work_started', 'repair.part_used']);
    const same = {
      ...one,
      changes: one.changes.map((change) => ({ ...change, subject: 'C8M-0003' })),
    };
    expect(heldSummary(same)).toBe('1 servisan');
    expect(heldLine(same, NOW).value).toBe('3 perubahan');
  });

  test('a new customer is not a servisan, and a Latihan mark is left out beside work', () => {
    const held = group([
      'repair.customer_added',
      'repair.ticket_opened',
      'platform.practice_marked',
    ]);
    const kinds = ['repair_customer', 'repair_ticket', 'practice'];
    const changes = held.changes.map((one, n) => ({ ...one, entityType: kinds[n]! }));
    expect(heldSummary({ ...held, changes })).toBe('1 servisan · 1 lainnya');
    expect(heldSummary({ ...held, changes: [changes[2]!] })).toBe('1 lainnya');
  });

  test('the row names the person, the count, the device and when they left', () => {
    const line = heldLine(group(['repair.ticket_opened', 'repair.work_started']), NOW);
    expect(line.what).toBe('Selfina');
    expect(line.value).toBe('2 perubahan');
    expect(line.on).toBe('HP Kasir');
    expect(line.note).toBe('2 servisan');
    expect(line.meta).toBe('Keluar dari toko ini hari ini 08.30');
    expect(heldLine(group(['repair.ticket_opened'], null), NOW).on).toBe('Perangkat tanpa nama');
  });
});

// Opened: grouped by servisan, with the part and amount, one time form (review 2026-12-10, 3 and 37).
const HOUR = 60 * 60 * 1000;
const READ_AT = storeTime(2026, 12, 10, 12, 0);

function heldGroup(changes: HeldWorkGroup['changes']): HeldWorkGroup {
  return {
    deviceId: 'd',
    deviceName: null,
    userId: 'u',
    userName: 'Selfina',
    storeId: 's',
    leftAt: READ_AT,
    changes,
  };
}

const change = (
  n: number,
  type: string,
  at: number,
  details: Partial<HeldWorkGroup['changes'][number]> = {},
): HeldWorkGroup['changes'][number] => ({
  id: `c${n}`,
  type,
  entityType: 'x',
  entityId: `e${n}`,
  at,
  ...details,
});

describe('held changes, opened', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    registerMoneyCatalog({ id: moneyId, en: moneyEn });
  });

  test('group by servisan, with the part, the amount, and changes about none last', () => {
    const sections = heldSections(
      heldGroup([
        change(1, 'money.cash_moved', READ_AT - 3 * HOUR, { kind: 'expense', amount: 25_000 }),
        change(2, 'inventory.item_taken', READ_AT - 2 * HOUR, {
          subject: 'K7Q-0031',
          part: { name: 'LCD A14', qty: 1 },
        }),
        change(3, 'money.payment_received', READ_AT - HOUR, {
          subject: 'K7Q-0031',
          amount: 150_000,
        }),
      ]),
      READ_AT,
    );
    expect(sections.map((s) => [s.subject, s.rows.map((r) => r.id)])).toEqual([
      ['K7Q-0031', ['c2', 'c3']],
      [null, ['c1']],
    ]);
    expect(sections.map((s) => s.heading)).toEqual(['K7Q-0031', 'Lainnya']);
    expect(sections[1]!.rows[0]).toMatchObject({
      what: 'Biaya toko',
      amount: formatMoney(-25_000),
    });
    expect(sections[0]!.rows[0]).toMatchObject({ part: 'LCD A14\u00A0×\u00A01', amount: null });
    expect(sections[0]!.rows[1]).toMatchObject({ part: null, amount: formatMoney(150_000) });
  });

  test('times share one form: dates for all once any change is older than yesterday', () => {
    const recent = heldSections(heldGroup([change(1, 'x.a', READ_AT - HOUR)]), READ_AT);
    expect(recent[0]!.rows[0]!.when).toMatch(/^Hari ini/);
    const mixed = heldSections(
      heldGroup([change(1, 'x.a', READ_AT - 72 * HOUR), change(2, 'x.b', READ_AT - HOUR)]),
      READ_AT,
    );
    expect(mixed[0]!.rows.map((r) => r.when)).toEqual(['7 Des 12.\u206000', '10 Des 11.\u206000']);
  });
});
