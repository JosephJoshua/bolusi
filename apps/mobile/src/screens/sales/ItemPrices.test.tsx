// An item's sell prices over a real runtime: the section shows what each category pays and where it
// comes from; the main owner's form saves only what changed, and a store owner's price stands over
// the list until it is cleared again.
import idSalesCatalog from '@bolusi/modules/sales/i18n/id.json';
import enSalesCatalog from '@bolusi/modules/sales/i18n/en.json';
import { salesRuntimeOf } from '@bolusi/modules/repair/screens';
import {
  ItemPrices,
  PriceStep,
  SalesRuntimeProvider,
  registerSalesCatalog,
} from '@bolusi/modules/sales/screens';
import { afterEach, expect, test, vi } from 'vitest';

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
} from '../../../test/repair-support.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function setup(seed: number) {
  h = await openRepairScreenHarness(seed);
  ensureRepairCatalog();
  registerSalesCatalog({ id: idSalesCatalog, en: enSalesCatalog });
  const reseller = (
    (await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ name: 'Reseller', bonLimit: 0 }],
      },
      h.ownerId,
    )) as { categoryIds: string[] }
  ).categoryIds[0]!;
  const itemId = (
    (await h.runInventory(
      'addItem',
      { name: 'Softcase A15', code: null, fits: [] },
      h.ownerId,
    )) as {
      itemId: string;
    }
  ).itemId;
  return { h, reseller, itemId };
}

function step(
  harness: RepairHarness,
  userId: string,
  itemId: string,
  list: 'list' | 'store',
  cost: number | null = null,
) {
  const onDone = vi.fn();
  const screen = render(
    <SalesRuntimeProvider runtime={salesRuntimeOf(repairRuntimeFor(harness, userId))}>
      <PriceStep
        chrome={{ syncChip: null, avatar: null }}
        itemId={itemId}
        itemName="Softcase A15"
        list={list}
        cost={cost}
        onDone={onDone}
        onCancel={() => undefined}
      />
    </SalesRuntimeProvider>,
  );
  return { screen, onDone };
}

async function prices(harness: RepairHarness, itemId: string) {
  return (await harness.salesQuery('itemPrices', { itemIds: [itemId] }, harness.cashierId)).rows[0]!
    .prices;
}

test('the main owner sets Umum; an empty Reseller says it follows Umum and saves nothing for itself', async () => {
  const { h, reseller, itemId } = await setup(5711);
  const { screen, onDone } = step(h, h.ownerId, itemId, 'list');
  await settle();
  type(screen, `sales.priceStep.${h.tenantId}`, '35.000');
  await settle();
  expect(text(screen, `sales.priceStep.${reseller}.note`)).toContain('35.000');
  await press(screen, 'sales.priceStep.primary');

  expect(onDone).toHaveBeenCalledWith('Harga jual disimpan.');
  expect(await prices(h, itemId)).toMatchObject([
    { categoryId: h.tenantId, price: 35_000, listPrice: 35_000 },
    { categoryId: reseller, price: 35_000, listPrice: null, fromUmum: true },
  ]);
});

test('a store price stands over the list on the section, and clearing it follows the list again', async () => {
  const { h, itemId } = await setup(5712);
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
    h.ownerId,
  );
  const first = step(h, h.storeOwnerId, itemId, 'store');
  await settle();
  expect(text(first.screen, `sales.priceStep.${h.tenantId}.note`)).toContain('35.000');
  type(first.screen, `sales.priceStep.${h.tenantId}`, '40.000');
  await settle();
  await press(first.screen, 'sales.priceStep.primary');
  first.screen.unmount();

  const section = render(
    <SalesRuntimeProvider runtime={salesRuntimeOf(repairRuntimeFor(h, h.cashierId))}>
      <ItemPrices
        itemId={itemId}
        cost={null}
        onEdit={() => undefined}
        onBack={() => undefined}
        testID="part"
      />
    </SalesRuntimeProvider>,
  );
  await settle();
  expect(text(section, `part.prices.${h.tenantId}`)).toContain('40.000');
  expect(text(section, `part.prices.${h.tenantId}`)).toContain('harga semua toko');
  // A cashier sees the prices but changes neither list.
  expect(section.query('part.prices.edit.list')).toBeNull();
  expect(section.query('part.prices.edit.store')).toBeNull();
  section.unmount();

  const again = step(h, h.storeOwnerId, itemId, 'store');
  await settle();
  type(again.screen, `sales.priceStep.${h.tenantId}`, '');
  await settle();
  await press(again.screen, 'sales.priceStep.primary');
  expect((await prices(h, itemId))[0]).toMatchObject({
    categoryId: h.tenantId,
    price: 35_000,
    storePrice: null,
  });
});

test('saving with nothing changed leaves without writing', async () => {
  const { h, itemId } = await setup(5713);
  const { screen, onDone } = step(h, h.ownerId, itemId, 'list');
  await settle();
  const before = (await h.ownOps()).length;
  await press(screen, 'sales.priceStep.primary');
  expect(onDone).toHaveBeenCalledWith(null);
  expect((await h.ownOps()).length).toBe(before);
});

test('a price typed under the average cost is warned about and still saves', async () => {
  const { h, reseller, itemId } = await setup(5714);
  const { screen, onDone } = step(h, h.ownerId, itemId, 'list', 30_000);
  await settle();
  type(screen, `sales.priceStep.${h.tenantId}`, '35.000');
  type(screen, `sales.priceStep.${reseller}`, '25.000');
  await settle();
  expect(screen.query(`sales.priceStep.${h.tenantId}.belowCost`)).toBeNull();
  expect(text(screen, `sales.priceStep.${reseller}.belowCost`)).toContain('Di bawah modal');
  await press(screen, 'sales.priceStep.primary');
  expect(onDone).toHaveBeenCalledWith('Harga jual disimpan.');
  expect((await prices(h, itemId))[1]).toMatchObject({ price: 25_000 });
});
