/**
 * "Catatan dari staf nonaktif": what each held change is about, by the module that wrote it, and
 * the row that says who, how many, on which device, and when they left.
 */
import type { HeldWorkGroup } from '@bolusi/schemas';
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../repair/i18n/id.json' with { type: 'json' };
import { heldKindOf, heldLine, heldSummary } from '../src/repair/held-work.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';

const NOW = new Date(2026, 11, 9, 10, 0).getTime();

function group(types: readonly string[], deviceName: string | null = 'HP Kasir'): HeldWorkGroup {
  return {
    deviceId: '00000000-0000-4000-8000-0000000000d1',
    deviceName,
    userId: '00000000-0000-4000-8000-0000000000a1',
    userName: 'Selfina',
    storeId: '00000000-0000-4000-8000-0000000000c1',
    leftAt: new Date(2026, 11, 9, 8, 30).getTime(),
    changes: types.map((type, n) => {
      const id = `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`;
      return { id, type, entityType: 'x', entityId: id, at: NOW - 1000 * (n + 1) };
    }),
  };
}

describe('held work', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });

  test('each change is sorted by the module that wrote it', () => {
    expect(heldKindOf('repair.ticket_opened')).toBe('repair');
    expect(heldKindOf('money.payment_received')).toBe('money');
    expect(heldKindOf('pay.advance_granted')).toBe('money');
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
    expect(summary).toBe('2 servisan · 1 uang · 1 stok');
    expect(heldSummary(group(['notes.note_added']))).toBe('1 lainnya');
  });

  test('the row names the person, the count, the device and when they left', () => {
    const line = heldLine(group(['repair.ticket_opened', 'repair.work_started']), NOW);
    expect(line.what).toBe('Selfina');
    expect(line.value).toBe('2 catatan');
    expect(line.on).toBe('HP Kasir');
    expect(line.note).toBe('2 servisan');
    expect(line.meta).toContain('Nonaktif');
    expect(line.meta).toContain('08.30');
    expect(heldLine(group(['repair.ticket_opened'], null), NOW).on).toBe('Perangkat tanpa nama');
  });
});
