// Two customers of one name and number read the same at intake: what they owe, may owe and when
// they last came tells them apart. Only shown to who may read it in Pelanggan.
import { formatDayInText, formatMoney } from '@bolusi/i18n';

import { SALES_PERMISSION } from '../sales/constants.js';
import type { CustomerListRow } from '../sales/customers.js';
import { tsales } from '../sales/i18n.js';
import { sameCustomer } from './contact.js';
import { useRepairQuery } from './runtime.js';

type Named = { readonly id: string; readonly name: string; readonly phone: string | null };

/** The customers offered that another one offered cannot be told from by name and number. */
export function alikeCustomers<T extends Named>(rows: readonly T[]): readonly T[] {
  // Nobody's number stands in for none: two of one name without a number read alike too.
  const seen = (row: T) => ({ name: row.name, phone: row.phone ?? '0' });
  const alike = (a: T, b: T): boolean => sameCustomer(seen(a), seen(b));
  return rows.filter((row) => rows.some((other) => other.id !== row.id && alike(row, other)));
}

/** "Belum lunas Rp 350.000", "Batas bon Rp 2.000.000", "Terakhir datang 12 Des", each on its own line. */
export function alikeFacts(
  row: Pick<CustomerListRow, 'owed' | 'bonLimit' | 'lastRepairAt'>,
  seesMoney: boolean,
): string {
  return [
    ...(seesMoney && row.owed > 0
      ? [tsales('sales.customerList.owedShort', { amount: formatMoney(row.owed) })]
      : []),
    ...(seesMoney && row.bonLimit > 0
      ? [tsales('sales.customerList.bonOf', { amount: formatMoney(row.bonLimit) })]
      : []),
    tsales('sales.customerList.lastVisit', { date: formatDayInText(row.lastRepairAt) }),
  ].join('\n');
}

/** What tells apart the customers offered at intake that read alike, by id; none for the others. */
export function useAlikeFacts(offered: readonly Named[]): ReadonlyMap<string, string> {
  const ids = alikeCustomers(offered).map((row) => row.id);
  const found = useRepairQuery(
    async (rt): Promise<ReadonlyMap<string, string>> => {
      const sales = rt.sales;
      if (ids.length === 0 || sales === undefined) return new Map();
      const seesMoney = sales.hasPermission(SALES_PERMISSION.read);
      const { rows } = await sales.query('customers', {});
      return new Map(
        rows
          .filter((row) => ids.includes(row.id))
          .map((row) => [row.id, alikeFacts(row, seesMoney)]),
      );
    },
    `alikeCustomers:${ids.join(',')}`,
  );
  return found.status === 'ready' ? found.data : NONE;
}

const NONE: ReadonlyMap<string, string> = new Map();
