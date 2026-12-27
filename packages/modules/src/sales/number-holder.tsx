// Another customer of the store who already has a number being typed, so one person is not kept
// twice unnoticed. It only tells: a family may share a number.
import { normalizePhone, phoneInvalid } from '../repair/contact.js';
import type { JoinedRecord } from '../repair/queries.js';
import { useSettledValue } from '../screen-kit/index.js';

import type { FoundSaleCustomer } from './queries.js';
import { useSalesQuery } from './runtime.js';

interface Holder {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly joined: readonly JoinedRecord[];
}

const NOBODY: readonly FoundSaleCustomer[] = [];

/** The customers, besides `exceptId`, who have this number under any of their records. */
export function numberHolders<T extends Holder>(
  rows: readonly T[],
  phone: string,
  exceptId: string | null,
): readonly T[] {
  const wanted = normalizePhone(phone);
  if (wanted === null) return [];
  return rows.filter(
    (row) =>
      row.id !== exceptId &&
      [row, ...row.joined].some(
        (one) => one.phone !== null && normalizePhone(one.phone) === wanted,
      ),
  );
}

/** The first who has the number typed; null while nobody does. */
export function useNumberHolder(phone: string, exceptId: string | null): FoundSaleCustomer | null {
  return useNumberHolders(phone, exceptId)[0] ?? null;
}

/** Everybody else who has the number typed, once the typing pauses. */
export function useNumberHolders(
  phone: string,
  exceptId: string | null,
): readonly FoundSaleCustomer[] {
  const typed = phoneInvalid(phone) ? '' : (normalizePhone(phone) ?? '');
  const settled = useSettledValue(typed);
  const text = typed === '' ? '' : settled;
  const found = useSalesQuery(
    async (rt) => (text === '' ? [] : (await rt.query('saleCustomers', { text, limit: 20 })).rows),
    `numberHolder:${text}`,
  );
  return found.status === 'ready' ? numberHolders(found.data, typed, exceptId) : NOBODY;
}
