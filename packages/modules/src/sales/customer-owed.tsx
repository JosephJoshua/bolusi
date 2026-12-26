// What a customer still owes this store, servisan and bon together, on the phone and the PC: the
// open balances Kas lists, kept to this customer's servisan and sales, oldest first. "Terima
// bayaran" on their page takes one payment over all of them (money/receive-debt.tsx). The screens
// only draw it.
import { formatDayInText, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useMemo } from 'react';

import { bankAccountText } from '../money/bank-account.js';
import { readBankAccounts } from '../money/bank-account-form.js';
import { DEPOSIT_DOCUMENT_KIND, MONEY_PERMISSION } from '../money/constants.js';
import {
  owedBackNote,
  splitOpenBalances,
  targetOf,
  type KasOpenTarget,
  type NamedBalance,
  type OpenBalances,
} from '../money/kas.js';
import type { BankAccount } from '../money/operations.js';
import { useMoneyQuery, type MoneyRuntime } from '../money/runtime.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { PAST_REPAIRS_LIMIT } from '../repair/customer-repairs.js';
import {
  moneyRuntimeOf,
  useRepairRuntime,
  useStoreDisplayName,
  type RepairRuntime,
} from '../repair/runtime.js';
import { useLiveQuery, type QueryState } from '../screen-kit/index.js';
import { paperDate } from '../screen-kit/paper-dates.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { bonDueAt } from './bon-due.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND } from './constants.js';
import type { CustomerBonRow, CustomerRow } from './customers.js';
import { tsales } from './i18n.js';
import { useSalesQuery } from './runtime.js';

/** The servisan of a customer here, every page of them. */
async function ticketIdsOf(rt: RepairRuntime, customerId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: { readonly rows: readonly { id: string }[]; readonly nextCursor: string | null } =
      await rt.query('listTickets', {
        filter: { customerId },
        limit: PAST_REPAIRS_LIMIT,
        ...(cursor === null ? {} : { cursor }),
      });
    for (const row of page.rows) ids.add(row.id);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return ids;
}

/** One of a customer's debts; a bon from before Bolusi carries the day it falls due. */
export interface CustomerDebt extends NamedBalance {
  /** Set for a bon from before Bolusi and a servisan; a sale's falls due by its category's days. */
  readonly dueOn: number | null;
  /** On bon, so it falls due; false for a servisan an owner let go unpaid once. */
  readonly bon: boolean;
}

/**
 * When a debt began. A bon from before Bolusi was entered long after it began, so one that fell due
 * before then goes by its due day.
 */
function debtSince(debt: CustomerDebt): number {
  return debt.dueOn === null ? debt.since : Math.min(debt.since, debt.dueOn);
}

/** Kas's open balances kept to the customer's own servisan and bon (`customerBons`), oldest first. */
export function theirDebts(
  open: readonly NamedBalance[],
  bons: readonly CustomerBonRow[],
  tickets: ReadonlySet<string>,
  customerName: string,
): CustomerDebt[] {
  const due = new Map(bons.map((bon) => [`${bon.documentKind}:${bon.documentId}`, bon.dueOn]));
  return open
    .flatMap((row) => {
      const key = `${row.documentKind}:${row.documentId}`;
      const theirs =
        (row.documentKind === REPAIR_DOCUMENT_KIND && tickets.has(row.documentId)) || due.has(key);
      return theirs
        ? [{ ...row, customer: customerName, dueOn: due.get(key) ?? null, bon: due.has(key) }]
        : [];
    })
    .sort((a, b) => debtSince(a) - debtSince(b));
}

const NO_BALANCES: OpenBalances<CustomerDebt> = { owed: [], owedBack: [] };

/**
 * What the customer owes here, oldest first (servisan taken home unpaid, sales left on bon, bon from
 * before Bolusi and Titipan spent past what was in it), and what the store owes them back ("Lebih
 * bayar"), as Kas lists both. Empty for someone who may not read Kas.
 */
export function useCustomerBalances(
  customerId: string,
  customerName: string,
): QueryState<OpenBalances<CustomerDebt>> {
  const repair = useRepairRuntime();
  return useLiveQuery(
    repair,
    async (rt): Promise<OpenBalances<CustomerDebt>> => {
      if (!rt.hasPermission(MONEY_PERMISSION.read)) return NO_BALANCES;
      const open = (await rt.money.query('openBalances', {})).rows;
      if (open.length === 0) return NO_BALANCES;
      const tickets = open.some((row) => row.documentKind === REPAIR_DOCUMENT_KIND)
        ? await ticketIdsOf(rt, customerId)
        : new Set<string>();
      const bons =
        rt.sales !== undefined
          ? (await rt.sales.query('customerBons', { customerId }).catch(() => ({ rows: [] }))).rows
          : [];
      return splitOpenBalances(
        theirDebts(
          open.map((row) => ({ ...row, customer: null })),
          bons,
          tickets,
          customerName,
        ),
      );
    },
    `customerOwed:${customerId}:${customerName}`,
  );
}

/** Every debt of the customer here (`useCustomerBalances`), for taking their payment. */
export function useCustomerOwed(
  customerId: string,
  customerName: string,
): QueryState<readonly CustomerDebt[]> {
  const balances = useCustomerBalances(customerId, customerName);
  return balances.status === 'ready' ? { status: 'ready', data: balances.data.owed } : balances;
}

export interface OwedBackLine {
  readonly id: string;
  /** "Servisan K7Q-0010" or the sale's number. */
  readonly label: string;
  /** Not to be given back yet, and why; null when it may be. */
  readonly note: string | null;
  /** Whose money it is and where it goes, so it never reads as a debt of theirs. */
  readonly detail: string;
  readonly amount: number;
  /** What Kas opens on: giving it back, or its board for whoever may not do that. */
  readonly inKas: KasOpenTarget | null;
}

/** Money the store owes the customer back, as their page lists it under "Lebih bayar". */
export function owedBackLine(
  row: CustomerDebt,
  hasPermission: (id: string) => boolean,
): OwedBackLine {
  const gives =
    hasPermission(MONEY_PERMISSION.receive) &&
    (row.awaiting === null || hasPermission(MONEY_PERMISSION.refund));
  return {
    id: row.documentId,
    label:
      row.documentKind === REPAIR_DOCUMENT_KIND
        ? debtLabel(row, true)
        : keepCodeWhole(row.documentLabel),
    note: owedBackNote(row),
    detail: tsales('sales.customerList.giveBack'),
    amount: -row.balance,
    inKas: gives ? { kind: 'refund', target: targetOf(row) } : null,
  };
}

/**
 * What the customer still owes on bon here, read where Jual runs (its sales and Kas):
 * the checkout's way to settle an overdue bon before a new one. Oldest first.
 */
export function useCustomerBonOwed(
  customerId: string,
  customerName: string,
): QueryState<readonly CustomerDebt[]> {
  const open = useMoneyQuery(
    async (rt) =>
      rt.hasPermission(MONEY_PERMISSION.read)
        ? (await rt.query('openBalances', {})).rows.filter((row) => row.balance > 0)
        : [],
    'openBalances:bon',
  );
  const theirs = useSalesQuery(
    async (rt) => (await rt.query('customerBons', { customerId })).rows,
    `customerBons:${customerId}`,
  );
  if (open.status !== 'ready') return open;
  if (theirs.status !== 'ready') return theirs;
  return {
    status: 'ready',
    data: theirDebts(
      open.data.map((row) => ({ ...row, customer: null })),
      theirs.data,
      new Set(),
      customerName,
    ),
  };
}

export interface OwedLine {
  /** "Servisan K7Q-0010", "Bon S-0042", "Bon sebelum Bolusi" or "Kekurangan titipan". */
  readonly label: string;
  /** Since when; for a bon, when it falls due. */
  readonly detail: string;
  /** A bon past its due date. */
  readonly overdue: boolean;
  /** The servisan it opens; null for anything else. */
  readonly ticketId: string | null;
  /** The sale a bon row opens; null for anything else. */
  readonly saleId: string | null;
}

/** What says when a customer's debts fall due. */
type DueTerms = Pick<CustomerRow, 'bonDays'>;

/**
 * When a debt falls due: a bon from before Bolusi and a servisan on their day (`customerBons`), a
 * sale by `bonDays`. Titipan spent past what was in it has no day.
 */
function dueOf(debt: CustomerDebt, { bonDays }: DueTerms): number | null {
  if (debt.dueOn !== null) return debt.dueOn;
  const dated = debt.bon && debt.documentKind !== DEPOSIT_DOCUMENT_KIND;
  return dated ? bonDueAt(debt.since, bonDays) : null;
}

/** A debt's name; on screen a code is kept whole (`keepCodeWhole`), in a message it is as typed. */
export function debtLabel(
  debt: Pick<CustomerDebt, 'documentKind' | 'documentLabel'>,
  onScreen: boolean,
): string {
  const number = onScreen ? keepCodeWhole(debt.documentLabel) : debt.documentLabel;
  switch (debt.documentKind) {
    case REPAIR_DOCUMENT_KIND:
      return tsales('sales.customerList.owedRepair', { number });
    case OPENING_BON_DOCUMENT_KIND:
      return tsales('sales.customerList.owedOpening');
    case DEPOSIT_DOCUMENT_KIND:
      return tsales('sales.customerList.owedDeposit');
    default:
      return tsales('sales.customerList.owedSale', { number });
  }
}

/** One debt as the customer page lists it; a bon says when it falls due, or that it is past it. */
export function owedLine(debt: CustomerDebt, terms: DueTerms, now: number): OwedLine {
  const due = dueOf(debt, terms);
  const overdue = due !== null && due <= now;
  return {
    label: debtLabel(debt, true),
    // A bon says when it falls due rather than since when: that date is what the counter acts on.
    detail:
      due === null
        ? tsales('sales.customerList.since', { date: formatDayInText(debt.since) })
        : tsales(overdue ? 'sales.customerList.overdue' : 'sales.customerList.due', {
            date: formatDayInText(due),
          }),
    overdue,
    ticketId: debt.documentKind === REPAIR_DOCUMENT_KIND ? debt.documentId : null,
    saleId: debt.documentKind === SALES_DOCUMENT_KIND ? debt.documentId : null,
  };
}

/**
 * The bill "Kirim tagihan" sends on WhatsApp: every debt with its amount, bon with its due date,
 * and the total. Null without a WhatsApp number or anything owed.
 */
export function customerBill(
  customer: { readonly name: string; readonly phone: string | null },
  debts: readonly CustomerDebt[],
  terms: DueTerms,
  storeName: string | null,
  /** Where they can transfer it to. */
  accounts: readonly BankAccount[],
): { readonly number: string; readonly text: string } | null {
  const number = whatsAppNumber(customer.phone);
  if (number === null || debts.length === 0) return null;
  const lines = debts.map((debt) => {
    const due = dueOf(debt, terms);
    const what = tsales(due === null ? 'sales.bill.line' : 'sales.bill.dueLine', {
      what: debtLabel(debt, false),
      amount: formatMoney(debt.balance),
      // Read later, away from the screen: a full date, never "besok".
      date: due === null ? '' : paperDate(due),
    });
    return `- ${what}`;
  });
  const text = [
    storeName === null
      ? tsales('sales.bill.greeting', { name: customer.name })
      : tsales('sales.bill.greetingAt', { name: customer.name, store: storeName }),
    ...lines,
    tsales('sales.bill.total', { amount: formatMoney(owedTotal(debts)) }),
    ...accounts.map((account) => tsales('sales.bill.payTo', { account: bankAccountText(account) })),
    tsales('sales.bill.thanks'),
  ].join('\n');
  return { number, text };
}

/** "Kirim tagihan" on a customer page: the bill to send, null when there is none to send. */
export function useCustomerBill(
  customer: ({ readonly name: string; readonly phone: string | null } & DueTerms) | null,
  debts: readonly CustomerDebt[],
): { readonly number: string; readonly text: string } | null {
  const storeName = useStoreDisplayName();
  const accounts = useLiveQuery(
    useRepairRuntime(),
    (rt) =>
      readBankAccounts({
        hasPermission: rt.hasPermission,
        query: rt.money.query.bind(rt.money),
      }),
    'billAccounts',
  );
  // Until they are read, or where they cannot be, the bill goes without them.
  if (customer === null || accounts.status === 'loading') return null;
  return customerBill(
    customer,
    debts,
    customer,
    storeName,
    accounts.status === 'ready' ? accounts.data : [],
  );
}

/** How far their bon is over its limit, in words; null when within it. */
export function bonOver(row: Pick<CustomerRow, 'bonOwed' | 'bonLimit'>): string | null {
  return row.bonOwed > row.bonLimit
    ? tsales('sales.customerList.bonOver', { amount: formatMoney(row.bonOwed - row.bonLimit) })
    : null;
}

/** What they owe in all. */
export function owedTotal(rows: readonly NamedBalance[]): number {
  return rows.reduce((sum, row) => sum + row.balance, 0);
}

/** Kas as the customer's payment reads it, from the repair runtime the customer page runs on. */
export function useCustomerMoneyRuntime(): MoneyRuntime {
  const repair = useRepairRuntime();
  return useMemo(() => moneyRuntimeOf(repair, () => null), [repair]);
}

/** Whether this person takes a customer's payment: whoever takes payments in Kas. */
export function takesPayments(hasPermission: (id: string) => boolean): boolean {
  return hasPermission(MONEY_PERMISSION.receive);
}
