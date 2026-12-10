// Pelanggan, the same on the phone and the PC (owner decision 2026-12-09): the store's customers,
// searched by name or number, and one customer's page with their servisan, what they bought, the
// price category they buy at, their bon limit and the bon they still owe. Each app only draws it.
import { useState } from 'react';

import { formatDate, formatMoney, formatPhone, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';

import { REPAIR_PERMISSION } from '../repair/constants.js';
import { normalizePhone, phoneInvalid } from '../repair/contact.js';
import { useRepairRuntime } from '../repair/runtime.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import type { Sheet } from '../screen-kit/sheet.js';
import type { RowsHow } from '../screen-kit/table-view.js';
import { parseRupiah } from '../shared/rupiah.js';

import { categoryName } from './category-settings.js';
import { MAX_BON_LIMIT, SALES_PERMISSION } from './constants.js';
import type { CustomerListRow, CustomerRow, CustomerSaleRow } from './customers.js';
import { tsales } from './i18n.js';
import type { PriceCategoryRow } from './queries.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';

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

export type CustomerColumn = 'name' | 'repairs' | 'purchases' | 'lastAt' | 'bonOwed';

/** Searched by name or number; a number matches by its digits too ("0812 3" finds 0812-3...). */
export function customerSearch(): RowsHow<CustomerListRow, Record<string, never>, CustomerColumn> {
  return {
    id: (row) => row.id,
    document: (row) => ({
      text: [row.name],
      codes: row.phone === null ? [] : [row.phone, row.phone.replace(/\D/g, '')],
    }),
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
        case 'bonOwed':
          return row.bonOwed;
      }
    },
  };
}

/** "3 servisan · 2 pembelian"; nothing when they have neither yet. */
export function customerVisits(row: Pick<CustomerListRow, 'repairs' | 'purchases'>): string {
  return joinFactsWhole([
    ...(row.repairs > 0 ? [tsales('sales.customerList.repairs', { count: row.repairs })] : []),
    ...(row.purchases > 0
      ? [tsales('sales.customerList.purchases', { count: row.purchases })]
      : []),
  ]);
}

/** The number, the category and any bon still owed, as a row shows them under the name. */
export function customerDetails(
  row: Pick<CustomerListRow, 'phone' | 'categoryId' | 'bonOwed'>,
  categories: readonly PriceCategoryRow[],
): string {
  const category = categoryLabel(categories, row.categoryId);
  return joinFactsWhole([
    ...(row.phone === null ? [] : [formatPhone(row.phone)]),
    ...(category === null ? [] : [category]),
    ...(row.bonOwed > 0
      ? [tsales('sales.customerList.owesShort', { amount: formatMoney(row.bonOwed) })]
      : []),
  ]);
}

/** What they still owe on bon here: "Rp 150.000", past their limit said so; "Tidak ada" at none. */
export function bonOwedText(row: Pick<CustomerListRow, 'bonOwed' | 'bonLimit'>): {
  readonly text: string;
  readonly over: boolean;
} {
  if (row.bonOwed === 0) return { text: tsales('sales.customerList.owesNone'), over: false };
  const over = row.bonOwed > row.bonLimit;
  return {
    text: over
      ? tsales('sales.customerList.owesOver', { amount: formatMoney(row.bonOwed) })
      : formatMoney(row.bonOwed),
    over,
  };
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
      { kind: 'rp', header: tsales('sales.customerList.col.bonOwed'), value: (row) => row.bonOwed },
    ],
  };
}

export interface CustomerSaleLine {
  readonly id: string;
  /** What was bought: "Tempered glass A15, Casing A15". */
  readonly label: string;
  /** When and which sale. */
  readonly detail: string;
  readonly amount: number;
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
    detail: joinFactsWhole([formatDate(row.soldAt), keepCodeWhole(row.saleNumber)]),
    amount: row.total,
  };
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
  /** The bon limit as typed, digits only; empty gives them their category's again. */
  readonly bonDigits: string;
  readonly setBonDigits: (digits: string) => void;
  /** Starts the bon field at what is in force for them. */
  readonly startBon: (row: Pick<CustomerRow, 'ownBonLimit'>) => void;
  readonly saveBon: (onDone: () => void) => void;
  readonly clearBon: (onDone: () => void) => void;
}

export function useCustomerTermsForm(customerId: string): CustomerTermsForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [bonDigits, setBon] = useState('');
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
    bonDigits,
    setBonDigits: (digits) => setBon(digits.replace(/\D/g, '')),
    startBon: (row) => setBon(row.ownBonLimit === null ? '' : String(row.ownBonLimit)),
    saveBon: (onDone) => bonLimit(parseRupiah(bonDigits, MAX_BON_LIMIT), onDone),
    clearBon: (onDone) => bonLimit(null, onDone),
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
  readonly changed: boolean;
  readonly ready: boolean;
  /** Starts the fields at their name and number. */
  readonly start: (row: Pick<CustomerRow, 'name' | 'phone'>) => void;
  readonly save: (row: Pick<CustomerRow, 'id' | 'name' | 'phone'>, onDone: () => void) => void;
}

export function useCustomerEditForm(): CustomerEditForm {
  const repair = useRepairRuntime();
  const runner = useActionRunner();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [was, setWas] = useState<{ name: string; phone: string | null } | null>(null);
  const typedPhone = phone.trim() === '' ? null : phone.trim();
  const phoneProblem =
    typedPhone === null
      ? was !== null && was.phone !== null
        ? tsales('sales.customerList.phoneKept')
        : null
      : phoneInvalid(typedPhone)
        ? tsales('sales.customers.phoneInvalid')
        : null;
  const changed =
    was !== null && (name.trim() !== was.name || normalizePhone(phone) !== (was.phone ?? null));
  return {
    canEdit: repair.hasPermission(REPAIR_PERMISSION.editCustomer),
    runner,
    name,
    setName,
    phone,
    setPhone,
    phoneProblem,
    changed,
    ready: changed && name.trim() !== '' && phoneProblem === null,
    start: (row) => {
      setName(row.name);
      setPhone(row.phone ?? '');
      setWas({ name: row.name, phone: row.phone });
      runner.clearError();
    },
    save: (row, onDone) => {
      if (name.trim() === '' || phoneProblem !== null) return;
      void runner
        .run(() =>
          repair.run('editCustomer', { customerId: row.id, name: name.trim(), phone: typedPhone }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
