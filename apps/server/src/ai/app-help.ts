// How the app itself is used, for Tanya AI: where a screen is, what is written on it, and whether the
// person may open it. The words are the screens' own (generated/screen-labels.ts), and who may open
// what comes from the menus' own rules, so an answer names only what is there to tap.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { translateRoleKey } from '@bolusi/i18n';
import { ROLE_ABILITIES } from '@bolusi/modules/roles';
import { openScreens, screenTitle, screenTrail } from '@bolusi/modules/repair';
import {
  APP_SCREENS,
  SETTINGS_SCREENS,
  StoreKindSchema,
  type App,
  type AppScreen,
  type StoreKind,
} from '@bolusi/schemas';

import { appWords } from './app-reads.js';
import { SCREEN_LABELS } from './generated/screen-labels.js';
import type { AskPerson } from './tool-kit.js';

/** What each screen is for, for the model to pick by. */
const ABOUT: Readonly<Record<AppScreen, string>> = {
  start: 'the day’s main jobs of whoever works the counter or the bench',
  attention: 'requests and problems waiting for a decision: approvals, prices, flagged work',
  summary: 'the business’s figures and saved charts',
  ahead:
    'the money expected over the next 30 days, what brings it lowest, what the owner can do, bills and pay to come, the payday and “Batas aman”',
  reports: 'sales, profit, cash flow, balance and other reports, and the Excel for an accountant',
  sale: 'sell items at the counter: cart, discount, payment, receipt',
  quotes: 'orders and price offers written for a named buyer, order links',
  priceCheck: 'look up an item’s price and stock for a customer',
  salesHistory: 'past sales: receipt again, return, exchange, warranty claim, cancel a sale',
  customers: 'customers, their price category, unpaid sales, deposits',
  board:
    'every servisan and one servisan’s page: status, technician, parts, price, down payment, photos, handover, cancel, warranty claim',
  intake: 'take in a phone: a new servisan',
  bookings: 'customers who will come on a day and hour',
  repairPrices: 'the price list of repairs',
  kas: 'the cash drawer: money in and out, store costs, transfers to the owner, count and close',
  stock:
    'items and spare parts: add, edit, prices, stock moves, damaged goods, labels, categories, import',
  orders: 'orders to suppliers, and receiving the goods they deliver',
  supplierBills: 'what is owed to suppliers: write a bill down, pay it, money back from a supplier',
  supplierReturns: 'goods sent back to a supplier, defective ones claimed, and what came of it',
  suppliers:
    'the suppliers and one supplier’s page: add, edit, titip jual (consignment) received, paid, taken back',
  transfers: 'goods sent between stores and the Gudang, and requests for goods',
  opname: 'count the stock and put differences right',
  attendance: 'who came in and when, leave',
  payroll: 'salaries, commission, kasbon, paying the month',
  audit: 'who changed what and when',
  chat: 'conversations with colleagues: groups, tasks, announcements, voice, photos',
  clock: 'clock in and out for work',
  ownPay: 'the person’s own pay',
  practice: 'practise the work with guided lessons in a pretend store, nothing real is changed',
  account: 'the person’s own PIN, approval PIN and password',
  staff: 'add and edit staff, their store and job, web log-in, leaving',
  staffPins: 'unlock or reset a colleague’s PIN',
  limits: 'how far each job may go: discounts, prices, amounts',
  roles: 'the jobs and what each may do',
  cancelFees: 'the fee when a servisan is cancelled',
  storeHours:
    'when the store is open: closed weekdays, opening hours, closed dates such as holidays; bookings are only made then',
  uncollected: 'phones nobody picks up: after how many days, reminders',
  messages: 'WhatsApp messages sent to customers automatically',
  whatsAppNumber: 'link a WhatsApp number',
  skills: 'which repairs each technician can do',
  slip: 'what is printed on the servisan slip',
  intakeOptions: 'the lists offered when a phone is taken in',
  paymentMethods: 'bank accounts, e-wallets and QRIS customers pay to',
  moneyCategories: 'categories of costs and other money in',
  moneyRecurring: 'monthly costs',
  priceCategories: 'customer price categories and unpaid-sale limits',
  warranties: 'warranty days of sold items',
  pakets: 'items sold together at one price',
  cashRounding: 'rounding of cash payments',
  stores: 'add and edit stores and Gudang',
  devices: 'phones and PCs in use: approve, block',
  searchWords: 'other words an item is searched by',
  aiLimits: 'monthly cost limits of AI',
  device: 'this phone or PC: name, printer, paper, language, set-up, data status',
};

export const SCREENS_TOLD = APP_SCREENS.map((screen) => `${screen} (${ABOUT[screen]})`).join('; ');

/** The most said about one screen, and about each other one the words are found on. */
const SCREEN_CHARS = 4500;
const FOUND_CHARS = 700;
const FOUND_MAX = 4;
/** A line this long explains more than the screen's use. */
const LABEL_CHARS = 160;

/** One screen, as the model reads it. */
export interface ScreenTold {
  readonly screen: AppScreen;
  readonly title: string;
  /** "Barang > Belanja". */
  readonly where: string;
  readonly theyMayOpenIt: boolean;
  /** On the phone, what is not among the tabs opens from the menu under the person's own picture. */
  readonly startsFrom?: string;
  /** The jobs that may, when the person may not; none where this kind of store does not have it. */
  readonly whoMay?: readonly string[];
  /** Work on the screen that this person may not do, as the job editor says it, with the jobs that may. */
  readonly onlyOthersMay?: readonly string[];
  /**
   * What is written on it, one line for each part (a page, a form, a question before something):
   * `[Simpan]` is pressed, `Nama: ___` is filled in. None when they may not open it.
   */
  readonly labels: readonly string[];
}

const fold = (text: string): string =>
  text.toLocaleLowerCase('id').replace(/[^\p{L}\p{N}]+/gu, ' ');

/** What a part of a screen says: its labels, a value it fills in shown as "…". */
function partText(line: string, said: Set<string>): string {
  const words = appWords();
  return line
    .split(' ')
    .flatMap((label) => {
      const [, kind = '', key = ''] = /^([!=#]?)(.+)$/.exec(label) ?? [];
      const raw: unknown = words.getResource('id', 'translation', key);
      if (typeof raw !== 'string') return [];
      const text = raw.replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '…').trim();
      // Little more than a value it fills in: there is nothing to look for on the screen.
      const bare = text.includes('…') && (text.match(/\p{L}{2,}/gu) ?? []).length < 2;
      if (bare || text.length > LABEL_CHARS || !/\p{L}/u.test(text) || said.has(text)) return [];
      said.add(text);
      return [kind === '!' ? `[${text}]` : kind === '=' ? `${text}: ___` : text];
    })
    .join(' | ');
}

/** How many of the words a text holds. */
const hits = (text: string, words: readonly string[]): number => {
  const folded = fold(text);
  return words.filter((word) => folded.includes(word)).length;
};

/** The parts of a screen, those that say the words first, up to a length. */
function labelsOf(
  screen: AppScreen,
  app: App,
  words: readonly string[],
  limit: number,
  onlyFound: boolean,
): { readonly labels: readonly string[]; readonly best: number; readonly often: number } {
  const said = new Set<string>();
  const parts = SCREEN_LABELS[screen][app]
    .map((line) => partText(line, said))
    .filter((text) => text !== '')
    .map((text, at) => ({ text, at, found: hits(text, words) }));
  const best = Math.max(0, ...parts.map((part) => part.found));
  // Among screens that say all the words, the one that says them most is the one about them.
  const lines = parts.flatMap(({ text }) => text.split(' | '));
  const often = lines.filter((line) => hits(line, words) > 0).length;
  const labels: string[] = [];
  let left = limit;
  for (const { text } of parts
    .filter((part) => !onlyFound || part.found === best)
    .sort((a, b) => b.found - a.found || a.at - b.at)) {
    if (left <= 0) break;
    labels.push(text.slice(0, left));
    left -= text.length;
  }
  return { labels, best, often };
}

/** The jobs whose holders may open a screen here, and those that hold each permission. */
async function jobsThatMay(
  db: TenantDb,
  storeKind: StoreKind,
): Promise<{
  readonly open: (screen: AppScreen) => string[];
  readonly held: ReadonlyMap<string, readonly string[]>;
}> {
  const roles = await db.selectFrom('roles').select(['id', 'name']).orderBy('name').execute();
  const grants = await db
    .selectFrom('rolePermissions')
    .select(['roleId', 'permissionId'])
    .execute();
  const opened = roles.map(({ id, name }) => {
    const held = new Set(grants.filter((one) => one.roleId === id).map((one) => one.permissionId));
    return {
      name: translateRoleKey(name),
      screens: openScreens({ storeKind, hasPermission: (permission) => held.has(permission) }),
    };
  });
  const held = new Map<string, string[]>();
  for (const { id, name } of roles) {
    for (const grant of grants) {
      if (grant.roleId !== id || grant.permissionId === PLATFORM_PERMISSION.chatReadAll) continue;
      held.set(grant.permissionId, [
        ...(held.get(grant.permissionId) ?? []),
        translateRoleKey(name),
      ]);
    }
  }
  return {
    open: (screen) => opened.filter((one) => one.screens.has(screen)).map((one) => one.name),
    held,
  };
}

/** What a permission lets one do, by its switch in the job editor; one kept for owners by its name. */
function workOf(permission: string): string {
  const switched = ROLE_ABILITIES.find((one) => one.permissionIds.includes(permission));
  const name: unknown =
    switched === undefined
      ? undefined
      : appWords().getResource('id', 'translation', `auth.roles.ability.${switched.id}`);
  return typeof name === 'string' ? name : permission;
}

/** What a module's work is also held to: goods returned are stock, a sale takes money. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  purchasing: ['inventory'],
  sales: ['inventory', 'money'],
  repair: ['money'],
};

/** The modules a screen's work belongs to: those whose words it is written in. */
const modulesOf = (screen: AppScreen, app: App): ReadonlySet<string> =>
  new Set(
    SCREEN_LABELS[screen][app].flatMap((line) =>
      line.split(' ').flatMap((label) => {
        const module = label.replace(/^[!=#]/, '').split('.')[0]!;
        return [module, ...(ALSO[module] ?? [])];
      }),
    ),
  );

/** On the phone these are not among the tabs. */
const IN_OWN_MENU: ReadonlySet<AppScreen> = new Set([
  ...SETTINGS_SCREENS,
  'attendance',
  'payroll',
  'audit',
  'clock',
  'ownPay',
  'practice',
]);

/** One screen by name, or the ones the words are written on; the person's own way to each. */
export async function appHelp(
  db: TenantDb,
  { screen, words = [] }: { readonly screen?: AppScreen; readonly words?: readonly string[] },
  person: Pick<AskPerson, 'storeId' | 'holds' | 'app'>,
): Promise<{
  /** What the words name that this person may not do there, with the jobs that may. */
  readonly theyMayNotDo?: readonly string[];
  readonly screens: readonly ScreenTold[];
  /** The words are not on the screen asked for: where they are. */
  readonly wordsAreOn?: readonly ScreenTold[];
}> {
  const { app, storeId } = person;
  appWords();
  const store = await db
    .selectFrom('stores')
    .select('kind')
    .where('id', '=', storeId)
    .executeTakeFirstOrThrow();
  const storeKind = StoreKindSchema.catch('store').parse(store.kind);
  const mayOpen = openScreens({
    storeKind,
    hasPermission: (permission) => person.holds(permission, storeId),
  });
  const jobs = await jobsThatMay(db, storeKind);
  const mayNot = (one: AppScreen): string[] => {
    const modules = modulesOf(one, app);
    return [...jobs.held].flatMap(([permission, who]) =>
      modules.has(permission.split('.')[0]!) && !person.holds(permission, storeId)
        ? [`${workOf(permission)}: only ${who.join(', ')}`]
        : [],
    );
  };
  const told = (one: AppScreen, labels: readonly string[]): ScreenTold => {
    const open = mayOpen.has(one);
    return {
      screen: one,
      title: screenTitle(one, app),
      where: screenTrail(one, app).join(' > '),
      theyMayOpenIt: open,
      ...(app === 'phone' && IN_OWN_MENU.has(one)
        ? { startsFrom: 'the menu under their own picture, top right' }
        : {}),
      ...(open ? { onlyOthersMay: mayNot(one) } : { whoMay: jobs.open(one) }),
      labels: open ? labels : [],
    };
  };
  const looked = words.map(fold).filter((word) => word.trim() !== '');
  const found = (except: AppScreen | null): ScreenTold[] =>
    APP_SCREENS.filter((one) => one !== except)
      .map((one) => ({
        one,
        ...labelsOf(one, app, looked, FOUND_CHARS, true),
        named: hits(screenTitle(one, app), looked),
      }))
      .filter(({ best, named }) => best + named > 0)
      // Where they can go themselves comes first.
      .sort(
        (a, b) =>
          b.best + b.named - (a.best + a.named) ||
          Number(mayOpen.has(b.one)) - Number(mayOpen.has(a.one)) ||
          b.often - a.often,
      )
      .slice(0, FOUND_MAX)
      .map(({ one, labels }) => told(one, labels));
  if (screen === undefined) return { screens: found(null) };
  const { labels, best } = labelsOf(screen, app, looked, SCREEN_CHARS, false);
  const wordsAreOn = looked.length > 0 && best === 0 ? found(screen) : [];
  const one = told(screen, labels);
  const refused = (one.onlyOthersMay ?? []).filter((work) => hits(work.split(':')[0]!, looked) > 0);
  return {
    ...(refused.length === 0 ? {} : { theyMayNotDo: refused }),
    screens: [one],
    ...(wordsAreOn.length === 0 ? {} : { wordsAreOn }),
  };
}

/** Whether an answer names a screen, so a button for it opens what is told of. */
export const namesScreen = (answer: string, screen: AppScreen, app: App): boolean => {
  appWords();
  return ` ${fold(answer)} `.includes(` ${fold(screenTitle(screen, app)).trim()} `);
};
