/**
 * A real store and the made-up one (Latihan and the previews), driven by the same calls, so a twin
 * test can hold what the made-up one refuses, and does, to the real modules.
 */
import { bindModulePort, platformModule, refusalKeyOf, type ModuleOperations } from '@bolusi/core';
import { storeTime } from '@bolusi/schemas';

import {
  approvalsModule,
  inventoryModule,
  moneyModule,
  payModule,
  purchasingModule,
  salesModule,
} from '../../src/index.js';
import { DEMO_GUDANG_ID } from '../../src/purchasing/demo.js';
import {
  DEMO_REPAIR_ROLES,
  demoRepairRuntime,
  demoMedia,
  type DemoRepairRole,
} from '../../src/repair/demo.js';
import { repairModule } from '../../src/repair/index.js';
import { DEMO_STORE_ID } from '../../src/inventory/transfers/demo.js';
import {
  ACCOUNTANT_ID,
  openRepairHarness,
  SALESPERSON_ID,
  type RepairHarness,
} from './repair-harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- each step reads its own command's answer */
export interface TwinPort {
  run(name: string, input: unknown): Promise<any>;
  query(name: string, input: unknown): Promise<{ readonly rows: readonly any[] }>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const ROLES = Object.keys(DEMO_REPAIR_ROLES) as readonly DemoRepairRole[];

type ModuleName =
  'repair' | 'money' | 'inventory' | 'sales' | 'purchasing' | 'pay' | 'approvals' | 'searchWords';
type As = (role: DemoRepairRole) => TwinPort;

export interface TwinStore {
  readonly repair: As;
  readonly money: As;
  readonly inventory: As;
  readonly sales: As;
  readonly purchasing: As;
  readonly pay: As;
  readonly approvals: As;
  /** The business's own search words. */
  readonly words: As;
  readonly userOf: (role: DemoRepairRole) => string;
  readonly receipt: () => unknown;
  readonly now: () => number;
  /** The business, whose id is also its Umum price category's. */
  readonly tenantId: string;
  readonly storeId: string;
  /** The role of whoever repairs phones. */
  readonly technicians: string;
  /** A Gudang of the business: the real store takes any store it does not know for one. */
  readonly gudangId: string;
  readonly close: () => Promise<void>;
}

/** An id that names nothing in either store. */
export const NOBODY = '01920000-0000-7000-8000-0000000fffff';

export async function realStore(
  seed: number,
): Promise<{ readonly store: TwinStore; readonly harness: RepairHarness }> {
  const harness = await openRepairHarness(seed, undefined, {
    // At the store, where the made-up store's phones are.
    location: { lat: -0.876512, lng: 131.25419, accuracyMeters: 12 },
  });
  const people: Record<DemoRepairRole, string> = {
    owner: harness.ownerId,
    storeOwner: harness.storeOwnerId,
    manager: harness.managerId,
    counter: harness.cashierId,
    technician: harness.technicianId,
    accountant: ACCOUNTANT_ID,
    sales: SALESPERSON_ID,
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
  await harness.db
    .insertInto('usersDirectory')
    .values(
      ROLES.map((role) => ({
        id: people[role],
        name: DEMO_REPAIR_ROLES[role].name,
        status: 'active',
        photoMediaId: null,
      })),
    )
    .execute();
  // The made-up store's drawer starts with money in it too.
  await as(moneyModule)('owner').run('moveCash', {
    kind: 'float',
    amount: 2_000_000,
    reason: 'Modal',
  });
  return {
    harness,
    store: {
      repair: as(repairModule),
      money: as(moneyModule),
      inventory: as(inventoryModule),
      sales: as(salesModule),
      purchasing: as(purchasingModule),
      pay: as(payModule),
      approvals: as(approvalsModule),
      words: as(platformModule),
      userOf: (role) => people[role],
      receipt: () => harness.photo(1),
      now: harness.now,
      tenantId: harness.tenantId,
      storeId: harness.storeId,
      technicians: 'role-technician',
      gudangId: NOBODY,
      close: harness.close,
    },
  };
}

/** The port, noting in `ran` each command it runs. */
export const noting =
  (ran: Set<string>) =>
  (port: TwinPort): TwinPort => ({
    query: port.query,
    run: (name, input) => (ran.add(name), port.run(name, input)),
  });

/** What a step reads back once done, for `ending` to compare: both stores must say the same. */
export class Told {
  readonly what: string;
  constructor(value: unknown) {
    this.what = JSON.stringify(value);
  }
}

/** The business's other store as `realStore` has it: a phone of its own, pulling what reaches it. */
/** A Gudang both stores know, which nothing is sent from. */
export const GUDANG_ID = '01920000-0000-7000-8000-00000000b0b1';

export async function otherStore(home: RepairHarness, seed: number) {
  const away = await openRepairHarness(seed, {
    tenantId: home.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users: [
      home.cashierId,
      home.technicianId,
      home.technician2Id,
      home.zeroUserId,
      home.ownerId,
      home.storeOwnerId,
    ],
  });
  await home.db
    .insertInto('metaKv')
    .values({
      key: 'auth.stores',
      value: JSON.stringify([
        { id: away.storeId, name: 'Toko Manokwari', kind: 'store' },
        { id: GUDANG_ID, name: 'Gudang Sorong', kind: 'warehouse' },
      ]),
    })
    .execute();
  const seen = new Set<string>();
  let arrival = 1;
  const pull = async (to: RepairHarness, from: RepairHarness): Promise<void> => {
    for (const op of await from.ownOps()) {
      const other = inventoryModule.operations[op.type]?.otherStore?.(op.payload);
      if (seen.has(op.id) || (op.storeId !== null && other !== to.storeId)) continue;
      seen.add(op.id);
      await to.deliverPulled(op, arrival++);
    }
  };
  return {
    storeId: away.storeId,
    run: async (name: string, input: unknown): Promise<unknown> => {
      await pull(away, home);
      away.advance(Math.max(0, home.now() - away.now()));
      const answer = await away.runInventory(name as never, input as never, home.storeOwnerId);
      await pull(home, away);
      home.advance(Math.max(0, away.now() - home.now()));
      return answer;
    },
    close: away.close,
  };
}

/**
 * A working day at noon. The made-up store has clocks of the day before and the real one has none,
 * so after midnight, when that day may still run, a clock in would be of another day in each.
 */
const NOON = storeTime(2024, 9, 11, 12);

/** `settled` as Latihan has it, where the technician has no kasbon. */
export async function madeUpStore(settled = false, now = NOON): Promise<TwinStore> {
  const demo = demoRepairRuntime('owner', { now, settled }) as unknown as Readonly<
    Record<Exclude<ModuleName, 'repair'>, TwinPort>
  > &
    TwinPort & { actAs(role: DemoRepairRole): void };
  const as = (module: ModuleName): As => {
    const port = module === 'repair' ? demo : demo[module];
    return (role) => ({
      run: (name, input) => (demo.actAs(role), port.run(name, input)),
      query: (name, input) => (demo.actAs(role), port.query(name, input)),
    });
  };
  const categories = (await as('sales')('owner').query('priceCategories', {})).rows;
  return {
    repair: as('repair'),
    money: as('money'),
    inventory: as('inventory'),
    sales: as('sales'),
    purchasing: as('purchasing'),
    pay: as('pay'),
    approvals: as('approvals'),
    words: as('searchWords'),
    userOf: (role) => DEMO_REPAIR_ROLES[role].userId,
    receipt: () => {
      // Out of the way of the demo's other counted ids, so a photo never reads as the category's.
      const taken = demoMedia();
      return { ...taken, mediaId: taken.mediaId.replace('01920000', '01920001') };
    },
    now: () => now,
    tenantId: categories.find((row) => row.isUmum).id,
    storeId: DEMO_STORE_ID,
    technicians: 'role-teknisi',
    gudangId: DEMO_GUDANG_ID,
    close: () => Promise.resolve(),
  };
}

export type Reading = Readonly<Record<string, number>>;

/** Counts the main drawer Rp 10.000 short, and an owner settles it: its cash until now is final. */
export async function settledCount(store: TwinStore): Promise<void> {
  const money = store.money('owner');
  const [{ expected }] = (await money.query('cashDrawer', {})).rows;
  const { entryId: countId } = await money.run('countCash', {
    counted: expected - 10_000,
    note: 'Kurang',
  });
  await money.run('adjustCash', { countId, amount: -10_000, reason: 'Selisih' });
}

/** How a step ended: why it was refused, if it was, and how far what `read` counts moved. */
export async function ending<W extends { readonly close: () => Promise<void> }>(
  world: W,
  step: (world: W) => Promise<unknown>,
  read: (world: W) => Promise<Reading>,
): Promise<string> {
  const before = await read(world);
  let end = 'done';
  try {
    const said = await step(world);
    if (said instanceof Told) end = `done: ${said.what}`;
  } catch (error) {
    const { code, details } = error as {
      readonly code?: string;
      readonly details?: { readonly target?: string };
    };
    // A step that breaks, or asks with an input no screen sends, tests nothing: both would refuse.
    if (code === undefined || (code === 'VALIDATION_FAILED' && details?.target !== undefined))
      throw error;
    end = refusalKeyOf(error) ?? code;
  }
  const after = await read(world);
  await world.close();
  const moved = Object.entries(after).map(([what, n]) => `${what} ${String(n - before[what]!)}`);
  return [end, ...moved].join(', ');
}
