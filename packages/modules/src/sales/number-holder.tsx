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

/** The customer, besides `exceptId`, who has this number under any of their records; else null. */
export function numberHolder<T extends Holder>(
  rows: readonly T[],
  phone: string,
  exceptId: string | null,
): T | null {
  const wanted = normalizePhone(phone);
  if (wanted === null) return null;
  return (
    rows.find(
      (row) =>
        row.id !== exceptId &&
        [row, ...row.joined].some(
          (one) => one.phone !== null && normalizePhone(one.phone) === wanted,
        ),
    ) ?? null
  );
}

/** Who else has the number typed, once the typing pauses; null while nobody does. */
export function useNumberHolder(phone: string, exceptId: string | null): FoundSaleCustomer | null {
  const typed = phoneInvalid(phone) ? '' : (normalizePhone(phone) ?? '');
  const settled = useSettledValue(typed);
  const text = typed === '' ? '' : settled;
  const found = useSalesQuery(
    async (rt) => (text === '' ? [] : (await rt.query('saleCustomers', { text, limit: 20 })).rows),
    `numberHolder:${text}`,
  );
  return found.status === 'ready' ? numberHolder(found.data, typed, exceptId) : null;
}
