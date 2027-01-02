// The app's screens by name (`AppScreen`): what each is called, where the menus have it, and who may
// open it, from the same rules the phone and the PC draw their menus by. Tanya AI says where
// something is from this, and opens it (docs/ai.md, "Help with Bolusi").
import { AUTH_PERMISSION } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import type { App, AppScreen, SettingsScreen, StoreKind } from '@bolusi/schemas';

import { ti } from '../inventory/i18n.js';
import { tm } from '../money/i18n.js';
import { managesCategories, managesPaymentMethods } from '../money/kas.js';
import { opensClock, opensOwnPay } from '../pay/access.js';
import { tpay } from '../pay/i18n.js';
import type { BelanjaTab } from '../purchasing/bills/bill-form.js';
import { buysParts, opensBills } from '../purchasing/constants.js';
import { tp } from '../purchasing/i18n.js';
import { tsales } from '../sales/i18n.js';
import {
  managesCashRounding,
  managesPakets,
  managesPriceCategories,
  managesWarranties,
} from '../sales/sale-access.js';
import { managesSearchWords } from '../search-words/copy.js';
import { opensBeranda } from './ahead-access.js';
import { REPAIR_PERMISSION } from './constants.js';
import { repairAbilities, repairSettingsAccess } from './flows.js';
import { tn } from './i18n.js';
import { placeMap, type PlaceKey, type PlaceSections } from './place-map.js';
import { placesAt } from './places.js';

/** The screen each section of a place is. Tim's Karyawan is several, by what the person looks after. */
const SECTION_SCREEN: {
  readonly [K in PlaceKey]: Readonly<Record<PlaceSections[K], AppScreen>>;
} = {
  start: {
    work: 'start',
    receive: 'start',
    handover: 'start',
    sell: 'start',
    arrived: 'start',
    closeKas: 'start',
  },
  beranda: { attention: 'attention', summary: 'summary', ahead: 'ahead', reports: 'reports' },
  attention: {},
  sell: {
    sale: 'sale',
    quotes: 'quotes',
    prices: 'priceCheck',
    history: 'salesHistory',
    customers: 'customers',
  },
  repair: { board: 'board', bookings: 'bookings', prices: 'repairPrices' },
  kas: { kas: 'kas' },
  items: { stock: 'stock', orders: 'orders', transfers: 'transfers', opname: 'opname' },
  team: {
    attendance: 'attendance',
    schedule: 'schedule',
    pay: 'payroll',
    staff: 'staff',
    audit: 'audit',
  },
  chat: { chat: 'chat' },
};

/** The list of Belanja each of its screens is. */
export const BELANJA_TAB = {
  orders: 'open',
  supplierBills: 'bills',
  supplierReturns: 'returns',
  suppliers: 'suppliers',
} as const satisfies Partial<Record<AppScreen, BelanjaTab>>;

export interface ScreenHolder {
  /** What they may do at the store. */
  readonly hasPermission: (permissionId: string) => boolean;
  readonly storeKind: StoreKind;
  /** An owner looking at another store, who writes nothing there. */
  readonly visiting?: boolean;
}

/** Tim's Karyawan, which only the person's own store has. */
const OF_TEAM: ReadonlySet<string> = new Set<SettingsScreen>([
  'staff',
  'staffPins',
  'limits',
  'roles',
]);

/** Who may open each page of Pengaturan and of Tim's Karyawan. */
function settingsOf({
  hasPermission,
  storeKind,
}: ScreenHolder): Readonly<Record<SettingsScreen, boolean>> {
  const may = { hasPermission };
  const repair = repairSettingsAccess(repairAbilities(hasPermission), placesAt(storeKind));
  // The role editor, adding stores and the AI limit are the main owner's alone.
  const main = hasPermission(AUTH_PERMISSION.roleManage);
  const staff = hasPermission(AUTH_PERMISSION.userCreate);
  return {
    account: true,
    device: true,
    staff,
    staffPins:
      hasPermission(AUTH_PERMISSION.pinUnlock) || hasPermission(AUTH_PERMISSION.userResetPin),
    limits: staff && hasPermission(AUTH_PERMISSION.limitManage),
    roles: staff && main,
    stores: staff && main,
    devices: hasPermission(AUTH_PERMISSION.deviceRevoke),
    aiLimits: main,
    idleLock: staff && main,
    missedRepairs: staff && main,
    searchWords: managesSearchWords(may),
    cancelFees: repair.cancelFees,
    uncollected: repair.uncollected,
    storeHours: repair.storeHours,
    messages: repair.messages,
    whatsAppNumber: repair.whatsAppNumber,
    skills: repair.skills,
    slip: repair.printSettings,
    intakeOptions: repair.intakeOptions,
    paymentMethods: managesPaymentMethods(may),
    moneyCategories: managesCategories(may),
    moneyRecurring: managesPaymentMethods(may),
    priceCategories: managesPriceCategories(may),
    warranties: managesWarranties(may),
    pakets: managesPakets(may),
    cashRounding: managesCashRounding(may),
  };
}

/** Every screen someone holding these permissions may open at the store, on either device. */
export function openScreens(holder: ScreenHolder): ReadonlySet<AppScreen> {
  const { hasPermission, storeKind, visiting = false } = holder;
  const may = { hasPermission };
  const settings = settingsOf(holder);
  const map = placeMap({
    runtime: { ...may, money: may, inventory: may, purchasing: may, pay: may, sales: may },
    storeKind,
    visiting,
    overview: opensBeranda(may),
    managesStaff: settings.staff || settings.staffPins,
    readsAudit: settings.staff,
    chat: true,
  });
  const open = new Set<AppScreen>();
  for (const { key, sections } of map) {
    if (key === 'attention') open.add('attention');
    const named: Readonly<Record<string, AppScreen>> = SECTION_SCREEN[key];
    for (const section of sections) {
      const screen = named[section];
      // Karyawan is its own pages, each asked for below.
      if (screen !== undefined && screen !== 'staff') open.add(screen);
    }
  }
  if (open.has('orders')) {
    open.add('supplierReturns');
    if (buysParts(may)) open.add('suppliers');
    if (opensBills(may)) open.add('supplierBills');
  }
  if (!visiting && open.has('board') && hasPermission(REPAIR_PERMISSION.intake)) open.add('intake');
  // The practice, and the person's own clock, are at the store they work at.
  if (!visiting) open.add('practice');
  if (!visiting && opensClock(may)) open.add('clock');
  if (opensOwnPay({ ...may, own: true })) open.add('ownPay');
  for (const [screen, opens] of Object.entries(settings)) {
    if (opens && !(visiting && OF_TEAM.has(screen))) open.add(screen as SettingsScreen);
  }
  return open;
}

/** What opens a screen for the person now; nothing for one they may not open. */
export type ScreenOpener = (screen: AppScreen) => (() => void) | undefined;

/** A kept answer may name a screen its reader could open then, and cannot now. */
export function screenOpener(
  holder: ScreenHolder,
  open: (screen: AppScreen) => void,
): ScreenOpener {
  const screens = openScreens(holder);
  return (screen) => (screens.has(screen) ? () => open(screen) : undefined);
}

/** What each screen is called where it is opened. */
const TITLE: Readonly<Record<AppScreen, (app: App) => string>> = {
  start: () => tn('repair.start.title'),
  attention: () => tn('repair.attention.title'),
  summary: () => t('auth.reports.summary'),
  ahead: () => t('auth.ahead.title'),
  reports: () => t('auth.reports.title'),
  sale: () => tsales('sales.sell.title'),
  quotes: () => tsales('sales.quotes.title'),
  priceCheck: () => ti('inventory.priceCheck.section'),
  salesHistory: (app) =>
    app === 'phone' ? tsales('sales.history.short') : tsales('sales.history.title'),
  customers: () => tsales('sales.customerList.title'),
  board: () => tn('repair.board.title'),
  intake: () => tn('repair.action.newIntake'),
  bookings: () => tn('repair.booking.section'),
  repairPrices: () => tn('repair.prices.title'),
  kas: () => tm('money.kas.title'),
  stock: () => ti('inventory.place.stock'),
  orders: () => tp('purchasing.list.title'),
  supplierBills: () => tp('purchasing.bill.tab'),
  supplierReturns: () => tp('purchasing.view.returns'),
  suppliers: () => tp('purchasing.supplier.listTitle'),
  transfers: () => ti('inventory.transfer.section'),
  opname: () => ti('inventory.opname.section'),
  attendance: () => tpay('pay.attendance.title'),
  schedule: () => tpay('pay.week.title'),
  payroll: () => tpay('pay.place.title'),
  audit: () => t('auth.audit.title'),
  chat: () => t('auth.chat.title'),
  clock: () => tpay('pay.clock.title'),
  ownPay: () => tpay('pay.own.title'),
  practice: () => tn('repair.practice.title'),
  account: (app) => (app === 'phone' ? t('core.settings.security') : t('auth.pc.settings.account')),
  staff: () => t('auth.staff.title'),
  staffPins: () => t('auth.pin.staff.title'),
  limits: () => t('auth.limits.title'),
  roles: () => t('auth.roles.title'),
  cancelFees: () => tn('repair.fees.title'),
  uncollected: () => tn('repair.uncollected.title'),
  storeHours: () => tn('repair.storeHours.title'),
  messages: () => tn('repair.messages.title'),
  whatsAppNumber: () => tn('repair.number.title'),
  skills: () => tn('repair.skills.title'),
  slip: () => tn('repair.printSettings.title'),
  intakeOptions: () => tn('repair.options.title'),
  paymentMethods: () => tm('money.methods.title'),
  moneyCategories: () => tm('money.categories.title'),
  moneyRecurring: () => tm('money.recurring.title'),
  priceCategories: () => tsales('sales.categories.title'),
  warranties: () => tsales('sales.warranty.title'),
  pakets: () => tsales('sales.pakets.title'),
  cashRounding: () => tsales('sales.rounding.title'),
  stores: () => t('auth.stores.title'),
  devices: () => t('auth.devices.title'),
  searchWords: () => t('platform.searchWords.title'),
  aiLimits: () => t('auth.aiLimits.title'),
  idleLock: () => t('auth.idleLock.title'),
  missedRepairs: () => tn('repair.missed.title'),
  device: (app) => (app === 'phone' ? t('core.settings.device') : t('auth.pc.settings.thisPc')),
};

/** The place a screen is a section of; none for a place that is one screen. */
function placeOf(screen: AppScreen, app: App): readonly string[] {
  switch (screen) {
    case 'summary':
    case 'ahead':
    case 'reports':
      return [t('auth.charts.title')];
    case 'quotes':
    case 'priceCheck':
    case 'salesHistory':
    case 'customers':
      return [tsales('sales.sell.title')];
    case 'intake':
    case 'bookings':
    case 'repairPrices':
      return [tn('repair.board.title')];
    case 'stock':
    case 'orders':
    case 'transfers':
    case 'opname':
      return [ti('inventory.list.title')];
    case 'supplierBills':
    case 'supplierReturns':
    case 'suppliers':
      return [ti('inventory.list.title'), tp('purchasing.list.title')];
    case 'attendance':
    case 'schedule':
    case 'payroll':
    case 'audit':
    case 'staff':
      return [t('core.nav.team')];
    case 'staffPins':
    case 'limits':
    case 'roles':
      return [t('core.nav.team'), t('auth.staff.title')];
    case 'ownPay':
      return app === 'phone' ? [t('core.settings.title')] : [];
    case 'start':
    case 'attention':
    case 'sale':
    case 'board':
    case 'kas':
    case 'chat':
    case 'clock':
    case 'practice':
      return [];
    default:
      return [t('core.settings.title')];
  }
}

export const screenTitle = (screen: AppScreen, app: App): string => TITLE[screen](app);

/** The way to a screen from the menus: "Barang", "Belanja". */
export const screenTrail = (screen: AppScreen, app: App): readonly string[] => [
  ...placeOf(screen, app),
  screenTitle(screen, app),
];
