// Kategori harga over a real runtime: the business owner names Umum, adds and removes categories
// with their bon limits, and a name listed twice is caught before anything is saved.
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import { salesRuntimeOf } from '@bolusi/modules/repair/screens';
import { registerSalesCatalog } from '@bolusi/modules/sales/screens';
import { afterEach, expect, test } from 'vitest';

import {
  ensureRepairCatalog,
  openRepairScreenHarness,
  press,
  render,
  repairRuntimeFor,
  settle,
  text,
  type,
  type RepairHarness,
  type RenderResult,
} from '../../../test/repair-support.js';

import { PriceCategoriesRoute } from './PriceCategoriesRoute.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function mount(harness: RepairHarness, userId: string): Promise<RenderResult> {
  ensureRepairCatalog();
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
  const screen = render(
    <PriceCategoriesRoute
      runtime={salesRuntimeOf(repairRuntimeFor(harness, userId))!}
      syncChip={null}
      onClose={() => undefined}
    />,
  );
  await settle();
  return screen;
}

async function saved(harness: RepairHarness) {
  return (await harness.salesQuery('priceCategories', {}, harness.cashierId)).rows;
}

test('the business owner renames Umum and adds Reseller with a bon limit, each saved at once', async () => {
  h = await openRepairScreenHarness(5701);
  const screen = await mount(h, h.ownerId);
  expect(text(screen, `sales.categories.row.${h.tenantId}.bon`)).toBe('Tidak boleh bon');
  await press(screen, `sales.categories.row.${h.tenantId}`);
  // Umum stays: it has no Hapus.
  expect(screen.query('sales.categories.edit.remove')).toBeNull();
  type(screen, 'sales.categories.edit.name', 'Eceran');
  await settle();
  await press(screen, 'sales.categories.edit.primary');
  expect(text(screen, 'sales.categories')).toContain('Kategori Eceran disimpan.');

  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.edit.name', 'Reseller');
  type(screen, 'sales.categories.edit.bon', '2.000.000');
  await settle();
  await press(screen, 'sales.categories.edit.primary');

  expect(await saved(h)).toMatchObject([
    { id: h.tenantId, name: 'Eceran', isUmum: true, bonLimit: 0 },
    { name: 'Reseller', isUmum: false, bonLimit: 2_000_000 },
  ]);
});

test('a taken name is refused before saving; removing asks once and saves', async () => {
  h = await openRepairScreenHarness(5702);
  const screen = await mount(h, h.ownerId);
  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.edit.name', 'Grosir');
  await settle();
  await press(screen, 'sales.categories.edit.primary');
  const grosir = (await saved(h))[1]!;
  expect(grosir.name).toBe('Grosir');

  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.edit.name', 'grosir ');
  await settle();
  await press(screen, 'sales.categories.edit.primary');
  expect(text(screen, 'sales.categories.edit')).toContain('Nama ini sudah digunakan');
  expect(await saved(h)).toHaveLength(2);
  expect(screen.query('sales.categories.edit.remove')).toBeNull();

  type(screen, 'sales.categories.edit.name', 'Partai');
  await settle();
  await press(screen, 'sales.categories.edit.primary');
  expect(await saved(h)).toHaveLength(3);

  // A saved category is removed after one question, with no Simpan after it.
  await press(screen, `sales.categories.row.${grosir.id}`);
  await press(screen, 'sales.categories.edit.remove');
  await press(screen, 'sales.categories.edit.removeConfirm.confirm');
  expect((await saved(h)).map((row) => row.name)).toEqual(['Umum', 'Partai']);
  expect(text(screen, 'sales.categories')).toContain('Kategori Grosir dihapus.');
});
