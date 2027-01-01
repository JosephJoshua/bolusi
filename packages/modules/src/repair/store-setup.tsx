/**
 * "Siapkan toko": what a store still lacks before it can work a day on Bolusi, in the order an owner
 * does it: what the first day cannot go without (its address, items, payment methods, the cash and
 * debts it starts with, its people), then what can wait (`isLaterStep`). Perlu dicek lists it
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
import { translateRoleKey } from '@bolusi/i18n';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { canImportOlsera } from '../inventory/olsera-import.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { SALES_PERMISSION } from '../sales/constants.js';

import { tn, type RepairKey } from './i18n.js';
import { canUseOpeningKit, openingsAnswered } from './opening-kit.js';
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

/** The steps in the order an owner takes them; those from `limits` on can wait past the first day. */
const STEP_PLACE: Readonly<Record<StoreSetupStep, number>> = {
  slipHeader: 0,
  items: 1,
  paymentMethods: 2,
  cash: 3,
  oldDebts: 4,
  staff: 5,
  limits: 6,
  resellerPrices: 7,
  logo: 8,
  terms: 9,
};

/** Whether a store can work its first day without this step. */
export function isLaterStep(step: StoreSetupStep): boolean {
  return STEP_PLACE[step] >= STEP_PLACE.limits;
}

/** The missing steps in the order an owner takes them. */
export function inSetupOrder(steps: readonly StoreSetupStep[]): readonly StoreSetupStep[] {
  return [...steps].sort((a, b) => STEP_PLACE[a] - STEP_PLACE[b]);
}

/** A step's title; the limits step says which jabatan still have none. */
export function setupTitle(step: StoreSetupStep, limitRoles: readonly string[] = []): string {
  return step === 'limits'
    ? tn('repair.setup.limits', { role: limitRoles.map(translateRoleKey).join(', ') })
    : tn(STORE_SETUP_KEY[step].title);
}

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

/** The jabatan, by key, that someone works as here with every limit still at Rp 0. */
export function rolesWithoutLimits(
  directory: StaffDirectory,
  actor: StaffActor,
): readonly string[] {
  const working = directory.members.filter((member) => member.active && !member.owner);
  return settableLimitRoles(directory, actor)
    .filter(
      (role) =>
        LIMIT_KINDS.every((kind) => role.limits?.[kind] === 0) &&
        working.some((member) => member.roleIds.includes(role.id)),
    )
    .map((role) => role.key);
}

/** What is missing among the store's people: nobody but owners, or a jabatan still at Rp 0. */
export function missingStaffSteps(
  directory: StaffDirectory,
  actor: StaffActor,
  canSetLimits: boolean,
): StoreSetupStep[] {
  const others = directory.members.filter((member) => member.active && !member.owner);
  if (others.length === 0) return ['staff'];
  if (!canSetLimits) return [];
  return rolesWithoutLimits(directory, actor).length > 0 ? ['limits'] : [];
}

/** What the store still lacks, and which jabatan its limits step is about. */
export interface StoreSetupList {
  readonly steps: readonly StoreSetupStep[];
  readonly limitRoles: readonly string[];
}

const NOTHING_MISSING: StoreSetupList = { steps: [], limitRoles: [] };

async function readStoreSetup(
  rt: RepairRuntime,
  port: StoreSetupPort,
  now: number,
): Promise<StoreSetupList> {
  if (!canUseOpeningKit(rt.money) || !rt.money.hasPermission(MONEY_PERMISSION.read)) {
    return NOTHING_MISSING;
  }
  const money = (await rt.money.query('storeStart', {})).rows[0]!;
  if (money.firstPaidAt !== null && now - money.firstPaidAt > STORE_SETUP_DAYS * DAY_MS) {
    return NOTHING_MISSING;
  }
  const { counter } = port.places;
  const missing: StoreSetupStep[] = [];
  let limitRoles: readonly string[] = [];
  if (port.staff !== undefined) {
    const { actor, canSetLimits, load } = port.staff;
    const directory = await load();
    missing.push(...missingStaffSteps(directory, actor, canSetLimits && counter));
    limitRoles = rolesWithoutLimits(directory, actor);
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
  // What was owed before Bolusi is written down before the first sale, or an owner says there was
  // none; after that sale, none was.
  if (counter && money.firstPaidAt === null && !(await openingsAnswered(rt))) {
    missing.push('oldDebts');
  }
  if (counter) missing.push(...(await readStoreBasics(rt)));
  return { steps: inSetupOrder(missing), limitRoles };
}

/** The setup list on Perlu dicek: what it reads, and opening the place that does a step. */
export interface StoreSetup {
  readonly port: StoreSetupPort;
  readonly onOpen: (step: StoreSetupStep) => void;
}

/** The steps this owner may still take, live as they are done; empty while they are read. */
export function useStoreSetup(port: StoreSetupPort | undefined, now: () => number): StoreSetupList {
  const query = useRepairQuery(
    (rt) =>
      port === undefined ? Promise.resolve(NOTHING_MISSING) : readStoreSetup(rt, port, now()),
    `storeSetup:${port === undefined ? 'none' : 'owner'}`,
  );
  return query.status === 'ready' ? query.data : NOTHING_MISSING;
}
