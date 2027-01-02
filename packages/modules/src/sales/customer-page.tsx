// Pelanggan, the same on the phone and the PC (owner decision 2026-12-09): the store's customers,
// searched by name or number, and one customer's page with their servisan, what they bought, the
// price category they buy at, their bon limit and the bon they still owe. Each app only draws it.
import { useState } from 'react';

import type { Synonyms } from '@bolusi/core';
import {
  amountDigits,
  formatDay,
  formatMoney,
  formatPhone,
  joinFactsWhole,
  keepCodeWhole,
} from '@bolusi/i18n';

import { REPAIR_PERMISSION } from '../repair/constants.js';
import { normalizePhone, phoneInvalid } from '../repair/contact.js';
import { useRepairRuntime } from '../repair/runtime.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import type { Sheet } from '../screen-kit/sheet.js';
import { tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { parseRupiah } from '../shared/rupiah.js';

import { categoryName } from './category-settings.js';
import { MAX_BON_LIMIT, SALES_PERMISSION } from './constants.js';
import type { CustomerListRow, CustomerRow, CustomerSaleRow } from './customers.js';
import { returnedFlag, type SaleFlag } from './history.js';
import { tsales, type SalesKey } from './i18n.js';
import { quoteLive } from './machine.js';
import { useNumberHolders } from './number-holder.js';
import type { PriceCategoryRow, SaleCustomerRow } from './queries.js';
import type { QuoteRow } from './quotes.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';

/** The customer as Jual and an intake take them. */
export function buyerOf(row: SaleCustomerRow): SaleCustomerRow {
  const { id, name, phone, categoryId } = row;
  return { id, name, phone, categoryId };
}

/** The store's customers, kept live, last seen first; a new `retry` reads them again. */
export function useCustomers(retry = 0): QueryState<readonly CustomerListRow[]> {
  return useSalesQuery(async (rt) => (await rt.query('customers', {})).rows, `customers:${retry}`);
}

/** One customer, kept live; null when this store has no such customer. */
export function useCustomer(customerId: string, retry = 0): QueryState<CustomerRow | null> {
  return useSalesQuery(
    async (rt) => (await rt.query('customer', { customerId })).rows[0] ?? null,
    `customer:${customerId}:${retry}`,
  );
}

/**
 * The quotes and link orders still waiting for one customer, newest first; one that was sold is
 * listed with what they bought.
 */
export function useCustomerQuotes(
  row: Pick<CustomerRow, 'id' | 'joined'> | null,
  now: () => number,
): readonly QuoteRow[] {
  const query = useSalesQuery(
    async (rt) => (await rt.query('quotes', { now: now() })).rows,
    'customerQuotes',
  );
  if (row === null || query.status !== 'ready') return [];
  const ids = new Set([row.id, ...row.joined.map((record) => record.id)]);
  return query.data.filter((quote) => ids.has(quote.customerId) && quoteLive(quote.status));
}

/** What one customer bought here, newest first. */
export function useCustomerSales(customerId: string): QueryState<readonly CustomerSaleRow[]> {
  return useSalesQuery(
    async (rt) => (await rt.query('customerSales', { customerId })).rows,
    `customerSales:${customerId}`,
  );
}

/** A category's name by id, from the list; null for Umum, which a row does not repeat. */
export function categoryLabel(
  categories: readonly PriceCategoryRow[],
  categoryId: string,
): string | null {
  const row = categories.find((one) => one.id === categoryId);
  return row === undefined || row.isUmum ? null : categoryName(row);
}

export type CustomerColumn = 'name' | 'repairs' | 'purchases' | 'lastAt' | 'owed' | 'deposit';

/**
 * Which customers the list shows: everyone, those still owing ("Belum lunas"), or those with a
 * deposit left ("Ada titipan").
 */
/**
 * `followUp`: the customers due a message after pickup (repair follow-ups.ts), and `toBill` those to
 * bill today (billing-due.ts): worklists, not narrowings.
 */
export type CustomersShown = 'all' | 'owing' | 'deposit' | CustomerWork;
export type CustomerWork = 'followUp' | 'toBill';
export const CUSTOMERS_SHOWN: readonly CustomersShown[] = [
  'all',
  'owing',
  'toBill',
  'followUp',
  'deposit',
];
export const CUSTOMERS_SHOWN_LABEL = {
  all: 'sales.customerList.showAll',
  owing: 'sales.customerList.showOwing',
  deposit: 'sales.customerList.showDeposit',
  followUp: 'sales.customerList.showFollowUp',
  toBill: 'sales.customerList.showToBill',
} as const satisfies Record<CustomersShown, SalesKey>;

/** What an empty "Belum lunas" or "Ada titipan" list says. */
export const CUSTOMERS_SHOWN_NONE = {
  all: 'sales.customerList.empty',
  owing: 'sales.customerList.noneOwing',
  deposit: 'sales.customerList.noneDeposit',
  followUp: 'sales.customerList.noneFollowUp',
  toBill: 'sales.customerList.noneToBill',
} as const satisfies Record<CustomersShown, SalesKey>;

type ShownRow = Pick<CustomerListRow, 'owed' | 'deposit'>;

const SHOWN_TEST: Readonly<Record<CustomersShown, (row: ShownRow) => boolean>> = {
  all: () => true,
  owing: (row) => row.owed > 0,
  deposit: (row) => row.deposit > 0,
  followUp: () => false,
  toBill: () => false,
};

export function customersShown<T extends ShownRow>(
  rows: readonly T[],
  shown: CustomersShown,
): readonly T[] {
  return shown === 'all' ? rows : rows.filter(SHOWN_TEST[shown]);
}

/**
 * The choices worth offering: "Semua" and each narrowing some customer fits (or the one picked),
 * and each worklist while it has work (`waiting`). A single choice is no choice, so the screens draw
 * none then.
 */
export function customersShownOptions(
  rows: readonly ShownRow[] | null,
  picked: CustomersShown,
  waiting: Readonly<Partial<Record<CustomerWork, number>>> = {},
): readonly CustomersShown[] {
  return CUSTOMERS_SHOWN.filter(
    (value) =>
      value === 'all' ||
      value === picked ||
      (value === 'followUp' || value === 'toBill'
        ? (waiting[value] ?? 0) > 0
        : (rows ?? []).some(SHOWN_TEST[value])),
  );
}

type SearchedCustomer = Pick<CustomerListRow, 'id' | 'name' | 'phone' | 'joined'>;

/** A number as people type it: 0812…, 62812… (or +62) and 812…. */
function numberCodes(phone: string): string[] {
  const local = normalizePhone(phone) ?? '';
  const digits = local.replace(/\D/g, '');
  return local.startsWith('0') ? [digits, `62${digits.slice(1)}`, digits.slice(1)] : [digits];
}

/** What a customer is found by: the names and numbers of every record of theirs. */
function customerDocument(row: SearchedCustomer): {
  readonly text: readonly string[];
  readonly codes: readonly string[];
} {
  const records = [row, ...row.joined];
  return {
    text: records.map((one) => one.name),
    codes: records.flatMap((one) => (one.phone === null ? [] : numberCodes(one.phone))),
  };
}

/** The customers found by what was typed, best first, wherever customers are searched. */
export function customersFound<T extends SearchedCustomer>(
  rows: readonly T[],
  text: string,
  synonyms: Synonyms,
  limit = Number.MAX_SAFE_INTEGER,
): readonly T[] {
  return viewRows(
    rows,
    tableView<Record<string, never>>({}, { text, pageSize: limit }),
    { id: (row) => row.id, document: customerDocument, value: () => null },
    synonyms,
  ).rows;
}

/**
 * A worklist's rows of the customers a search finds, in their own order. Until the customers are
 * read, all of them.
 */
export function workMatching<T extends { readonly customerId: string }>(
  rows: readonly T[],
  customers: readonly SearchedCustomer[] | null,
  text: string,
  synonyms: Synonyms,
): readonly T[] {
  if (text.trim() === '' || customers === null) return rows;
  const found = new Set(
    customersFound(customers, text, synonyms).flatMap((row) => [
      row.id,
      ...row.joined.map((one) => one.id),
    ]),
  );
  return rows.filter((row) => found.has(row.customerId));
}

/**
 * What a list narrowed to some customers says when a search finds nobody in it but does find
 * customers outside it; null when the search has nobody to offer.
 */
export function foundOutside(
  everyone: readonly SearchedCustomer[] | null,
  which: CustomersShown,
  text: string,
  synonyms: Synonyms,
): string | null {
  if (which === 'all' || everyone === null || text.trim() === '') return null;
  const count = customersFound(everyone, text, synonyms).length;
  return count === 0
    ? null
    : tsales('sales.customerList.foundOutside', {
        list: tsales(CUSTOMERS_SHOWN_LABEL[which]),
        count,
      });
}

/** Searched by name or number; a number matches however it is written ("+62 812 3" finds 0812-3...). */
export function customerSearch(): RowsHow<CustomerListRow, Record<string, never>, CustomerColumn> {
  return {
    id: (row) => row.id,
    document: customerDocument,
    value: (row, column) => {
      switch (column) {
        case 'name':
          return row.name.toLocaleLowerCase('id');
        case 'repairs':
          return row.repairs;
        case 'purchases':
          return row.purchases;
        case 'lastAt':
          return row.lastAt;
        case 'owed':
          return row.owed;
        case 'deposit':
          return row.deposit;
      }
    },
  };
}

/** "3 servisan · 2 pembelian"; nothing when they have neither yet. */
function visitFacts(row: Pick<CustomerListRow, 'repairs' | 'purchases'>): string[] {
  return [
    ...(row.repairs > 0 ? [tsales('sales.customerList.repairs', { count: row.repairs })] : []),
    ...(row.purchases > 0
      ? [tsales('sales.customerList.purchases', { count: row.purchases })]
      : []),
  ];
}

/** A list row's line under the name: each fact kept whole, the line wrapping between them. */
export function customerRowDetails(
  row: Pick<CustomerListRow, 'phone' | 'categoryId' | 'repairs' | 'purchases' | 'deposit' | 'owed'>,
  categories: readonly PriceCategoryRow[],
): string {
  return joinFactsWhole(customerRowFacts(row, categories));
}

export function customerRowFacts(
  row: Pick<CustomerListRow, 'phone' | 'categoryId' | 'repairs' | 'purchases' | 'deposit' | 'owed'>,
  categories: readonly PriceCategoryRow[],
): string[] {
  // What they owe sits beside the name, else what they left with the store; a deposit beside
  // a debt goes on the line under it.
  return [
    ...detailFacts({ ...row, owed: 0 }, categories),
    ...(row.deposit > 0 && row.owed > 0
      ? [tsales('sales.customerList.depositShort', { amount: formatMoney(row.deposit) })]
      : []),
    ...visitFacts(row),
  ];
}

/** The other names a customer goes by, so a search for one shows why this row came up. */
export function joinedFacts(row: Pick<CustomerListRow, 'name' | 'joined'>): string[] {
  const names = new Set(row.joined.map((one) => one.name).filter((name) => name !== row.name));
  return names.size === 0 ? [] : [tsales('sales.join.also', { names: [...names].join(', ') })];
}

function detailFacts(
  row: Pick<CustomerListRow, 'phone' | 'categoryId' | 'owed'>,
  categories: readonly PriceCategoryRow[],
): string[] {
  const category = categoryLabel(categories, row.categoryId);
  return [
    ...(row.phone === null ? [] : [formatPhone(row.phone)]),
    ...(category === null ? [] : [category]),
    ...(row.owed > 0
      ? [tsales('sales.customerList.owedShort', { amount: formatMoney(row.owed) })]
      : []),
  ];
}

/** "Unduh Excel" of the list: what an owner keeps of their customers. */
export function customerSheet(
  title: string,
  categories: readonly PriceCategoryRow[],
): Sheet<CustomerListRow> {
  return {
    title,
    columns: [
      { kind: 'text', header: tsales('sales.customerList.col.name'), value: (row) => row.name },
      { kind: 'text', header: tsales('sales.customerList.col.phone'), value: (row) => row.phone },
      {
        kind: 'text',
        header: tsales('sales.customerList.col.category'),
        value: (row) => {
          const category = categories.find((one) => one.id === row.categoryId);
          return category === undefined ? null : categoryName(category);
        },
      },
      {
        kind: 'count',
        header: tsales('sales.customerList.col.repairs'),
        value: (row) => row.repairs,
      },
      {
        kind: 'count',
        header: tsales('sales.customerList.col.purchases'),
        value: (row) => row.purchases,
      },
      { kind: 'date', header: tsales('sales.customerList.col.lastAt'), value: (row) => row.lastAt },
      { kind: 'rp', header: tsales('sales.customerList.col.owed'), value: (row) => row.owed },
      {
        kind: 'rp',
        header: tsales('sales.customerList.col.deposit'),
        value: (row) => row.deposit,
      },
    ],
  };
}

export interface CustomerSaleLine {
  readonly id: string;
  /** What was bought: "Tempered glass A15, Casing A15". */
  readonly label: string;
  /** When and which sale. */
  readonly detail: string;
  /** What the sale came to, as Riwayat lists it. */
  readonly amount: number;
  /** "Retur Rp 45.000" or "Ditukar …" when some or all of it came back. */
  readonly flag: SaleFlag | null;
  /** "Total sekarang Rp 105.000": what they kept of it, once something came back. */
  readonly now: string | null;
}

export function customerSaleLine(row: CustomerSaleRow): CustomerSaleLine {
  return {
    id: row.id,
    label:
      row.items.length > 1
        ? tsales('sales.customerList.saleMore', {
            first: row.items[0] ?? '',
            count: row.items.length - 1,
          })
        : (row.items[0] ?? ''),
    detail: joinFactsWhole([formatDay(row.soldAt), keepCodeWhole(row.saleNumber)]),
    amount: row.total,
    flag: returnedFlag(row),
    now:
      row.returned === 0
        ? null
        : tsales('sales.history.nowOf', { amount: formatMoney(row.total - row.returned) }),
  };
}

/** The sales and servisan among what they owe, by id, so their lists say which are not paid yet. */
export function owingIds(debts: readonly { readonly documentId: string }[]): ReadonlySet<string> {
  return new Set(debts.map((debt) => debt.documentId));
}

/** The bon limit in words: none, their own, or their category's. */
export function bonLimitText(row: Pick<CustomerRow, 'bonLimit' | 'ownBonLimit'>): string {
  if (row.ownBonLimit !== null) {
    return row.ownBonLimit === 0
      ? tsales('sales.customerList.bonNone')
      : tsales('sales.customerList.bonOwn', { amount: formatMoney(row.ownBonLimit) });
  }
  return row.bonLimit === 0
    ? tsales('sales.customerList.bonNone')
    : tsales('sales.customerList.bonFromCategory', { amount: formatMoney(row.bonLimit) });
}

/** What their category allows, shown while their own limit is typed. */
export function categoryBonText(
  row: Pick<CustomerRow, 'categoryId'>,
  categories: readonly PriceCategoryRow[],
): string {
  const category = categories.find((one) => one.id === row.categoryId);
  const limit = category?.bonLimit ?? 0;
  return tsales('sales.customerList.bonHint', {
    category: category === undefined ? tsales('sales.category.umum') : categoryName(category),
    amount: limit === 0 ? tsales('sales.customerList.bonNone') : formatMoney(limit),
  });
}

/** A category's bon limit beside its name in the pick. */
export function categoryBonOption(category: Pick<PriceCategoryRow, 'bonLimit'>): string {
  return category.bonLimit > 0
    ? tsales('sales.customerList.bonOf', { amount: formatMoney(category.bonLimit) })
    : tsales('sales.customerList.bonNone');
}

/** Changing what a customer buys at: their category (owner, Manajer) and own bon limit (owner). */
export interface CustomerTermsForm {
  readonly runner: ActionRunner;
  readonly canSetCategory: boolean;
  readonly canSetBon: boolean;
  /** Null puts them back at Umum. */
  readonly setCategory: (categoryId: string | null, onDone: () => void) => void;
  /** Their category's limit, their own amount, or no bon at all. */
  readonly bonMode: BonMode;
  readonly setBonMode: (mode: BonMode) => void;
  /** Their own limit as typed, digits only; used when `bonMode` is 'own'. */
  readonly bonDigits: string;
  readonly setBonDigits: (digits: string) => void;
  /** Starts the choice and the field at what is in force for them. */
  readonly startBon: (row: Pick<CustomerRow, 'ownBonLimit'>) => void;
  /** The choice can be saved: an own limit needs an amount above zero. */
  readonly bonReady: boolean;
  /** Changed from `startBon`. */
  readonly bonDirty: boolean;
  readonly saveBon: (onDone: () => void) => void;
}

/** A customer's bon limit: as their category gives, their own amount, or none. */
export type BonMode = 'category' | 'own' | 'none';
export const BON_MODES: readonly BonMode[] = ['category', 'own', 'none'];
export const BON_MODE_LABEL = {
  category: 'sales.customerList.bonModeCategory',
  own: 'sales.customerList.bonModeOwn',
  none: 'sales.customerList.bonModeNone',
} as const satisfies Record<BonMode, SalesKey>;

function bonModeOf(ownBonLimit: number | null): BonMode {
  return ownBonLimit === null ? 'category' : ownBonLimit === 0 ? 'none' : 'own';
}

export function useCustomerTermsForm(customerId: string): CustomerTermsForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [bonDigits, setBon] = useState('');
  const [bonMode, setBonMode] = useState<BonMode>('category');
  const [startedAt, setStartedAt] = useState<{ mode: BonMode; digits: string } | null>(null);
  const own = parseRupiah(bonDigits, MAX_BON_LIMIT);
  const bonLimit = (value: number | null, onDone: () => void): void => {
    void runner
      .run(() => runtime.run('setCustomerBonLimit', { customerId, bonLimit: value }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    canSetCategory: runtime.hasPermission(SALES_PERMISSION.setCustomerCategory),
    canSetBon: runtime.hasPermission(SALES_PERMISSION.setBonLimit),
    setCategory: (categoryId, onDone) => {
      void runner
        .run(() => runtime.run('setCustomerCategory', { customerId, categoryId }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
    bonMode,
    setBonMode,
    bonDigits,
    setBonDigits: (digits) => setBon(amountDigits(digits)),
    startBon: (row) => {
      const mode = bonModeOf(row.ownBonLimit);
      const digits = mode === 'own' ? String(row.ownBonLimit) : '';
      setBonMode(mode);
      setBon(digits);
      setStartedAt({ mode, digits });
    },
    bonReady: bonMode !== 'own' || (own !== null && own > 0),
    bonDirty:
      startedAt !== null &&
      (bonMode !== startedAt.mode || (bonMode === 'own' && bonDigits !== startedAt.digits)),
    saveBon: (onDone) => {
      if (bonMode === 'category') bonLimit(null, onDone);
      else if (bonMode === 'none') bonLimit(0, onDone);
      else if (own !== null && own > 0) bonLimit(own, onDone);
    },
  };
}

/** Fixing a customer's name or number (owners and Manajer): a number is changed, never removed. */
export interface CustomerEditForm {
  readonly canEdit: boolean;
  readonly runner: ActionRunner;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly phone: string;
  readonly setPhone: (phone: string) => void;
  /** What is wrong with the number typed, in words; null when it may be saved. */
  readonly phoneProblem: string | null;
  /** The other customers who have the number typed; it may still be saved. */
  readonly holders: readonly { readonly id: string; readonly name: string }[];
  readonly changed: boolean;
  readonly ready: boolean;
  /** Starts the fields at their name and number. */
  readonly start: (row: Pick<CustomerRow, 'id' | 'name' | 'phone'>) => void;
  readonly save: (row: Pick<CustomerRow, 'id' | 'name' | 'phone'>, onDone: () => void) => void;
}

export function useCustomerEditForm(): CustomerEditForm {
  const repair = useRepairRuntime();
  const runner = useActionRunner();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [was, setWas] = useState<{ id: string; phone: string | null; name: string } | null>(null);
  const holders = useNumberHolders(phone, was?.id ?? null);
  const typedPhone = phone.trim() === '' ? null : phone.trim();
  const phoneProblem =
    typedPhone === null
      ? was !== null && was.phone !== null
        ? tsales('sales.customerList.phoneKept')
        : null
      : phoneInvalid(typedPhone)
        ? tsales('sales.customers.phoneInvalid')
        : null;
  const newName = was !== null && name.trim() !== was.name;
  const newPhone = was !== null && normalizePhone(phone) !== (was.phone ?? null);
  const changed = newName || newPhone;
  return {
    canEdit: repair.hasPermission(REPAIR_PERMISSION.editCustomer),
    runner,
    name,
    setName,
    phone,
    setPhone,
    phoneProblem,
    holders: normalizePhone(phone) === normalizePhone(was?.phone ?? '') ? [] : holders,
    changed,
    ready: changed && name.trim() !== '' && phoneProblem === null,
    start: (row) => {
      setName(row.name);
      setPhone(row.phone ?? '');
      setWas({ id: row.id, name: row.name, phone: row.phone });
      runner.clearError();
    },
    save: (row, onDone) => {
      if (name.trim() === '' || phoneProblem !== null) return;
      void runner
        .run(() =>
          repair.run('editCustomer', {
            customerId: row.id,
            // What was left as it opened stays what the record says by now.
            name: newName ? name.trim() : row.name,
            phone: newPhone ? typedPhone : row.phone,
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
