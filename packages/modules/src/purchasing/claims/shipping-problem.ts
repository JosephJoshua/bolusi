// What still stops a return's shipping from being saved, said under the form's button. The rules
// (operations.ts, and Kas's own for the cost) decide again when it is recorded.
import type { MediaRef } from '@bolusi/schemas';

import type { PurchasingKey } from '../i18n.js';
import type { ShippingDrawerRow } from './queries.js';

export function shippingProblem(form: {
  readonly courier: string | null;
  readonly resi: string | null;
  readonly photo: MediaRef | null;
  /** What the shipping cost; 0 when none is paid now. */
  readonly amount: number;
  readonly drawer: Pick<ShippingDrawerRow, 'limit' | 'takenToday'> | null;
}): PurchasingKey | null {
  const { courier, resi, photo, amount, drawer } = form;
  if (courier === null && resi === null && photo === null && amount === 0) {
    return 'purchasing.shipping.needSomething';
  }
  if (amount === 0) return null;
  if (photo === null) return 'purchasing.shipping.needPhoto';
  return drawer !== null && drawer.limit !== null && drawer.takenToday + amount > drawer.limit
    ? 'purchasing.shipping.aboveLimit'
    : null;
}
