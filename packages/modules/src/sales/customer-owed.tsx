// What a customer still owes this store, servisan and bon together, on the phone and the PC: the
// open balances Kas lists, kept to this customer's servisan and sales, oldest first. "Terima
// bayaran" on their page takes one payment over all of them (money/receive-debt.tsx). The screens
// only draw it.
import { formatDate, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useMemo } from 'react';

import { MONEY_PERMISSION } from '../money/constants.js';
import type { NamedBalance } from '../money/kas.js';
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
import { whatsAppNumber } from '../shared/whatsapp.js';
import { DAY_MS, SALES_DOCUMENT_KIND } from './constants.js';
import type { CustomerRow } from './customers.js';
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

/**
 * Every debt of the customer here, oldest first: servisan taken home unpaid and sales left on bon.
 * Empty for someone who may not read Kas.
 */
export function useCustomerOwed(
  customerId: string,
  customerName: string,
): QueryState<readonly NamedBalance[]> {
  const repair = useRepairRuntime();
  return useLiveQuery(
    repair,
    async (rt): Promise<readonly NamedBalance[]> => {
      if (!rt.hasPermission(MONEY_PERMISSION.read)) return [];
      const open = (await rt.money.query('openBalances', {})).rows.filter((row) => row.balance > 0);
      if (open.length === 0) return [];
      const tickets = open.some((row) => row.documentKind === REPAIR_DOCUMENT_KIND)
        ? await ticketIdsOf(rt, customerId)
        : new Set<string>();
      const sales =
        rt.sales !== undefined && open.some((row) => row.documentKind === SALES_DOCUMENT_KIND)
          ? new Set(
              (
                await rt.sales.query('customerSales', { customerId }).catch(() => ({ rows: [] }))
              ).rows.map((row) => row.id),
            )
          : new Set<string>();
      return open
        .filter(
          (row) =>
            (row.documentKind === REPAIR_DOCUMENT_KIND && tickets.has(row.documentId)) ||
            (row.documentKind === SALES_DOCUMENT_KIND && sales.has(row.documentId)),
        )
        .map((row) => ({ ...row, customer: customerName }));
    },
    `customerOwed:${customerId}:${customerName}`,
  );
}

/**
 * What the customer still owes on bon here, read where Jual runs (its sales and Kas, no servisan):
 * the checkout's way to settle an overdue bon before a new one. Oldest first, as Kas lists them.
 */
export function useCustomerBonOwed(
  customerId: string,
  customerName: string,
): QueryState<readonly NamedBalance[]> {
  const open = useMoneyQuery(
    async (rt) =>
      rt.hasPermission(MONEY_PERMISSION.read)
        ? (await rt.query('openBalances', {})).rows.filter(
            (row) => row.balance > 0 && row.documentKind === SALES_DOCUMENT_KIND,
          )
        : [],
    'openBalances:sales',
  );
  const theirs = useSalesQuery(
    async (rt) =>
      new Set((await rt.query('customerSales', { customerId })).rows.map((row) => row.id)),
    `customerSaleIds:${customerId}`,
  );
  if (open.status !== 'ready') return open;
  if (theirs.status !== 'ready') return theirs;
  return {
    status: 'ready',
    data: open.data
      .filter((row) => theirs.data.has(row.documentId))
      .map((row) => ({ ...row, customer: customerName })),
  };
}

export interface OwedLine {
  /** "Servisan K7Q-0010" or "Bon S-0042". */
  readonly label: string;
  /** Since when; for a bon, when it falls due. */
  readonly detail: string;
  /** A bon past its due date. */
  readonly overdue: boolean;
  /** The servisan it opens; null for a sale. */
  readonly ticketId: string | null;
  /** The sale a bon row opens. */
  readonly saleId: string | null;
}

/** When a bon taken at `since` falls due, for a customer whose category gives `bonDays`. */
export function bonDueAt(since: number, bonDays: number): number {
  return since + bonDays * DAY_MS;
}

/** One debt as the customer page lists it; a bon says when it falls due, or that it is past it. */
export function owedLine(debt: NamedBalance, bonDays: number, now: number): OwedLine {
  const repair = debt.documentKind === REPAIR_DOCUMENT_KIND;
  const since = tsales('sales.customerList.since', { date: formatDate(debt.since) });
  const due = bonDueAt(debt.since, bonDays);
  const overdue = !repair && due <= now;
  return {
    label: tsales(repair ? 'sales.customerList.owedRepair' : 'sales.customerList.owedSale', {
      number: keepCodeWhole(debt.documentLabel),
    }),
    // A bon says when it falls due rather than since when: that date is what the counter acts on.
    detail: repair
      ? since
      : tsales(overdue ? 'sales.customerList.overdue' : 'sales.customerList.due', {
          date: formatDate(due),
        }),
    overdue,
    ticketId: repair ? debt.documentId : null,
    saleId: repair ? null : debt.documentId,
  };
}

/**
 * The bill "Kirim tagihan" sends on WhatsApp: every debt with its amount, bon with its due date,
 * and the total. Null without a WhatsApp number or anything owed.
 */
export function customerBill(
  customer: { readonly name: string; readonly phone: string | null },
  debts: readonly NamedBalance[],
  bonDays: number,
  storeName: string | null,
): { readonly number: string; readonly text: string } | null {
  const number = whatsAppNumber(customer.phone);
  if (number === null || debts.length === 0) return null;
  const lines = debts.map((debt) => {
    const repair = debt.documentKind === REPAIR_DOCUMENT_KIND;
    const what = tsales(repair ? 'sales.bill.repairLine' : 'sales.bill.bonLine', {
      number: debt.documentLabel,
      amount: formatMoney(debt.balance),
      date: formatDate(bonDueAt(debt.since, bonDays)),
    });
    return `- ${what}`;
  });
  const text = [
    storeName === null
      ? tsales('sales.bill.greeting', { name: customer.name })
      : tsales('sales.bill.greetingAt', { name: customer.name, store: storeName }),
    ...lines,
    tsales('sales.bill.total', { amount: formatMoney(owedTotal(debts)) }),
    tsales('sales.bill.thanks'),
  ].join('\n');
  return { number, text };
}

/** "Kirim tagihan" on a customer page: the bill to send, null when there is none to send. */
export function useCustomerBill(
  customer: {
    readonly name: string;
    readonly phone: string | null;
    readonly bonDays: number;
  } | null,
  debts: readonly NamedBalance[],
): { readonly number: string; readonly text: string } | null {
  const storeName = useStoreDisplayName();
  return customer === null ? null : customerBill(customer, debts, customer.bonDays, storeName);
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
