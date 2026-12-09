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

test('the business owner adds Reseller with a bon limit and renames Umum', async () => {
  h = await openRepairScreenHarness(5701);
  const screen = await mount(h, h.ownerId);
  type(screen, `sales.categories.row.${h.tenantId}.name`, 'Eceran');
  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.row.new-0.name', 'Reseller');
  type(screen, 'sales.categories.row.new-0.bon', '2.000.000');
  await settle();
  await press(screen, 'sales.categories.primary');

  expect(await saved(h)).toMatchObject([
    { id: h.tenantId, name: 'Eceran', isUmum: true, bonLimit: 0 },
    { name: 'Reseller', isUmum: false, bonLimit: 2_000_000 },
  ]);
});

test('a name listed twice is refused on the form; a saved category is renamed, then removed after asking', async () => {
  h = await openRepairScreenHarness(5702);
  const screen = await mount(h, h.ownerId);
  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.row.new-0.name', 'Grosir');
  await press(screen, 'sales.categories.add');
  type(screen, 'sales.categories.row.new-1.name', 'grosir ');
  await settle();
  await press(screen, 'sales.categories.primary');
  expect(text(screen, 'sales.categories.row.new-1')).toContain('Nama ini sudah digunakan');
  expect(await saved(h)).toHaveLength(1);

  await press(screen, 'sales.categories.row.new-1.remove');
  await press(screen, 'sales.categories.primary');
  const grosir = (await saved(h))[1]!;
  expect(grosir.name).toBe('Grosir');

  // Saved again from the same open form, the new row keeps its id rather than being added twice.
  type(screen, `sales.categories.row.${grosir.id}.name`, 'Grosir besar');
  await settle();
  await press(screen, 'sales.categories.primary');
  expect(await saved(h)).toMatchObject([{ isUmum: true }, { id: grosir.id, name: 'Grosir besar' }]);

  await press(screen, `sales.categories.row.${grosir.id}.remove`);
  expect(screen.query('sales.categories.removeConfirm')).not.toBeNull();
  await press(screen, 'sales.categories.removeConfirm.confirm');
  await press(screen, 'sales.categories.primary');
  expect((await saved(h)).map((row) => row.name)).toEqual(['Umum']);
});
