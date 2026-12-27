// "Riwayat perubahan" in words (src/audit/lines.ts) and the query its filters make
// (src/audit/filters.ts): what an owner reads for each line, and what the server is asked.
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { AuditEntry } from '@bolusi/schemas';

import { NO_AUDIT_FILTERS, auditFilterCount, auditQuery } from '../src/audit/filters.js';
import {
  auditChanges,
  auditFacts,
  auditFlags,
  auditTitle,
  kindsOf,
  lateText,
  madeOn,
} from '../src/audit/lines.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

function entryOf(over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 'op-1',
    kind: 'work',
    type: 'auth.pin_reset',
    area: 'auth',
    at: Date.UTC(2026, 11, 16, 3, 0),
    receivedAt: Date.UTC(2026, 11, 16, 3, 0),
    late: false,
    clockOff: false,
    storeId: 'store-1',
    storeName: 'Toko Sorong Kota',
    userId: 'user-1',
    userName: 'Andi',
    deviceId: 'device-1',
    deviceName: 'Komputer Kasir',
    entityType: 'user',
    entityId: null,
    subject: null,
    amount: null,
    variant: null,
    part: null,
    note: null,
    changes: [],
    refusal: null,
    location: null,
    byAssistant: false,
    ...over,
  };
}

describe('audit lines', () => {
  test('a staff change names what it set, before and after, in plain words', () => {
    const entry = entryOf({
      kind: 'admin',
      type: 'user.deactivated',
      deviceId: null,
      deviceName: null,
      changes: [
        { field: 'status', of: null, before: 'active', after: 'deactivated' },
        // A field without a name stays out rather than show a code.
        { field: 'internalFlag', of: null, before: 1, after: 2 },
      ],
    });
    expect(auditTitle(entry)).not.toMatch(/user\.|unknown/i);
    expect(auditChanges(entry)).toEqual([
      expect.objectContaining({ field: 'status', before: 'Aktif', after: 'Nonaktif' }),
    ]);
    expect(auditTitle({ ...entry, type: 'user.photo_removed' })).toBe(
      'Foto profil karyawan dihapus',
    );
    // Made on the server through someone's account, not on a device; with nobody, by Bolusi.
    expect(madeOn(entry)).toBe('Lewat akun, tanpa perangkat');
    expect(madeOn({ ...entry, userId: null })).toBe('Otomatis oleh Bolusi');
  });

  test("a device's request, taken back or answered, is named in words", () => {
    const titleOf = (type: string) => auditTitle(entryOf({ kind: 'admin', type }));
    expect(
      ['device.request_withdrawn', 'device.request_approved', 'device.request_refused'].map(
        titleOf,
      ),
    ).toEqual([
      'Permintaan perangkat dibatalkan',
      'Permintaan perangkat disetujui',
      'Permintaan perangkat ditolak',
    ]);
  });

  test('an idle lock in seconds reads in minutes; money reads as rupiah', () => {
    const changes = auditChanges(
      entryOf({
        kind: 'admin',
        type: 'role_limits.changed',
        changes: [
          { field: 'idleLockSeconds', of: null, before: 300, after: 900 },
          { field: 'priceDrop', of: null, before: 50_000, after: 100_000 },
        ],
      }),
    );
    expect(changes.map((change) => [change.before, change.after])).toEqual([
      ['5 menit', '15 menit'],
      ['Rp 50.000', 'Rp 100.000'],
    ]);
  });

  test('the cash forecast settings read by their own name, not as staff data', () => {
    const entry = entryOf({
      kind: 'admin',
      type: 'ahead.changed',
      changes: [
        { field: 'safe', of: null, before: 2_000_000, after: 3_000_000 },
        { field: 'payday', of: null, before: null, after: 25 },
      ],
    });
    expect(auditTitle(entry)).toBe('Pengaturan perkiraan uang diubah');
    expect(auditChanges(entry).map((line) => [line.label, line.after])).toEqual([
      ['Batas aman', 'Rp\u00a03.000.000'],
      ['Tanggal gajian', '25'],
    ]);
  });

  test('a synced change reads before and after, by category, with what an empty value means', () => {
    const changes = auditChanges(
      entryOf({
        type: 'sales.prices_set',
        changes: [
          { field: 'sellPrice', of: 'Grosir', before: 95_000, after: 90_000 },
          { field: 'sellPrice', of: null, before: null, after: 120_000 },
          { field: 'commissionPercent', of: null, before: '7.5', after: null },
          { field: 'stockCount', of: null, before: 4, after: 3 },
        ],
      }),
    );
    expect(changes.map((change) => [change.label, change.before, change.after])).toEqual([
      ['Harga jual · Grosir', 'Rp\u00a095.000', 'Rp\u00a090.000'],
      ['Harga jual', 'Harga Umum', 'Rp\u00a0120.000'],
      ['Komisi', '7,5%', 'Ikut toko'],
      ['Stok', '4', '3'],
    ]);
    // A count compares the record with what was there, and says how far off it was.
    expect(changes[3]).toMatchObject({
      beforeWord: 'Tercatat',
      afterWord: 'Dihitung',
      difference: '\u22121',
    });
    expect(changes[0]).toMatchObject({ beforeWord: 'Sebelum', difference: null });
    expect(new Set(changes.map((change) => change.key)).size).toBe(changes.length);
  });

  test('jabatan read by name, on a person and on the jabatan itself', () => {
    const [line] = auditChanges(
      entryOf({
        kind: 'admin',
        type: 'user.updated',
        changes: [
          { field: 'roleIds', of: null, before: 'cashier', after: 'Kasir senior, manager' },
        ],
      }),
    );
    expect([line?.before, line?.after]).toEqual(['Kasir', 'Kasir senior, Manajer']);
    expect(auditFacts(entryOf({ entityType: 'role', subject: 'manager' }))).toEqual(['Manajer']);
  });

  test('a kasbon paid back, cut from pay or written off reads as what it was', () => {
    const title = (type: string, variant: string | null) => auditTitle(entryOf({ type, variant }));
    expect(title('pay.advance_settled', 'fromPay')).toBe('Kasbon dipotong dari gaji');
    expect(title('pay.advance_settled', 'forgiven')).toBe('Sisa kasbon dihapus');
    expect(title('money.kasbon_settled', 'forgiven')).toBe('Sisa kasbon dihapus');
    expect(title('money.kasbon_settled', null)).not.toBe('Sisa kasbon dihapus');
  });

  test('decisions on held work and on a personal device have their own titles', () => {
    const title = (type: string) => auditTitle(entryOf({ kind: 'admin', type }));
    expect(title('held_work.declined')).toBe('Catatan tertahan ditolak');
    expect(title('device.request_approved')).toBe('Permintaan perangkat disetujui');
  });

  test('the record, the amount and the part come first; the part named once', () => {
    expect(
      auditFacts(
        entryOf({ subject: 'SV-0042', amount: 150_000, part: { name: 'LCD A10', qty: 1 } }),
      ),
    ).toEqual(['SV-0042', 'Rp 150.000', 'LCD A10 · 1 pcs']);
    expect(auditFacts(entryOf({ subject: 'LCD A10', part: { name: 'LCD A10', qty: 3 } }))).toEqual([
      'LCD A10',
      '3 pcs',
    ]);
  });

  test('a refused, late, wrong-clock or Tanya AI line says so', () => {
    const entry = entryOf({
      kind: 'refused',
      late: true,
      clockOff: true,
      byAssistant: true,
      receivedAt: Date.UTC(2026, 11, 16, 5, 0),
    });
    expect(auditFlags(entry).map((flag) => flag.key)).toEqual([
      'refused',
      'late',
      'clockOff',
      'assistant',
    ]);
    expect(lateText(entry)).toMatch(/^Sampai di server .+ setelah dibuat\.$/);
    expect(lateText(entryOf())).toBeNull();
  });
});

describe('audit filters', () => {
  test('nothing picked asks the server for its default lines', () => {
    expect(auditQuery(NO_AUDIT_FILTERS, null)).toEqual({
      kinds: undefined,
      storeIds: undefined,
      userIds: undefined,
      areas: undefined,
      entityId: undefined,
      from: undefined,
      to: undefined,
      before: undefined,
    });
    expect(auditFilterCount(NO_AUDIT_FILTERS)).toBe(0);
  });

  test('"Perubahan" holds work and staff changes; a record and a page carry through', () => {
    expect(kindsOf(['changes', 'access'])).toEqual(['work', 'admin', 'access']);
    const filters = {
      ...NO_AUDIT_FILTERS,
      shows: ['refused' as const],
      userIds: ['user-1'],
      days: { from: '2026-12-16', to: '2026-12-16' },
    };
    const query = auditQuery(
      filters,
      'ticket-1',
      '1765854000000:00000000-0000-4000-8000-000000000001',
    );
    expect(query.kinds).toEqual(['refused']);
    expect(query.userIds).toEqual(['user-1']);
    expect(query.entityId).toBe('ticket-1');
    // One store day (WIT): its midnight to the next.
    expect(query.to! - query.from!).toBe(24 * 60 * 60 * 1000);
    expect(query.before).toMatch(/^\d+:/);
    expect(auditFilterCount(filters)).toBe(3);
  });
});
