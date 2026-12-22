/**
 * "Siapkan toko": what a store still lacks before it can work a day on Bolusi, in the order an owner
 * does it: its people and how far a Manajer may go, its items and what a reseller pays, the cash and
 * debts it starts with, then its slips and payment methods (store-basics.tsx). Perlu dicek lists it
 * for an owner, each row opening the place that fills it. Read from this device's own records, so it
 * reads offline too. A row leaves once done; the whole list leaves two weeks after the store first
 * took money, when what is still open was left open on purpose.
 */
import {
  LIMIT_KINDS,
  settableLimitRoles,
  type StaffActor,
  type StaffDirectory,
} from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { canImportOlsera } from '../inventory/olsera-import.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';

import type { RepairKey } from './i18n.js';
import { canUseOpeningKit, hasOpenings } from './opening-kit.js';
import type { StorePlaces } from './places.js';
import { useRepairQuery, type RepairRuntime } from './runtime.js';
import { STORE_BASIC_KEY, readStoreBasics, type StoreBasic } from './store-basics.js';

const DAY_MS = 86_400_000;
/** How long after its first payment a store is still getting ready. */
export const STORE_SETUP_DAYS = 14;

export type StoreSetupStep =
  'staff' | 'limits' | 'items' | 'resellerPrices' | 'cash' | 'oldDebts' | StoreBasic;

export const STORE_SETUP_KEY: Readonly<
  Record<StoreSetupStep, { readonly title: RepairKey; readonly summary: RepairKey }>
> = {
  staff: { title: 'repair.setup.staff', summary: 'repair.setup.staffSummary' },
  limits: { title: 'repair.setup.limits', summary: 'repair.setup.limitsSummary' },
  items: { title: 'repair.setup.items', summary: 'repair.setup.itemsSummary' },
  resellerPrices: {
    title: 'repair.setup.resellerPrices',
    summary: 'repair.setup.resellerPricesSummary',
  },
  cash: { title: 'repair.setup.cash', summary: 'repair.setup.cashSummary' },
  oldDebts: { title: 'repair.setup.oldDebts', summary: 'repair.setup.oldDebtsSummary' },
  ...STORE_BASIC_KEY,
};

/** What the list needs from the app besides the store's records. */
export interface StoreSetupPort {
  readonly places: StorePlaces;
  /** Karyawan as this device holds it; absent for someone who does not keep staff. */
  readonly staff?:
    | {
        readonly actor: StaffActor;
        readonly canSetLimits: boolean;
        readonly load: () => Promise<StaffDirectory>;
      }
    | undefined;
}

/** What is missing among the store's people: nobody but owners, or a Manajer still at Rp 0. */
export function missingStaffSteps(
  directory: StaffDirectory,
  actor: StaffActor,
  canSetLimits: boolean,
): StoreSetupStep[] {
  const others = directory.members.filter((member) => member.active && !member.owner);
  if (others.length === 0) return ['staff'];
  if (!canSetLimits) return [];
  const unset = settableLimitRoles(directory, actor).some(
    (role) =>
      LIMIT_KINDS.every((kind) => role.limits?.[kind] === 0) &&
      others.some((member) => member.roleIds.includes(role.id)),
  );
  return unset ? ['limits'] : [];
}

async function readStoreSetup(
  rt: RepairRuntime,
  port: StoreSetupPort,
  now: number,
): Promise<readonly StoreSetupStep[]> {
  if (!canUseOpeningKit(rt.money) || !rt.money.hasPermission(MONEY_PERMISSION.read)) return [];
  const money = (await rt.money.query('storeStart', {})).rows[0]!;
  if (money.firstPaidAt !== null && now - money.firstPaidAt > STORE_SETUP_DAYS * DAY_MS) return [];
  const { counter } = port.places;
  const missing: StoreSetupStep[] = [];
  if (port.staff !== undefined) {
    const { actor, canSetLimits, load } = port.staff;
    missing.push(...missingStaffSteps(await load(), actor, canSetLimits && counter));
  }
  const inventory = rt.inventory;
  const hasItems =
    inventory === undefined || !inventory.hasPermission(INVENTORY_PERMISSION.read)
      ? null
      : ((await inventory.query('countItems', {})).rows[0]?.count ?? 0) > 0;
  if (hasItems === false && inventory !== undefined && canImportOlsera(inventory)) {
    missing.push('items');
  }
  const sales = rt.sales;
  if (counter && hasItems !== false && sales?.hasPermission(SALES_PERMISSION.setPrices) === true) {
    if (!(await sales.query('resellerPricesSet', {})).rows[0]!.set) missing.push('resellerPrices');
  }
  if (counter && !money.cashCounted && rt.money.hasPermission(MONEY_PERMISSION.countCash)) {
    missing.push('cash');
  }
  // What was owed before Bolusi is written down before the first sale; after it, none was.
  if (counter && money.firstPaidAt === null && !(await hasOpenings(rt))) missing.push('oldDebts');
  if (counter) missing.push(...(await readStoreBasics(rt)));
  return missing;
}

/** The setup list on Perlu dicek: what it reads, and opening the place that does a step. */
export interface StoreSetup {
  readonly port: StoreSetupPort;
  readonly onOpen: (step: StoreSetupStep) => void;
}

/** The steps this owner may still take, live as they are done; empty while they are read. */
export function useStoreSetup(
  port: StoreSetupPort | undefined,
  now: () => number,
): readonly StoreSetupStep[] {
  const query = useRepairQuery(
    (rt) => (port === undefined ? Promise.resolve([]) : readStoreSetup(rt, port, now())),
    `storeSetup:${port === undefined ? 'none' : 'owner'}`,
  );
  return query.status === 'ready' ? query.data : [];
}
