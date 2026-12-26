// The store basics a new store still lacks, on the owner's new-phone setup: each row opens the
// setting that fills it, and someone who cannot change them sees none.
import {
  AttentionList,
  OpeningKitScreen,
  RepairRuntimeProvider,
  StoreBasicsList,
} from '@bolusi/modules/repair/screens';
import { createInventoryRuntime } from '@bolusi/device/models/inventory/runtime-adapter';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  openRepairScreenHarness,
  press,
  render,
  repairRuntimeFor,
  settle,
  type RepairHarness,
} from '../../../test/repair-support.js';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

function mount(harness: RepairHarness, userId: string, onOpen = vi.fn()) {
  return render(
    <RepairRuntimeProvider runtime={repairRuntimeFor(harness, userId)}>
      <StoreBasicsList onOpen={onOpen} testID="basics" />
    </RepairRuntimeProvider>,
  );
}

describe('the store basics list', () => {
  test('lists what a new store lacks, each leading to its setting', async () => {
    h = await openRepairScreenHarness(92);
    const onOpen = vi.fn();
    const screen = mount(h, h.storeOwnerId, onOpen);
    await settle();
    expect(screen.query('basics.slipHeader')).not.toBeNull();
    expect(screen.query('basics.logo')).not.toBeNull();
    expect(screen.query('basics.terms')).not.toBeNull();
    expect(screen.query('basics.paymentMethods')).not.toBeNull();
    await press(screen, 'basics.logo');
    expect(onOpen).toHaveBeenLastCalledWith('printSettings');
    await press(screen, 'basics.paymentMethods');
    expect(onOpen).toHaveBeenLastCalledWith('paymentMethods');
  });

  test('shows nothing to someone who cannot change them', async () => {
    h = await openRepairScreenHarness(93);
    const screen = mount(h, h.technicianId);
    await settle();
    expect(screen.query('basics')).toBeNull();
  });
});

describe('"Siapkan toko" on Perlu dicek', () => {
  const STEPS = ['items', 'resellerPrices', 'cash', 'oldDebts', 'logo'] as const;

  const withStock = (harness: RepairHarness, userId: string) => ({
    ...repairRuntimeFor(harness, userId),
    inventory: createInventoryRuntime({
      runtime: harness.runtime,
      db: harness.db,
      invalidation: harness.engine.invalidation,
      identity: {
        tenantId: harness.tenantId,
        storeId: harness.storeId,
        deviceId: harness.deviceId,
        userId,
      },
      pickSpreadsheet: () => Promise.resolve(null),
    }),
  });
  function attention(harness: RepairHarness, userId: string, now: () => number) {
    return render(
      <RepairRuntimeProvider runtime={withStock(harness, userId)}>
        <AttentionList
          chrome={{ syncChip: null, avatar: null }}
          now={now}
          refused={0}
          onOpenRequest={vi.fn()}
          onOpenSyncStatus={vi.fn()}
          setup={{ port: { places: { servisan: true, counter: true } }, onOpen: vi.fn() }}
        />
      </RepairRuntimeProvider>,
    );
  }
  /** Every step listed, with the ones folded away while other rows wait opened first. */
  const listed = async (screen: ReturnType<typeof attention>) => {
    if (screen.query('attention.setup.seeAll') !== null) {
      await press(screen, 'attention.setup.seeAll');
    }
    return STEPS.filter((step) => screen.query(`attention.setup.${step}`) !== null);
  };

  test('each step leaves once done, and the list leaves two weeks after the first payment', async () => {
    h = await openRepairScreenHarness(94);
    let ahead = 0;
    const now = () => h!.now() + ahead;
    const screen = attention(h, h.ownerId, now);
    await settle();
    // Reseller prices follow the items: a percent is set per kind of goods.
    expect(await listed(screen)).toEqual(['items', 'cash', 'oldDebts', 'logo']);

    const { categoryId } = (await h.runInventory(
      'addCategory',
      { name: 'LCD', isPart: true, fields: [], nameFormat: 'LCD' },
      h.ownerId,
    )) as { categoryId: string };
    const { itemId } = (await h.runInventory(
      'addItem',
      { name: 'LCD Redmi 9', code: null, fits: [], categoryId },
      h.ownerId,
    )) as { itemId: string };
    await h.money('countCash', { counted: 500_000 }, h.cashierId);
    await settle();
    expect(await listed(screen)).toEqual(['resellerPrices', 'oldDebts', 'logo']);

    const { categoryIds } = (await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ name: 'Reseller', bonLimit: 0 }],
      },
      h.ownerId,
    )) as { categoryIds: string[] };
    await settle();
    expect(await listed(screen)).toContain('resellerPrices');
    await h.sales(
      'setPriceRules',
      {
        rules: [
          {
            itemCategoryId: categoryId,
            rules: [{ categoryId: categoryIds[0]!, percent: 10 }],
          },
        ],
      },
      h.ownerId,
    );
    await settle();
    expect(await listed(screen)).toEqual(['oldDebts', 'logo']);

    await h.sales(
      'setPrices',
      { itemId, prices: [{ categoryId: h.tenantId, price: 250_000 }] },
      h.ownerId,
    );
    await h.sales(
      'recordSale',
      {
        customerId: null,
        lines: [{ itemId, qty: 1 }],
        payments: [{ account: 'cash', amount: 250_000 }],
      },
      h.cashierId,
    );
    await settle();
    // The first money in: what was owed before is no longer asked for.
    expect(await listed(screen)).toEqual(['logo']);

    ahead = 15 * 86_400_000;
    const later = attention(h, h.ownerId, now);
    await settle();
    expect(later.query('attention.setup')).toBeNull();
  });

  test('"Tidak ada" ticks the old debts off for the store, and taking it back asks again', async () => {
    h = await openRepairScreenHarness(96);
    const screen = attention(h, h.ownerId, () => h!.now());
    await settle();
    expect(await listed(screen)).toContain('oldDebts');
    const kit = render(
      <RepairRuntimeProvider runtime={withStock(h, h.ownerId)}>
        <OpeningKitScreen chrome={{ syncChip: null, avatar: null }} onClose={vi.fn()} />
      </RepairRuntimeProvider>,
    );
    await settle();
    await press(kit, 'repair.opening.answerNone');
    await settle();
    expect(kit.query('repair.opening.answered')).not.toBeNull();
    expect(await listed(screen)).not.toContain('oldDebts');

    await press(kit, 'repair.opening.answerChange');
    await settle();
    expect(kit.query('repair.opening.answerNone')).not.toBeNull();
    expect(await listed(screen)).toContain('oldDebts');
    // Whoever may not write those debts down may not say there are none.
    await expect(h.sales('answerOpening', { none: true }, h.managerId)).rejects.toThrow();
  });

  test('is the owner’s alone', async () => {
    h = await openRepairScreenHarness(95);
    const screen = attention(h, h.managerId, () => h!.now());
    await settle();
    expect(screen.query('attention.setup')).toBeNull();
  });
});
