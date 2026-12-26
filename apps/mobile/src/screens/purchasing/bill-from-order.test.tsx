// Belanja on the phone over a real store: a bill written from its order.
import { initI18n } from '@bolusi/i18n';
import idInventory from '@bolusi/modules/inventory/i18n/id.json';
import enInventory from '@bolusi/modules/inventory/i18n/en.json';
import {
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/screens';
import idPurchasing from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasing from '@bolusi/modules/purchasing/i18n/en.json';
import {
  PurchasingRuntimeProvider,
  PurchasingSurface,
  registerPurchasingCatalog,
  type PurchasingRuntime,
} from '@bolusi/modules/purchasing/screens';
import { LeftAsProvider } from '@bolusi/modules/screen-kit';
import type { ComponentProps } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  openRepairScreenHarness,
  press,
  render,
  waitUntil,
  type RenderResult,
  type RepairHarness,
} from '../../../test/repair-support.js';

let h: RepairHarness;
let screen: RenderResult | null = null;
beforeEach(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventory, en: enInventory });
  registerPurchasingCatalog({ id: idPurchasing, en: enPurchasing });
});
afterEach(async () => {
  screen?.unmount();
  screen = null;
  await h.close();
});

type Surface = ComponentProps<typeof PurchasingSurface>;

test('back from a bill just written from its order is that order', async () => {
  h = await openRepairScreenHarness(7801);
  const run = (name: string, input: object) =>
    h.purchasing(name as never, input as never, h.ownerId);
  const { supplierId } = (await run('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  })) as { supplierId: string };
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  const { orderId } = (await run('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId, qty: 2 }],
    place: true,
  })) as { orderId: string };
  await run('receiveOrder', { orderId, lines: [{ itemId, qty: 2, unitCost: 100_000 }] });

  const shared = {
    userId: h.ownerId,
    subscribe: () => () => undefined,
    hasPermission: () => true,
    colleagueHasPermission: () => true,
    limitOf: () => null,
    now: () => h.now(),
    gudangs: () => Promise.resolve([]),
  };
  const purchasing = {
    ...shared,
    run,
    query: (name: string, input: object) =>
      h.purchasingQuery(name as never, input as never, h.ownerId),
  } as unknown as PurchasingRuntime;
  const inventory = {
    ...shared,
    run: (name: string, input: object) => h.runInventory(name as never, input as never, h.ownerId),
    query: (name: string, input: object) =>
      h.queryInventory(name as never, input as never, h.ownerId),
  } as unknown as InventoryRuntime;
  const step: { back: (() => void) | null } = { back: null };
  screen = render(
    <InventoryRuntimeProvider runtime={inventory}>
      <PurchasingRuntimeProvider runtime={purchasing}>
        <LeftAsProvider personId="u">
          <PurchasingSurface
            chrome={{} as Surface['chrome']}
            place={{ title: 'Belanja' } as Surface['place']}
            showOrder={{ target: orderId, nonce: 1 }}
            onRegisterPlaceStep={(next) => {
              step.back = next?.back ?? null;
            }}
          />
        </LeftAsProvider>
      </PurchasingRuntimeProvider>
    </InventoryRuntimeProvider>,
  );
  const shows = async (testID: string) =>
    expect(await waitUntil(() => screen!.all(testID).length > 0), testID).toBe(true);
  await shows('purchasing.order.newBill');
  await press(screen, 'purchasing.order.newBill');
  await shows('purchasing.billForm.primary');
  await press(screen, 'purchasing.billForm.primary');
  await shows('purchasing.bill');
  act(() => step.back?.());
  await shows('purchasing.order');
});
