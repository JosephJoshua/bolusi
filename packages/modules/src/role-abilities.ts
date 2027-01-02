// What a role may do, as the role editor offers it (product-scope.md, "Managers, limits, approvals
// and roles"): plain-language switches, each standing for one or more permission ids. The main owner
// edits every store role except the owners' own; the phone, the counter PC and the server all read
// this one list, so a switch means the same thing everywhere and the server takes no permission a
// switch does not offer.
//
// Every store permission is either behind a switch, held by every role, or kept for the owners
// (`role-abilities.test.ts` checks the registry against this file, so a new permission has to be
// placed here before it ships).
import { AUTH_PERMISSION, PLATFORM_PERMISSION } from '@bolusi/core';

import { APPROVAL_PERMISSION } from './approvals/constants.js';
import { INVENTORY_PERMISSION } from './inventory/constants.js';
import { MONEY_PERMISSION } from './money/constants.js';
import { NOTES_PERMISSION } from './notes/constants.js';
import { PAY_PERMISSION } from './pay/constants.js';
import { PURCHASING_PERMISSION } from './purchasing/constants.js';
import { REPAIR_PERMISSION } from './repair/constants.js';
import { SALES_PERMISSION } from './sales/constants.js';

const R = REPAIR_PERMISSION;
const M = MONEY_PERMISSION;
const I = INVENTORY_PERMISSION;
const N = NOTES_PERMISSION;

export interface RoleAbility<Id extends string = string> {
  /** Its copy: `auth.roles.ability.<id>` and `…<id>Hint`. */
  readonly id: Id;
  readonly permissionIds: readonly string[];
  /** Abilities this one needs (seeing what it acts on): switched on with it, off without them. */
  readonly requires?: readonly string[];
}

export interface RoleAbilityGroup<GroupId extends string = string, Id extends string = string> {
  /** Its heading: `auth.roles.group.<id>`. */
  readonly id: GroupId;
  readonly abilities: readonly RoleAbility<Id>[];
}

export const ROLE_ABILITY_GROUPS = [
  {
    id: 'repair',
    abilities: [
      { id: 'repairView', permissionIds: [R.read] },
      { id: 'repairIntake', permissionIds: [R.intake, R.assign], requires: ['repairView'] },
      { id: 'repairWork', permissionIds: [R.work], requires: ['repairView'] },
      { id: 'repairPrice', permissionIds: [R.quoteChange], requires: ['repairView'] },
      { id: 'repairHandover', permissionIds: [R.handover], requires: ['repairView'] },
      { id: 'repairDiscount', permissionIds: [R.discount], requires: ['repairPrice'] },
      { id: 'repairCancel', permissionIds: [R.cancel], requires: ['repairView'] },
      { id: 'repairDownPayment', permissionIds: [R.correctDownPayment], requires: ['repairView'] },
      { id: 'repairWarranty', permissionIds: [R.warrantyException], requires: ['repairView'] },
      {
        id: 'repairSettings',
        permissionIds: [
          R.hideIntakeOptions,
          R.setCancelFees,
          R.setPrintSettings,
          R.setUncollectedDays,
        ],
        requires: ['repairView'],
      },
      // A store price replaces the list's and lowers the floor an intake is held to, so it is its
      // own risky switch, kept off every preset (owner decision 2026-12-01).
      { id: 'repairStorePrices', permissionIds: [R.setStorePrices], requires: ['repairView'] },
      // "Keahlian teknisi": which repairs each technician takes, for the queue (Joseph 2026-12-16).
      { id: 'repairSkills', permissionIds: [R.setSkills], requires: ['repairView'] },
    ],
  },
  {
    id: 'money',
    abilities: [
      { id: 'moneyView', permissionIds: [M.read] },
      { id: 'moneyReceive', permissionIds: [M.receive], requires: ['moneyView'] },
      { id: 'moneyCash', permissionIds: [M.moveCash, M.countCash], requires: ['moneyView'] },
      // "Uang masuk lain": money in that no customer paid (owner decision 2026-11-28).
      { id: 'moneyIncome', permissionIds: [M.recordIncome], requires: ['moneyCash'] },
      // Costs and other income through a QRIS, EDC or bank account: owners only by default, as
      // no count checks an account (owner decision 2026-11-28).
      { id: 'moneyAccountMoney', permissionIds: [M.recordAccountMoney], requires: ['moneyCash'] },
      { id: 'moneyRefund', permissionIds: [M.refund], requires: ['moneyView'] },
      { id: 'moneyVoid', permissionIds: [M.voidPayment], requires: ['moneyView'] },
      { id: 'moneyCheck', permissionIds: [M.checkPayments], requires: ['moneyView'] },
      { id: 'moneyCredit', permissionIds: [M.extendCredit], requires: ['moneyView'] },
      { id: 'moneyAdjust', permissionIds: [M.adjustCash], requires: ['moneyCash'] },
      { id: 'moneyAccounts', permissionIds: [M.manageAccounts], requires: ['moneyView'] },
    ],
  },
  {
    id: 'stock',
    abilities: [
      { id: 'stockView', permissionIds: [I.read] },
      { id: 'stockUse', permissionIds: [I.useParts], requires: ['stockView'] },
      { id: 'stockCount', permissionIds: [I.count], requires: ['stockView'] },
      { id: 'stockCorrect', permissionIds: [I.correctUse], requires: ['stockView'] },
      { id: 'stockManage', permissionIds: [I.manageItems], requires: ['stockView'] },
      // Counting what arrived into stock: a supplier's delivery or another store's transfer.
      { id: 'stockReceive', permissionIds: [I.receive], requires: ['stockView'] },
      // "Belanja barang": suppliers, orders, and receiving what they deliver.
      {
        id: 'stockBuy',
        permissionIds: [PURCHASING_PERMISSION.buy],
        requires: ['stockReceive'],
      },
      // "Kirim barang antar toko": send to another store, and cancel a send (its parts come back).
      { id: 'stockTransfer', permissionIds: [I.transfer], requires: ['stockReceive'] },
      // "Retur ke supplier": send parts back from stock or Rusak and settle what comes of it.
      // Owners by default; a switch for a manager who handles the suppliers.
      { id: 'stockReturn', permissionIds: [I.returnParts], requires: ['stockBuy'] },
      // "Lihat harga beli": buy prices and average costs. Off for every staff preset, so store
      // devices hold no costs until an owner gives it to someone who works there.
      { id: 'stockCost', permissionIds: [I.readCost], requires: ['stockView'] },
      // Stock opname: start one, end its counting, ask for recounts, cancel it. Approving is an
      // owner's.
      { id: 'stockOpname', permissionIds: [I.manageOpname], requires: ['stockCount'] },
    ],
  },
  {
    id: 'sales',
    abilities: [
      { id: 'salesView', permissionIds: [SALES_PERMISSION.read] },
      // "Kirim ke kasir": what a customer wants, entered for the cashier (Joseph 2027-01-02).
      {
        id: 'salesPrepare',
        permissionIds: [SALES_PERMISSION.prepare],
        requires: ['salesView', 'stockView'],
      },
      // A sale takes the money in and its goods out of stock.
      {
        id: 'salesSell',
        permissionIds: [SALES_PERMISSION.sell],
        requires: ['salesPrepare', 'moneyReceive'],
      },
      // "Beri diskon": an amount off a sale with a reason, within the store's price drop limit.
      {
        id: 'salesDiscount',
        permissionIds: [SALES_PERMISSION.discount],
        requires: ['salesSell'],
      },
      // Reseller or Grosir is a standing discount, so moving a customer is a decision (owners and
      // Manajer, Joseph 2026-12-01); so is fixing their name or number on Pelanggan (2026-12-09).
      {
        id: 'salesCustomerCategory',
        permissionIds: [SALES_PERMISSION.setCustomerCategory, REPAIR_PERMISSION.editCustomer],
        requires: ['salesView'],
      },
      // "Perlu ditagih": who owes and is to be billed, the bill, and promises to pay (Joseph 2027-01-01).
      { id: 'salesBill', permissionIds: [SALES_PERMISSION.bill], requires: ['salesView'] },
    ],
  },
  {
    id: 'pay',
    abilities: [
      // Kasbon: see balances, hand one out, take a repayment. Salaries stay hidden.
      { id: 'payKasbon', permissionIds: [PAY_PERMISSION.advances] },
      { id: 'payView', permissionIds: [PAY_PERMISSION.read] },
      // "Absensi": everyone's clocks and the late list, for owners and Manajer (Joseph 2026-12-11).
      { id: 'payAttendance', permissionIds: [PAY_PERMISSION.attendance] },
      // "Bayar gaji" takes the month's kasbon installment, so it keeps kasbon too.
      { id: 'payPay', permissionIds: [PAY_PERMISSION.pay], requires: ['payView', 'payKasbon'] },
    ],
  },
  {
    id: 'other',
    abilities: [
      { id: 'notes', permissionIds: [N.read, N.create, N.edit, N.archive] },
      {
        id: 'syncProblems',
        permissionIds: [PLATFORM_PERMISSION.conflictView, PLATFORM_PERMISSION.conflictAcknowledge],
      },
      // Reading paper with AI spends the business's AI budget: on for managers, off for the
      // counter and technicians (Joseph 2026-11-28).
      { id: 'aiScan', permissionIds: [PLATFORM_PERMISSION.aiScan] },
      // Asking the assistant spends the AI budget too: owners and managers (Joseph 2026-11-28).
      { id: 'aiAsk', permissionIds: [PLATFORM_PERMISSION.aiAsk] },
      // Beranda's figures need no AI: owners and managers keep it with AI off (Joseph 2026-12-09).
      { id: 'overview', permissionIds: [PLATFORM_PERMISSION.viewOverview] },
      // Laporan's bookkeeping, for the accountant: nothing else of the store (Joseph 2026-12-26).
      { id: 'booksRead', permissionIds: [PLATFORM_PERMISSION.readBooks] },
      // An announcement asks every reader to confirm it: owners and managers by default.
      { id: 'chatAnnounce', permissionIds: [PLATFORM_PERMISSION.chatAnnounce] },
    ],
  },
] as const satisfies readonly RoleAbilityGroup[];

export type RoleGroupId = (typeof ROLE_ABILITY_GROUPS)[number]['id'];
export type RoleAbilityId = (typeof ROLE_ABILITY_GROUPS)[number]['abilities'][number]['id'];

/** The same list for a page that draws it: its ids stay known, so each has its copy or the build fails. */
export const OFFERED_ABILITY_GROUPS: readonly RoleAbilityGroup<RoleGroupId, RoleAbilityId>[] =
  ROLE_ABILITY_GROUPS;

export const ROLE_ABILITIES: readonly RoleAbility[] = (
  ROLE_ABILITY_GROUPS as readonly RoleAbilityGroup[]
).flatMap((group) => group.abilities);

/**
 * The preset roles' switches (owner decision 2026-10-26 and 2026-10-28): what a new business starts
 * with, and the server's seed. The main owner can change each one afterwards.
 */
export const PRESET_ROLE_ABILITIES = {
  // The counter takes phones in, prices, hands back, and runs the cash drawer. Discounts, cancels,
  // refunds and voids are the owners' (how counter staff kept customers' cash). It also counts in
  // what arrives when no Manajer is on shift, never seeing buy prices (owner decision 2026-12-01).
  cashier: [
    'repairView',
    'repairIntake',
    'repairPrice',
    'repairHandover',
    'stockView',
    'stockUse',
    'stockReceive',
    'moneyView',
    'moneyReceive',
    'moneyCash',
    'salesView',
    'salesPrepare',
    'salesSell',
  ],
  // Serves customers on the floor: looks up goods and prices and sends the cart to the cashier. No
  // money, no discount and no servisan (Joseph 2027-01-02).
  sales: ['stockView', 'salesView', 'salesPrepare'],
  technician: ['repairView', 'repairWork', 'stockView', 'stockUse'],
  // The counter's and the technician's work, plus the owners' daily decisions within limits.
  // Settling a drawer shortage (adjust cash, which has no limit) stays with the owners.
  manager: [
    'repairView',
    'repairIntake',
    'repairWork',
    'repairPrice',
    'repairHandover',
    'repairDiscount',
    'repairCancel',
    'repairDownPayment',
    'repairWarranty',
    'repairSkills',
    'stockView',
    'stockUse',
    'stockCount',
    'stockCorrect',
    'stockReceive',
    'stockTransfer',
    'stockOpname',
    'moneyView',
    'moneyReceive',
    'moneyCash',
    'moneyIncome',
    'moneyRefund',
    'moneyVoid',
    'moneyCredit',
    'payKasbon',
    'payAttendance',
    'salesView',
    'salesPrepare',
    'salesSell',
    'salesDiscount',
    'salesCustomerCategory',
    'salesBill',
    'aiScan',
    'aiAsk',
    'overview',
    'chatAnnounce',
  ],
  accountant: ['booksRead'],
  staff: ['notes'],
} as const satisfies Record<string, readonly RoleAbilityId[]>;

/** The preset roles that decide within an owner's limits. */
export const PRESET_LIMITED_ROLES: readonly string[] = ['manager'];

/**
 * The switches an owner's limit covers (a permission with a `limit` kind behind them): a role
 * holding one is unlimited unless it is a limited role, so the editor offers that choice with them.
 */
export const LIMITED_ABILITIES = [
  'repairCancel',
  'repairDiscount',
  'salesDiscount',
  'repairDownPayment',
  'moneyRefund',
  'moneyVoid',
  'moneyCredit',
  'payKasbon',
] as const satisfies readonly RoleAbilityId[];

/**
 * Held by every role: each person's own PIN and language, the business's search words (every
 * search uses them), and approval requests (what someone may ask for and decide is the decision's
 * own permission).
 */
export const ROLE_BASE_PERMISSIONS: readonly string[] = [
  AUTH_PERMISSION.pinChange,
  PLATFORM_PERMISSION.setLocale,
  PLATFORM_PERMISSION.readSearchWords,
  APPROVAL_PERMISSION.use,
  // Each person's own pay statement.
  PAY_PERMISSION.own,
  // Clocking in and out with a photo ("Absen"): everyone who works here does it.
  PAY_PERMISSION.clock,
];

/**
 * Store permissions no switch offers: power over people and devices, limits, and the business's
 * records of who did what. They stay with the owner roles, which the editor does not change.
 */
export const OWNER_ONLY_PERMISSIONS: readonly string[] = [
  AUTH_PERMISSION.userCreate,
  AUTH_PERMISSION.userEdit,
  AUTH_PERMISSION.userDeactivate,
  AUTH_PERMISSION.userResetPin,
  // Clearing a lockout lets PIN guessing start over on a phone that may be offline.
  AUTH_PERMISSION.pinUnlock,
  AUTH_PERMISSION.limitManage,
  AUTH_PERMISSION.deviceEnroll,
  AUTH_PERMISSION.deviceRevoke,
  AUTH_PERMISSION.deviceRead,
  AUTH_PERMISSION.auditView,
  // "Unduh Excel": a whole list leaves the app in one file (owner decision 2026-11-28).
  PLATFORM_PERMISSION.exportData,
  // Lepas HP: giving up on a phone nobody collected (owner decision 2026-12-01).
  REPAIR_PERMISSION.releaseDevice,
  // Approving an opname writes off what is missing (owner decision 2026-12-31).
  INVENTORY_PERMISSION.approveOpname,
  // Writing off parts a transfer never delivered closes a shortfall (owner decision 2026-11-25).
  INVENTORY_PERMISSION.settleTransfer,
  // Damaged parts back into usable stock could hide a loss (owner decision 2026-11-28).
  INVENTORY_PERMISSION.restoreRusak,
  // Taking a received delivery or Kiriman back out of stock (owner decision 2026-12-08).
  INVENTORY_PERMISSION.voidReceipt,
  // What the stores pay the Gudang for what it sends (owner decision 2026-12-09).
  INVENTORY_PERMISSION.setShippingPrice,
  // Whose goods an item is and what a piece pays the supplier (owner decision 2026-12-16).
  INVENTORY_PERMISSION.setConsignment,
  // What parts cost to buy and what the store owes its suppliers (owner decision 2026-11-25).
  PURCHASING_PERMISSION.bills,
  // Money leaving the business to suppliers (owner decision 2026-11-25).
  PURCHASING_PERMISSION.paySuppliers,
  // Salaries, commission rates, commission by hand, cancelling pay and writing off kasbon.
  PAY_PERMISSION.manage,
  // A customer's own bon limit: owners raise it (owner decision 2026-11-29).
  SALES_PERMISSION.setBonLimit,
  // A store's own sell prices: the store owner sets them, Manajer and Kasir never (2026-12-01).
  SALES_PERMISSION.setStorePrices,
  // Goods back after the 7 return days: an owner allows it (owner decision 2026-11-29).
  SALES_PERMISSION.returnLate,
  // The NIK and photo of a customer's KTP (owner decision 2026-12-22).
  SALES_PERMISSION.readKtp,
  // Every conversation of the store's people, deleted messages included (owner decision 2026-12-16).
  PLATFORM_PERMISSION.chatReadAll,
];

const BY_ID = new Map(ROLE_ABILITIES.map((ability) => [ability.id, ability]));

/** Whether a role holding these permissions has this switch on: every permission behind it. */
export function hasAbility(permissionIds: readonly string[], abilityId: string): boolean {
  const ability = BY_ID.get(abilityId);
  return ability !== undefined && ability.permissionIds.every((id) => permissionIds.includes(id));
}

/**
 * The switches a role holding these permissions has on: each held whole, with what it needs. A
 * switch whose needs are off reads as off, so a preset holding a stray permission opens clean.
 */
export function abilitiesOf(permissionIds: readonly string[]): ReadonlySet<string> {
  const on = new Set(
    ROLE_ABILITIES.filter((ability) => hasAbility(permissionIds, ability.id)).map((a) => a.id),
  );
  let dropped = true;
  while (dropped) {
    dropped = false;
    for (const id of on) {
      if ((BY_ID.get(id)?.requires ?? []).some((required) => !on.has(required))) {
        on.delete(id);
        dropped = true;
      }
    }
  }
  return on;
}

/**
 * Switch one on or off. On brings what it needs along; off takes down whatever needs it, so a set
 * never holds a switch without what it acts on.
 */
export function toggleAbility(
  on: ReadonlySet<string>,
  abilityId: string,
  value: boolean,
): ReadonlySet<string> {
  const next = new Set(on);
  const visit = (id: string): void => {
    if (value) {
      if (next.has(id)) return;
      next.add(id);
      for (const required of BY_ID.get(id)?.requires ?? []) visit(required);
    } else {
      if (!next.has(id)) return;
      next.delete(id);
      for (const ability of ROLE_ABILITIES) {
        if (ability.requires?.includes(id)) visit(ability.id);
      }
    }
  };
  visit(abilityId);
  return next;
}

/** The permission ids a role gets for these switches, sorted, the base ones included. */
export function permissionsFor(on: ReadonlySet<string>): readonly string[] {
  const ids = new Set(ROLE_BASE_PERMISSIONS);
  for (const id of on)
    for (const permission of BY_ID.get(id)?.permissionIds ?? []) ids.add(permission);
  return [...ids].sort();
}

/**
 * A role's permissions once these switches are flipped on what it holds now: `off` first, with what
 * needs them, then `on`, with what they need. Null when one is not a switch the editor offers.
 */
export function flipSwitches(
  permissionIds: readonly string[],
  { on, off }: { readonly on: readonly string[]; readonly off: readonly string[] },
): readonly string[] | null {
  if ([...on, ...off].some((id) => !BY_ID.has(id))) return null;
  let held = abilitiesOf(permissionIds);
  for (const id of off) held = toggleAbility(held, id, false);
  for (const id of on) held = toggleAbility(held, id, true);
  return permissionsFor(held);
}

/**
 * A role's permission list as the server takes it: only what the switches offer and the base ones,
 * with every switch whole and its needs met. Null when the list is anything else.
 */
export function normalizeRolePermissions(
  permissionIds: readonly string[],
): readonly string[] | null {
  const offered = new Set([
    ...ROLE_BASE_PERMISSIONS,
    ...ROLE_ABILITIES.flatMap((a) => a.permissionIds),
  ]);
  if (permissionIds.some((id) => !offered.has(id))) return null;
  const normalized = permissionsFor(abilitiesOf(permissionIds));
  // A switch held only in part, or without what it needs, is not a list the editor makes.
  return permissionIds.every((id) => normalized.includes(id)) ? normalized : null;
}

/**
 * The switches the editor marks so they are not flipped lightly: each hands out a power a module
 * declares dangerous (cash, prices, refunds, stock corrections). Written out so a device reads it
 * without every module; `riskyAbilities(ALL_MODULES)` must give exactly these (role-abilities.test).
 */
export const RISKY_ABILITIES: ReadonlySet<string> = new Set<RoleAbilityId>([
  'booksRead',
  'repairPrice',
  'repairDiscount',
  'repairCancel',
  'repairDownPayment',
  'repairWarranty',
  'repairStorePrices',
  'moneyCash',
  'moneyRefund',
  'moneyVoid',
  'moneyCheck',
  'moneyCredit',
  'moneyAdjust',
  'moneyAccounts',
  'moneyAccountMoney',
  'stockCount',
  'stockCorrect',
  'stockReturn',
  'payKasbon',
  'payPay',
  'salesDiscount',
  'salesCustomerCategory',
]);

/** The switches behind which some module declares a dangerous permission. */
export function riskyAbilities(
  modules: readonly {
    readonly permissions?: Readonly<Record<string, { readonly isDangerous: boolean }>>;
  }[],
): ReadonlySet<string> {
  const dangerous = new Set(
    modules.flatMap((module) =>
      Object.entries(module.permissions ?? {})
        .filter(([, declaration]) => declaration.isDangerous)
        .map(([id]) => id),
    ),
  );
  return new Set(
    ROLE_ABILITIES.filter((ability) => ability.permissionIds.some((id) => dangerous.has(id))).map(
      (ability) => ability.id,
    ),
  );
}
