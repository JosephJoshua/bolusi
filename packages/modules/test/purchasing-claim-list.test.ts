// "Siap diklaim" as the phone and the PC both draw it, and what Perlu dicek reminds of: the groups
// by supplier, each deadline's chip, the return a group starts, the message to the supplier, and
// who is reminded of what.
import { beforeAll, describe, expect, test } from 'vitest';

import { whatsAppLink } from '../src/shared/whatsapp.js';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/purchasing/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/purchasing/i18n/id.json' with { type: 'json' };
import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { readClaimReminders } from '../src/purchasing/claims/attention.js';
import {
  claimChip,
  claimDraft,
  claimGroups,
  claimLateNote,
  returnMessage,
} from '../src/purchasing/claims/claim-list.js';
import type { ClaimLotRow } from '../src/purchasing/claims/queries.js';
import { PURCHASING_PERMISSION } from '../src/purchasing/constants.js';
import { registerPurchasingCatalog } from '../src/purchasing/i18n.js';
import type { ReturnRow } from '../src/purchasing/returns/queries.js';

const DAY = 86_400_000;
// Noon in the store's day, so whole days either side stay whole.
const NOW = Date.UTC(2026, 11, 16, 3, 0, 0);

function lot(over: Partial<ClaimLotRow>): ClaimLotRow {
  return {
    movementId: 'mv-1',
    itemId: 'it-1',
    itemName: 'LCD Oppo A5s',
    onHand: 4,
    rusak: 3,
    qty: 1,
    at: NOW - DAY,
    userName: 'Siti Rahayu',
    supplierId: 'sup-1',
    supplierName: 'Sumber Jaya',
    supplierPhone: '081234567890',
    deliveredAt: NOW - 20 * DAY,
    deadline: NOW + 10 * DAY,
    source: null,
    note: null,
    photo: null,
    ...over,
  };
}

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPurchasingCatalog({ id: idCatalog, en: enCatalog });
});

describe('the list by supplier', () => {
  test('lots group by supplier, those with none last, and pieces add up', () => {
    const groups = claimGroups(
      [
        lot({ movementId: 'a', supplierId: null, supplierName: null, deadline: null }),
        lot({ movementId: 'b', qty: 2 }),
        lot({ movementId: 'c', itemId: 'it-2', itemName: 'Baterai Vivo Y12' }),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.key, group.pieces, group.lots.length])).toEqual([
      ['sup-1', 3, 2],
      ['unknown', 1, 1],
    ]);
  });

  test('a deadline reads as a date, then days left, its last day, and past', () => {
    expect(claimChip(lot({ deadline: null }), NOW)).toBeNull();
    expect(claimChip(lot({ deadline: NOW + 10 * DAY }), NOW)?.tone).toBe('neutral');
    expect(claimChip(lot({ deadline: NOW + 10 * DAY }), NOW)?.label).toMatch(/^Sampai 26\sDes$/);
    expect(claimChip(lot({ deadline: NOW + 4 * DAY }), NOW)?.label).toBe('4 hari lagi');
    expect(claimChip(lot({ deadline: NOW + 2 * DAY }), NOW)).toEqual({
      label: '2 hari lagi',
      tone: 'warning',
    });
    expect(claimChip(lot({ deadline: NOW + DAY }), NOW)?.label).toBe('Besok terakhir');
    expect(claimChip(lot({ deadline: NOW + 60_000 }), NOW)).toEqual({
      label: 'Hari ini terakhir',
      tone: 'warning',
    });
    expect(claimChip(lot({ deadline: NOW - DAY }), NOW)).toEqual({
      label: 'Lewat garansi',
      tone: 'danger',
    });
  });

  test('suppliers still within warranty come first, one wholly past it last and saying so', () => {
    const groups = claimGroups(
      [
        lot({ movementId: 'late', supplierId: 'sup-9', deadline: NOW - 3 * DAY }),
        lot({ movementId: 'none', supplierId: null, supplierName: null, deadline: null }),
        lot({ movementId: 'old', supplierId: 'sup-1', deadline: NOW - DAY }),
        lot({ movementId: 'open', supplierId: 'sup-1', deadline: NOW + 5 * DAY }),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.key, group.late])).toEqual([
      ['sup-1', 'some'],
      ['unknown', 'none'],
      ['sup-9', 'all'],
    ]);
    // Within a supplier the lot that can still be claimed leads, so its chip is the group's.
    expect(groups[0]!.lots.map((row) => row.movementId)).toEqual(['open', 'old']);
    expect(groups.map(claimLateNote)).toEqual([
      'Garansi sebagian barang sudah lewat.',
      null,
      'Garansi supplier sudah lewat.',
    ]);
  });

  test('a group starts a return from Rusak for its supplier, never above what Rusak holds', () => {
    const [group] = claimGroups(
      [
        lot({ movementId: 'a', qty: 2 }),
        lot({ movementId: 'b', qty: 2 }),
        lot({ movementId: 'c', itemId: 'it-2', itemName: 'Baterai Vivo Y12', rusak: 1, onHand: 0 }),
      ],
      NOW,
    );
    expect(claimDraft(group!)).toEqual({
      supplierId: 'sup-1',
      reason: 'Klaim garansi',
      lines: [
        // Four claimable, three in Rusak: the form starts at what can leave.
        { itemId: 'it-1', name: 'LCD Oppo A5s', qty: 3, place: 'rusak', stock: 4, rusak: 3 },
        { itemId: 'it-2', name: 'Baterai Vivo Y12', qty: 1, place: 'rusak', stock: 0, rusak: 1 },
      ],
    });
  });
});

describe('the message to the supplier', () => {
  const row = {
    returnNumber: 'RT-0007',
    supplierName: 'Sumber Jaya',
    reason: 'Klaim garansi',
    lines: [{ name: 'LCD Oppo A5s', sent: 2 }],
  } as unknown as Parameters<typeof returnMessage>[0];

  test('names the return, its parts and why; courier and resi only once known', () => {
    expect(returnMessage(row, null, 'Bolusi Sorong')).toBe(
      [
        'Halo Sumber Jaya, kami mengirim retur RT-0007:',
        '1. LCD Oppo A5s: 2 pcs',
        '',
        'Alasan: Klaim garansi',
        '',
        'Terima kasih.',
        'Bolusi Sorong',
      ].join('\n'),
    );
    const sent = returnMessage(row, { courier: 'JNE', resi: 'JP4471029385' }, null);
    expect(sent).toContain('Kurir: JNE\nNomor resi: JP4471029385');
    expect(sent.endsWith('Terima kasih.')).toBe(true);
  });

  test('there is a WhatsApp link only with a usable number', () => {
    expect(whatsAppLink(null, 'halo')).toBeNull();
    expect(whatsAppLink('12', 'halo')).toBeNull();
    expect(whatsAppLink('0812-3456-7890', 'halo')).toContain('6281234567890');
  });
});

describe('Perlu dicek reminders', () => {
  const lots = [
    lot({ movementId: 'far', deadline: NOW + 10 * DAY }),
    lot({ movementId: 'soon', deadline: NOW + DAY }),
    lot({
      movementId: 'justLate',
      supplierId: 'sup-2',
      supplierName: 'Mitra',
      deadline: NOW - DAY,
    }),
    lot({ movementId: 'longLate', supplierId: 'sup-3', deadline: NOW - 30 * DAY }),
    lot({ movementId: 'none', supplierId: null, supplierName: null, deadline: null }),
  ];
  const returns = [
    { id: 'r-new', sentAt: NOW - 3 * DAY, open: 2 },
    { id: 'r-old', sentAt: NOW - 16 * DAY, open: 1 },
    { id: 'r-older', sentAt: NOW - 40 * DAY, open: 5 },
  ] as unknown as ReturnRow[];

  function runtimes(held: readonly string[]) {
    const asked: string[] = [];
    const hasPermission = (id: string): boolean => held.includes(id);
    const purchasing = {
      hasPermission,
      query: (name: string) => {
        asked.push(name);
        return Promise.resolve({ rows: name === 'claimable' ? lots : returns, nextCursor: null });
      },
    } as unknown as Parameters<typeof readClaimReminders>[1];
    return { inventory: { hasPermission }, purchasing, asked };
  }

  test('a buyer is reminded of deadlines within two days or just passed, and of old returns', async () => {
    const { inventory, purchasing } = runtimes([
      INVENTORY_PERMISSION.read,
      PURCHASING_PERMISSION.buy,
    ]);
    const reminders = await readClaimReminders(inventory, purchasing, NOW);
    expect(reminders?.claims.map((group) => group.lots.map((l) => l.movementId))).toEqual([
      ['soon'],
      ['justLate'],
    ]);
    // The longest wait first; a return sent three days ago is not chased yet.
    expect(reminders?.unanswered.map((row) => row.id)).toEqual(['r-older', 'r-old']);
  });

  test('whoever only settles returns reads neither list, so is told nothing', async () => {
    const { inventory, purchasing, asked } = runtimes([
      INVENTORY_PERMISSION.read,
      INVENTORY_PERMISSION.receive,
      INVENTORY_PERMISSION.returnParts,
    ]);
    expect(await readClaimReminders(inventory, purchasing, NOW)).toBeNull();
    expect(asked).toEqual([]);
  });

  test('whoever only receives deliveries is told nothing and nothing is read', async () => {
    const { inventory, purchasing, asked } = runtimes([
      INVENTORY_PERMISSION.read,
      INVENTORY_PERMISSION.receive,
    ]);
    expect(await readClaimReminders(inventory, purchasing, NOW)).toBeNull();
    expect(asked).toEqual([]);
  });
});
