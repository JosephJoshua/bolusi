// What the opname's page and its approve dialog say around an approval: how much stock changes and
// how much becomes 0 without a count, whether the server has still to check it, and a refusal.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import enCatalog from '../src/inventory/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/inventory/i18n/id.json' with { type: 'json' };
import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import { approveText, missingAsZeroCaption } from '../src/inventory/opname/actions.js';
import { opnameStageChip, refusedApprovalText } from '../src/inventory/opname/approval.js';
import type { InventoryRuntime } from '../src/inventory/runtime.js';
import { notCountText } from '../src/inventory/typed-count.js';
import { isBarcodeText } from '../src/screen-kit/limit-text.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});

describe('approveText', () => {
  const text = (adjusted: number, zeroed: number, zeroedRusak = 0, sameCounter: string[] = []) =>
    approveText({
      outlook: { adjusted, zeroed, zeroedRusak, sameCounter, review: null },
      caution: null,
      limit: null,
    });

  test('parts nobody counted are a warning of their own, never part of the counted ones', () => {
    const { adjust, warning } = text(3, 12);
    expect(adjust).toContain('3');
    expect(adjust).not.toContain('15');
    expect(warning).toContain('12');
    expect(warning).toContain('0');
    expect(text(3, 0).warning).toBeNull();
    expect(text(0, 12).adjust).toBeNull();
  });

  test('a recount by the person who counted first is said, before anything else', () => {
    expect(text(3, 0, 0, ['LCD A12']).warning).toBe('LCD A12 dihitung ulang oleh orang yang sama.');
    expect(text(3, 2, 0, ['LCD A12', 'Lem']).warning).toMatch(/^2 barang dihitung ulang/);
  });

  test('Rusak pieces nobody counted are told apart from the parts nobody counted', () => {
    expect(text(3, 2, 4).warning).toBe(
      '2 barang yang belum dihitung menjadi 0. Rusak pada 4 barang yang belum dihitung menjadi 0.',
    );
    const caption = (uncountedWithStock: number, uncountedRusak: number) =>
      missingAsZeroCaption({ uncountedWithStock, uncountedRusak });
    expect(caption(2, 4)).toBe(
      '2 barang belum dihitung dan masih ada stok. Rusak pada 4 barang belum dihitung. Jika dipilih, semuanya jadi 0.',
    );
    expect(caption(0, 4)).not.toContain('masih ada stok');
    expect(caption(0, 0)).toBeNull();
  });
});

describe('opnameStageChip', () => {
  const runtime = (costs: boolean) =>
    ({
      userId: 'rina',
      hasPermission: (id: string) => id !== INVENTORY_PERMISSION.readCost || costs,
      colleagueHasPermission: () => costs,
    }) as unknown as InventoryRuntime;
  const approved = { stage: 'approved', closedBy: 'rina' } as const;

  test('an approval the device could not check waits for the server, in amber', () => {
    expect(opnameStageChip(runtime(false), approved, { state: 'waiting' })).toMatchObject({
      label: 'Menunggu pemeriksaan',
      tone: 'warning',
    });
    expect(
      opnameStageChip(runtime(false), { ...approved, closedBy: 'budi' }, { state: 'waiting' }).tone,
    ).toBe('warning');
  });

  test('one checked here, or accepted, is approved', () => {
    expect(opnameStageChip(runtime(true), approved, { state: 'waiting' }).tone).toBe('success');
    expect(opnameStageChip(runtime(false), approved, undefined).tone).toBe('success');
  });

  test('only a refused approval has a message', () => {
    expect(refusedApprovalText(undefined)).toBeNull();
    expect(refusedApprovalText({ state: 'waiting' })).toBeNull();
    expect(
      refusedApprovalText({ state: 'refused', code: 'PERMISSION_DENIED', reason: null }),
    ).toBeTruthy();
  });
});

test('a scanned code in a count box is told apart from a number that is too big', () => {
  expect(['8991234567890', '20123456', 'LCD-0042'].map(isBarcodeText)).toEqual([true, true, true]);
  expect(['1200000', '-3', '2,5', 'dua', ''].map(isBarcodeText)).toEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
  expect(notCountText('8991234567890')).toBe(
    'Ini barcode, bukan jumlah. Hapus, lalu isi jumlah barang.',
  );
});
