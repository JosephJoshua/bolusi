// Pembukuan › Untuk akuntan: the jurnal and buku besar of the days, for the accountant's Excel. The
// books are the ones Neraca saldo is read from (accountant.ts): Kas's lines and the owners', the
// stock's journal, notas for no order and the equipment's wear. Every entry has two equal sides, and
// each account's opening plus its entries is what Neraca saldo shows of it. What a supplier, a
// Gudang or a customer owes and is owed is one account here, as one entry often moves both.
//
// Stock is entered once a day for each kind of move. Over more than a month, so are charges and
// payments, which leaves a year's file a size a phone can write.
import type { JournalEntry, ReportJournal, ReportTerm } from '@bolusi/schemas';
import { monthAfter, monthEnd, monthStart, storeDayOf } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import type { StockAccount, StockEntry } from '@bolusi/modules/inventory';
import {
  BANK_FEE_KIND,
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  DRAWER_KIND,
  MONEY_PERMISSION,
  PROFIT_ACCOUNTS,
  SYSTEM_ACCOUNT,
  wornDown,
} from '@bolusi/modules/money';
import { sql } from 'kysely';

import { categoryLabels, dayStart } from '../ai/catalog.js';
import { equipmentOf, stockJournalOf } from '../ai/profit.js';
import { notasWithoutOrder, paidToGudangs } from './accountant.js';
import { profitStores, seesEachPay, seesPay } from './profit.js';
import { DAY_MS, type ReportScope } from './tables.js';
import { monthWords } from '../words.js';

/** The longest period whose charges and payments are entered one by one. */
const ONE_BY_ONE_DAYS = 31;

/** Entries a longer period adds up by day. */
const DAILY_KINDS: ReadonlySet<string> = new Set([
  'charge_recorded',
  'charge_reduced',
  'payment_received',
  'refund_paid',
  BANK_FEE_KIND,
]);

/**
 * Pay and kasbon: entered as one total a month in each store for whoever reads the books without
 * pay, so no entry says what one person got.
 */
const PAY_KINDS: ReadonlySet<string> = new Set(['salary_paid', 'kasbon_granted', 'kasbon_settled']);

type SystemAccount = (typeof SYSTEM_ACCOUNT)[keyof typeof SYSTEM_ACCOUNT];

/**
 * The journal's account each of the ledger's own is entered in. Those Laba rugi reads are entered
 * under its line, and those nothing posts to under what is not explained, as Neraca saldo has them.
 */
const ACCOUNT_OF = {
  [SYSTEM_ACCOUNT.staffAdvances]: 'acct.advances',
  [SYSTEM_ACCOUNT.prepaidCosts]: 'acct.prepaid',
  [SYSTEM_ACCOUNT.equipment]: 'acct.equipment',
  [SYSTEM_ACCOUNT.loanPayable]: 'acct.loans',
  [SYSTEM_ACCOUNT.ownerCapital]: 'acct.capital',
  [SYSTEM_ACCOUNT.ownerDraw]: 'acct.draw',
  [SYSTEM_ACCOUNT.openingBalance]: 'acct.opening',
  [SYSTEM_ACCOUNT.gudangPayable]: 'acct.gudangNet',
  [SYSTEM_ACCOUNT.payable]: 'acct.supplierNet',
  [SYSTEM_ACCOUNT.receivable]: 'acct.customerNet',
  [SYSTEM_ACCOUNT.customerDeposits]: 'acct.customerDeposits',
  // A swap's value goes from one sale to the other: the customer's side of both.
  [SYSTEM_ACCOUNT.exchangedSale]: 'acct.customerNet',
} as const satisfies Partial<Record<SystemAccount, ReportTerm>>;

/** Where each place a rupiah of stock can be is entered. */
const STOCK_ACCOUNT_OF: Readonly<Record<StockAccount, ReportTerm>> = {
  shelf: 'acct.shelf',
  transit: 'acct.transit',
  returns: 'acct.returns',
  suppliers: 'acct.supplierNet',
  between: 'acct.gudangNet',
  opening: 'acct.opening',
  // Not in Neraca saldo either, which shows what waits for a price as not explained.
  unpriced: 'acct.unexplained',
  parts: 'line.parts',
  goods: 'line.goods',
  stock: 'line.stock',
  shipped: 'line.shipped',
};

const STOCK_TERM: Readonly<Record<StockEntry['kind'], ReportTerm>> = {
  used: 'record.used',
  sold: 'record.sold',
  counted: 'record.count',
  repriced: 'record.repriced',
  received: 'record.received',
  sent: 'record.transferOut',
  lost: 'record.lost',
  found: 'record.found',
  credit: 'record.credit',
  unbilled: 'record.supplierReturn',
  shipped: 'record.transferOut',
};

/** The order accounts are listed in; drawers and banks lead. */
const ORDER: readonly ReportTerm[] = [
  'acct.cash',
  'acct.customerNet',
  'acct.advances',
  'acct.prepaid',
  'acct.shelf',
  'acct.returns',
  'acct.transit',
  'acct.equipment',
  'acct.supplierNet',
  'acct.gudangNet',
  'acct.loans',
  'acct.customerDeposits',
  'acct.capital',
  'acct.draw',
  'acct.opening',
  'acct.noOrder',
  'acct.unexplained',
  ...[...new Set(PROFIT_ACCOUNTS.values())].map((line) => `line.${line}` as const),
  'line.shipped',
  'line.parts',
  'line.goods',
  'line.stock',
  'line.depreciation',
];

const isProfit = (account: string): boolean => account.startsWith('line.');

/** The journal's account of a ledger line: a drawer's or bank's own, else a term. */
function accountOf(account: string, documentKind: string | null): string {
  if (account === CASH_ACCOUNT) return 'acct.cash';
  if (account.startsWith('account:')) return account;
  if (account === SYSTEM_ACCOUNT.receivable && documentKind === DEPOSIT_DOCUMENT_KIND) {
    return 'acct.customerDeposits';
  }
  const line = PROFIT_ACCOUNTS.get(account);
  if (line !== undefined) return `line.${line}`;
  return (ACCOUNT_OF as Readonly<Record<string, ReportTerm>>)[account] ?? 'acct.unexplained';
}

/** Kas's lines and the owners', with the document each is on. */
function documentLines(db: TenantDb) {
  const columns = [
    'storeId',
    'entryId',
    'account',
    'at',
    'debit',
    'credit',
    'documentKind',
  ] as const;
  return db
    .selectFrom('moneyLines')
    .select(columns)
    .unionAll(db.selectFrom('moneyOwnerLines').select(columns))
    .as('l');
}

/** The entries by key, each account's amounts on it added up. */
class Book {
  readonly #opening = new Map<string, number>();
  readonly #entries = new Map<
    string,
    Omit<JournalEntry, 'lines' | 'day'> & { at: number; readonly amounts: Map<string, number> }
  >();

  open(account: string, amount: number): void {
    // Income and costs of earlier days are the owner's by now, as Neraca saldo has them.
    const kept = isProfit(account) ? 'acct.opening' : account;
    this.#opening.set(kept, (this.#opening.get(kept) ?? 0) + amount);
  }

  /** Adds to the entry of `key`; the first call names it. */
  post(
    key: string,
    entry: Omit<JournalEntry, 'lines' | 'day'> & { readonly at: number },
    amounts: readonly (readonly [account: string, debit: number])[],
  ): void {
    const known = this.#entries.get(key) ?? { ...entry, amounts: new Map<string, number>() };
    known.at = Math.min(known.at, entry.at);
    for (const [account, debit] of amounts) {
      known.amounts.set(account, (known.amounts.get(account) ?? 0) + debit);
    }
    this.#entries.set(key, known);
  }

  /** An amount from one account to another, before the days or in them. */
  move(
    fromMs: number,
    key: string,
    entry: Omit<JournalEntry, 'lines' | 'day'> & { readonly at: number },
    amount: number,
    from: string,
    to: string,
  ): void {
    if (entry.at < fromMs) {
      this.open(from, -amount);
      this.open(to, amount);
    } else {
      this.post(key, entry, [
        [to, amount],
        [from, -amount],
      ]);
    }
  }

  /** What keeps an entry's or the opening's sides apart has a line that says so, as Neraca saldo's. */
  static #evened(amounts: Map<string, number>): Map<string, number> {
    const apart = [...amounts.values()].reduce((sum, amount) => sum + amount, 0);
    if (apart !== 0) {
      amounts.set('acct.unexplained', (amounts.get('acct.unexplained') ?? 0) - apart);
    }
    return amounts;
  }

  written(names: ReadonlyMap<string, string>): Pick<ReportJournal, 'accounts' | 'entries'> {
    Book.#evened(this.#opening);
    // What was put back at the same moment (a cancelled record) moved nothing.
    const entries = [...this.#entries.values()]
      .map((entry) => ({
        ...entry,
        amounts: [...Book.#evened(entry.amounts)].filter(([, amount]) => amount !== 0),
      }))
      .filter((entry) => entry.amounts.length > 0)
      .sort((a, b) => a.at - b.at);
    const used = new Set([
      ...[...this.#opening].flatMap(([account, amount]) => (amount === 0 ? [] : [account])),
      ...entries.flatMap((entry) => entry.amounts.map(([account]) => account)),
    ]);
    const rank = (account: string) => {
      const at = ORDER.indexOf(account as ReportTerm);
      return at < 0 ? 0.5 : at;
    };
    const accounts = [...used].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (names.get(a) ?? '').localeCompare(names.get(b) ?? '') ||
        (a < b ? -1 : 1),
    );
    const at = new Map(accounts.map((account, index) => [account, index] as const));
    return {
      accounts: accounts.map((account) => ({
        ...(account.startsWith('account:')
          ? { label: names.get(account) ?? account }
          : { label: '', term: account as ReportTerm }),
        opening: this.#opening.get(account) ?? 0,
      })),
      entries: entries.map(({ at: moment, amounts, ...entry }) => ({
        ...entry,
        day: storeDayOf(moment),
        // Debits first, as a journal is read.
        lines: amounts
          .sort(([a, x], [b, y]) => Number(x < 0) - Number(y < 0) || at.get(a)! - at.get(b)!)
          .map(([account, amount]) => [at.get(account)!, amount] as [number, number]),
      })),
    };
  }
}

/**
 * Whether the person may take the journal: it shows pay and every store's costs, so it needs both in
 * every store the report reads.
 */
export async function readsJournal(scope: ReportScope): Promise<boolean> {
  const { ids } = await profitStores(scope);
  return ids.length > 0 && ids.length === scope.storeIds.length && (await seesPay(scope));
}

/** What a record is about: its document, else its category and why. */
function aboutOf(row: {
  readonly documentLabel: string | null;
  readonly category: string | null;
  readonly name: string | null;
  readonly reason: string | null;
  readonly taxMonth: string | null;
}): string | null {
  return (
    [
      row.documentLabel,
      row.name,
      row.category,
      row.reason,
      row.taxMonth === null ? null : monthWords(row.taxMonth),
    ]
      .filter((part) => part !== null && part !== '')
      .join(' · ') || null
  );
}

/** The jurnal of the days, each account with what it held before them. */
export async function journalOf(db: TenantDb, scope: ReportScope): Promise<ReportJournal> {
  const { ids, combined } = await profitStores(scope);
  const { fromMs } = scope.now;
  const before = Math.min(scope.now.beforeMs, scope.nowMs);
  const daily = scope.now.beforeMs - fromMs > ONE_BY_ONE_DAYS * DAY_MS;
  const payTogether = !(await seesEachPay(scope));
  // What the owners' book names (a loan, equipment) is for whoever records or reads that book.
  const ownBooks = await scope.readable(MONEY_PERMISSION.recordAccountMoney);
  const seesNames = (storeId: string) => ownBooks.has(storeId) || scope.books.has(storeId);
  const book = new Book();

  const opening = await db
    .selectFrom(documentLines(db))
    .select(['account', 'documentKind', sql<string>`SUM(debit - credit)`.as('balance')])
    .where('storeId', 'in', ids)
    .where('at', '<', String(fromMs))
    .groupBy(['account', 'documentKind'])
    .execute();
  for (const row of opening) {
    book.open(accountOf(row.account, row.documentKind), Number(row.balance));
  }

  const accounts = await db.selectFrom('moneyAccounts').select(['id', 'name', 'kind']).execute();
  const banks = new Set(
    accounts.flatMap((row) => (row.kind === DRAWER_KIND ? [] : [`account:${row.id}`])),
  );
  const costNames = await categoryLabels(db, 'expense');
  const incomeNames = await categoryLabels(db, 'income');
  const lines = await db
    .selectFrom(documentLines(db))
    .leftJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .leftJoin('moneyOwnerEntries as o', 'o.id', 'l.entryId')
    .select([
      'l.storeId',
      'l.entryId',
      'l.account',
      'l.at',
      'l.documentKind',
      sql<string>`l.debit - l.credit`.as('amount'),
      sql<string | null>`COALESCE(e.kind, o.kind)`.as('kind'),
      'e.subKind',
      'e.drawer',
      'e.documentLabel',
      'e.category',
      'e.reason',
      'o.name',
      'o.taxMonth',
      sql<boolean>`COALESCE(l.at > COALESCE(e.created_at, o.created_at)
        AND l.at = COALESCE(e.voided_at, o.voided_at), false)`.as('reversed'),
    ])
    .where('l.storeId', 'in', ids)
    .where('l.at', '>=', String(fromMs))
    // The months a cost was paid for count to the end of the last day, as Laba rugi has them.
    .where(
      sql<boolean>`l.at < CASE WHEN e.cost_months > 1 THEN ${String(scope.now.beforeMs)}::bigint
        ELSE ${String(before)}::bigint END`,
    )
    .orderBy('l.at')
    .orderBy('l.entryId')
    .execute();
  for (const row of lines) {
    const at = Number(row.at);
    const kind = row.kind ?? '';
    const monthly = payTogether && PAY_KINDS.has(kind);
    const summed = monthly || (daily && DAILY_KINDS.has(kind));
    const day = storeDayOf(at);
    const names = row.subKind === 'income' ? incomeNames : costNames;
    book.post(
      summed
        ? `${row.storeId}:${monthly ? day.slice(0, 7) : `${day}:${String(row.reversed)}`}:${kind}`
        : `${row.entryId}:${row.at}`,
      {
        at,
        storeId: row.storeId,
        kind,
        ...(row.subKind === null ? {} : { subKind: row.subKind }),
        ...(!monthly && row.drawer !== null && banks.has(row.drawer) ? { throughBank: true } : {}),
        ...(row.reversed && !monthly ? { reversed: true } : {}),
        about: summed
          ? null
          : aboutOf({
              ...row,
              name: seesNames(row.storeId) ? row.name : null,
              category: row.category === null ? null : (names.get(row.category) ?? null),
            }),
      },
      [[accountOf(row.account, row.documentKind), Number(row.amount)]],
    );
  }

  const { entries } = await stockJournalOf(db, ids, { combined });
  for (const { storeId, kind, at, from, to, amount } of entries) {
    if (at >= before) continue;
    const term = STOCK_TERM[kind];
    book.move(
      fromMs,
      `${storeId}:${storeDayOf(at)}:${term}`,
      { at, storeId, term, about: null },
      amount,
      STOCK_ACCOUNT_OF[from],
      STOCK_ACCOUNT_OF[to],
    );
  }

  for (const [index, nota] of (await notasWithoutOrder(db, ids, before)).entries()) {
    book.move(
      fromMs,
      `nota:${String(index)}`,
      { at: nota.at, storeId: nota.storeId, term: 'record.nota', about: nota.number },
      nota.amount,
      'acct.supplierNet',
      nota.opening ? 'acct.opening' : 'acct.noOrder',
    );
  }

  for (const [index, paid] of (await paidToGudangs(db, ids, before)).entries()) {
    book.move(
      fromMs,
      `gudang:${String(index)}`,
      { at: paid.at, storeId: paid.storeId, term: 'record.gudangToOwner', about: null },
      paid.amount,
      'acct.gudangNet',
      'acct.draw',
    );
  }

  // Equipment wears down by the moment; it is entered on the last day of each month, or of the days.
  for (const one of await equipmentOf(db, ids, before)) {
    const earlier = wornDown(one, fromMs);
    book.open('acct.equipment', -earlier);
    book.open('line.depreciation', earlier);
    let since = fromMs;
    for (let month = storeDayOf(fromMs).slice(0, 7); since < scope.now.beforeMs;) {
      const until = Math.min(dayStart(monthEnd(month)) + DAY_MS, scope.now.beforeMs);
      const worn = wornDown(one, until) - wornDown(one, since);
      if (worn > 0) {
        book.post(
          `worn:${one.storeId}:${month}`,
          { at: until - 1, storeId: one.storeId, term: 'line.depreciation', about: null },
          [
            ['line.depreciation', worn],
            ['acct.equipment', -worn],
          ],
        );
      }
      month = monthAfter(month);
      since = dayStart(monthStart(month));
    }
  }

  return {
    daily,
    ...book.written(new Map(accounts.map((row) => [`account:${row.id}`, row.name] as const))),
  };
}
