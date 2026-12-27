// "Tutup toko", shared by the phone and the PC: what is still at a store, what to do about each, and
// what closing it means. The server counts it and decides (apps/server identity/store-closing.ts).
// NODE-SAFE.
import type { StaffAdminFailure } from '@bolusi/core';
import { formatMoney, t } from '@bolusi/i18n';
import type { StoreClosingRes } from '@bolusi/schemas';

import { storeFailureText } from './stores.js';

/** One thing to finish first: what it is, and what to do with it. */
export interface ClosingStep {
  readonly key: keyof StoreClosingRes;
  readonly title: string;
  readonly hint: string;
}

/**
 * What still keeps the store open, in the order to do it. The devices come last: handing back a
 * phone, sending goods and emptying the drawer are all done on them.
 */
export function closingSteps(left: StoreClosingRes): readonly ClosingStep[] {
  if (left.lastOpen) {
    return [
      {
        key: 'lastOpen',
        title: t('auth.stores.closing.lastOpen'),
        hint: t('auth.stores.closing.lastOpenHint'),
      },
    ];
  }
  const step = (
    key: Exclude<keyof StoreClosingRes, 'lastOpen' | 'neverUsed'>,
    values: { readonly count: number } | { readonly amount: string },
  ): readonly ClosingStep[] =>
    left[key] === 0
      ? []
      : [
          {
            key,
            title: t(`auth.stores.closing.${key}`, values),
            hint: t(`auth.stores.closing.${key}Hint`),
          },
        ];
  const steps = [
    ...step('held', { count: left.held }),
    ...step('approvals', { count: left.approvals }),
    ...step('servisan', { count: left.servisan }),
    ...step('bookings', { count: left.bookings }),
    ...step('transfers', { count: left.transfers }),
    ...step('orders', { count: left.orders }),
    ...step('returns', { count: left.returns }),
    ...step('opnames', { count: left.opnames }),
    ...step('items', { count: left.items }),
    ...step('deposits', { amount: formatMoney(left.deposits) }),
    ...step('refunds', { amount: formatMoney(left.refunds) }),
    ...step('cash', { amount: formatMoney(left.cash) }),
    ...step('devices', { count: left.devices }),
  ];
  return steps.map((one, at) => ({ ...one, title: `${String(at + 1)}. ${one.title}` }));
}

/** What closing the store changes, one short line each. */
export function closingMeans(): readonly string[] {
  return [
    t('auth.stores.closing.means.stops'),
    t('auth.stores.closing.means.debts'),
    t('auth.stores.closing.means.reopen'),
  ];
}

/** Why the store could not be checked, closed or opened again. */
export function closingFailureText(failure: StaffAdminFailure): string {
  if (failure === 'offline') return t('auth.stores.closing.offline');
  return failure === 'unexpected' ? t('auth.stores.closing.failed') : storeFailureText(failure);
}
