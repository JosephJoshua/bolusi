// What a customer still owes this store, servisan and bon together, on the phone and the PC: the
// open balances Kas lists, kept to this customer's servisan and sales, oldest first. "Terima
// bayaran" on their page takes one payment over all of them (money/receive-debt.tsx). The screens
// only draw it.
import { formatDate, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useMemo } from 'react';

import { MONEY_PERMISSION } from '../money/constants.js';
import type { NamedBalance } from '../money/kas.js';
import type { MoneyRuntime } from '../money/runtime.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { PAST_REPAIRS_LIMIT } from '../repair/customer-repairs.js';
import { moneyRuntimeOf, useRepairRuntime, type RepairRuntime } from '../repair/runtime.js';
import { useLiveQuery, type QueryState } from '../screen-kit/index.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import type { CustomerRow } from './customers.js';
import { tsales } from './i18n.js';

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

export interface OwedLine {
  /** "Servisan K7Q-0010" or "Bon S-0042". */
  readonly label: string;
  /** Since when. */
  readonly detail: string;
  /** The servisan it opens; null for a sale. */
  readonly ticketId: string | null;
  /** The sale a bon row opens. */
  readonly saleId: string | null;
}

export function owedLine(debt: NamedBalance): OwedLine {
  const repair = debt.documentKind === REPAIR_DOCUMENT_KIND;
  return {
    label: tsales(repair ? 'sales.customerList.owedRepair' : 'sales.customerList.owedSale', {
      number: keepCodeWhole(debt.documentLabel),
    }),
    detail: tsales('sales.customerList.since', { date: formatDate(debt.since) }),
    ticketId: repair ? debt.documentId : null,
    saleId: repair ? null : debt.documentId,
  };
}

/** Their bon over its limit, in words; null when within it. */
export function bonOver(row: Pick<CustomerRow, 'bonOwed' | 'bonLimit'>): string | null {
  return row.bonOwed > row.bonLimit
    ? tsales('sales.customerList.bonOver', { limit: formatMoney(row.bonLimit) })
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
