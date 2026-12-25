// One supplier's page, shared by the phone and the PC: what this store still has running with them
// (orders with parts to come, bills left to pay, returns with parts still there) and its credit. The
// screens only draw it; each list opens its record where Belanja keeps it.
import { dayStart } from '../money/kas.js';
import type { QueryState } from '../screen-kit/live.js';
import { PURCHASING_PERMISSION, opensBills } from './constants.js';
import { billOverdue, type BillRow } from './bills/queries.js';
import type { SupplierRefundRow } from './payments/queries.js';
import type { OrderRow, SupplierRow } from './queries.js';
import { useSupplierCredit } from './refund.js';
import type { ReturnRow } from './returns/queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

/** How many of each list the page shows; the rest are a tap away in Belanja. */
export const SUPPLIER_PAGE_ROWS = 20;

export interface SupplierStanding {
  readonly supplier: SupplierRow;
  readonly orders: readonly OrderRow[];
  readonly ordersTotal: number;
  /** Null for whoever may not read bills (they carry buy prices). */
  readonly bills: {
    readonly rows: readonly BillRow[];
    readonly total: number;
    /** What is left to pay on every unpaid bill, not only the rows shown. */
    readonly owed: number;
    readonly overdue: number;
    /** The overdue bill due longest ago, which paying should start from; null when none is. */
    readonly firstOverdue: string | null;
  } | null;
  readonly returns: readonly ReturnRow[];
  readonly returnsTotal: number;
  /** Money the supplier gave back, latest first; empty for whoever may not read bills. */
  readonly refunds: readonly SupplierRefundRow[];
}

export interface SupplierPage {
  /** Null once the supplier is not in the list (never deleted, so only a stale link). */
  readonly query: QueryState<SupplierStanding | null>;
  /** The store's credit with the supplier, for whoever may take it back; else null. */
  readonly credit: number | null;
  /** The start of the day overdue counts from, as the bill rows draw their chip. */
  readonly today: number;
  /** The bill the page's primary opens to pay, for whoever pays suppliers; else null. */
  readonly payFirst: string | null;
}

export function useSupplierPage(supplierId: string, reloadNonce = 0): SupplierPage {
  const runtime = usePurchasingRuntime();
  const readsBills = opensBills(runtime);
  const today = dayStart(Date.now());
  const credit = useSupplierCredit(supplierId);
  const query = usePurchasingQuery(
    async (rt): Promise<SupplierStanding | null> => {
      const supplierIds = [supplierId];
      const [suppliers, orders, returns, bills, refunds] = await Promise.all([
        rt.query('listSuppliers', { text: '', includeArchived: true }),
        rt.query('listOrders', {
          filter: 'open',
          supplierIds,
          now: Date.now(),
          limit: SUPPLIER_PAGE_ROWS,
        }),
        rt.query('listReturns', { filter: 'open', supplierIds, limit: SUPPLIER_PAGE_ROWS }),
        readsBills
          ? rt.query('listBills', { filter: 'unpaid', supplierIds, today, limit: 500 })
          : null,
        readsBills ? rt.query('supplierRefunds', { supplierId }) : null,
      ]);
      const supplier = suppliers.rows.find((row) => row.id === supplierId);
      if (supplier === undefined) return null;
      return {
        supplier,
        orders: orders.rows,
        ordersTotal: orders.total,
        bills:
          bills === null
            ? null
            : {
                rows: bills.rows.slice(0, SUPPLIER_PAGE_ROWS),
                total: bills.total,
                owed: bills.rows.reduce((sum, bill) => sum + bill.balance, 0),
                overdue: bills.rows.filter((bill) => billOverdue(bill, today)).length,
                firstOverdue:
                  bills.rows
                    .filter((bill) => billOverdue(bill, today))
                    .reduce<BillRow | null>(
                      (first, bill) =>
                        first === null || (bill.dueOn ?? 0) < (first.dueOn ?? 0) ? bill : first,
                      null,
                    )?.id ?? null,
              },
        returns: returns.rows,
        returnsTotal: returns.total,
        refunds: refunds?.rows ?? [],
      };
    },
    `supplierPage:${supplierId}:${String(readsBills)}:${String(today)}:${String(reloadNonce)}`,
  );
  const standing = query.status === 'ready' ? query.data : null;
  const payFirst =
    runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers) && standing !== null
      ? (standing.bills?.firstOverdue ?? null)
      : null;
  return { query, credit, today, payFirst };
}
