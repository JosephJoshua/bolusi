/**
 * A real store and the made-up one (Latihan and the previews), driven by the same calls, so a twin
 * test can hold what the made-up one refuses, and does, to the real modules.
 */
import { bindModulePort, refusalKeyOf, type ModuleOperations } from '@bolusi/core';

import { inventoryModule, moneyModule, salesModule } from '../../src/index.js';
import { demoRepairRuntime, demoMedia, type DemoRepairRole } from '../../src/repair/demo.js';
import { openRepairHarness, type RepairHarness } from './repair-harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- each step reads its own command's answer */
export interface TwinPort {
  run(name: string, input: unknown): Promise<any>;
  query(name: string, input: unknown): Promise<{ readonly rows: readonly any[] }>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

type As = (role: DemoRepairRole) => TwinPort;

export interface TwinStore {
  readonly money: As;
  readonly inventory: As;
  readonly sales: As;
  readonly receipt: () => unknown;
  readonly now: () => number;
  /** The business, whose id is also its Umum price category's. */
  readonly tenantId: string;
  readonly close: () => Promise<void>;
}

/** An id that names nothing in either store. */
export const NOBODY = '01920000-0000-7000-8000-0000000fffff';

export async function realStore(
  seed: number,
): Promise<{ readonly store: TwinStore; readonly harness: RepairHarness }> {
  const harness = await openRepairHarness(seed);
  const people: Record<DemoRepairRole, string> = {
    owner: harness.ownerId,
    storeOwner: harness.storeOwnerId,
    manager: harness.managerId,
    counter: harness.cashierId,
    technician: harness.technicianId,
  };
  const as =
    (module: ModuleOperations): As =>
    (role) =>
      bindModulePort(module, harness.runtime, {
        tenantId: harness.tenantId,
        storeId: harness.storeId,
        deviceId: harness.deviceId,
        userId: people[role],
      }) as unknown as TwinPort;
  // The made-up store's drawer starts with money in it too.
  await as(moneyModule)('owner').run('moveCash', {
    kind: 'float',
    amount: 2_000_000,
    reason: 'Modal',
  });
  return {
    harness,
    store: {
      money: as(moneyModule),
      inventory: as(inventoryModule),
      sales: as(salesModule),
      receipt: () => harness.photo(1),
      now: harness.now,
      tenantId: harness.tenantId,
      close: harness.close,
    },
  };
}

export async function madeUpStore(): Promise<TwinStore> {
  const now = Date.now();
  const demo = demoRepairRuntime('owner', { now }) as unknown as Readonly<
    Record<'money' | 'inventory' | 'sales', TwinPort>
  > & { actAs(role: DemoRepairRole): void };
  const as =
    (module: 'money' | 'inventory' | 'sales'): As =>
    (role) => ({
      run: (name, input) => (demo.actAs(role), demo[module].run(name, input)),
      query: (name, input) => (demo.actAs(role), demo[module].query(name, input)),
    });
  const categories = (await as('sales')('owner').query('priceCategories', {})).rows;
  return {
    money: as('money'),
    inventory: as('inventory'),
    sales: as('sales'),
    receipt: () => demoMedia(),
    now: () => now,
    tenantId: categories.find((row) => row.isUmum).id,
    close: () => Promise.resolve(),
  };
}

export type Reading = Readonly<Record<string, number>>;

/** How a step ended: why it was refused, if it was, and how far what `read` counts moved. */
export async function ending<W extends { readonly close: () => Promise<void> }>(
  world: W,
  step: (world: W) => Promise<unknown>,
  read: (world: W) => Promise<Reading>,
): Promise<string> {
  const before = await read(world);
  let end = 'done';
  try {
    await step(world);
  } catch (error) {
    end = refusalKeyOf(error) ?? (error as { readonly code?: string }).code ?? String(error);
  }
  const after = await read(world);
  await world.close();
  const moved = Object.entries(after).map(([what, n]) => `${what} ${String(n - before[what]!)}`);
  return [end, ...moved].join(', ');
}
