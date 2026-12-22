/**
 * What the real sales rules refuse because of what is already recorded, judged over the made-up
 * store's sales (demo.ts). What the commands themselves refuse needs no copy: the real ones run
 * over the made-up store first (shared/demo-judge.ts). `test/demo-sales-twin.test.ts` holds both to
 * the real module.
 */
import type { RuleRefusal } from '@bolusi/core';

import { MONEY_PERMISSION } from '../money/constants.js';
import { roundingAllowed } from './cash-rounding.js';
import { DAY_MS, MAX_QUOTE_DAYS, RETURN_DAYS, SALES_PERMISSION } from './constants.js';
import type { SaleRow } from './queries.js';
import { withinReturnDays } from './returns.js';
import { SALES_REFUSALS } from './rules.js';

export interface DemoBuyer {
  readonly phone: string | null;
  readonly bonLimit: number;
}

/** The made-up store as its sales rules read it. */
export interface DemoSalesBook {
  readonly now: number;
  readonly holds: (permission: string) => boolean;
  /** Up to what the acting person may; null for no limit, 0 for not at all. */
  readonly limitOf: (permission: string) => number | null;
  readonly item: (itemId: string) => { readonly archived: boolean } | null;
  readonly buyer: (customerId: string) => DemoBuyer | null;
  /** Discounts an approver allowed this person on this sale, each for a cart of `total`. */
  readonly approvedDiscounts: (
    saleId: string,
  ) => readonly { readonly discount: number; readonly total: number }[];
  /** Whether a drawer this sale's cash went into was counted since `at`; any drawer without cash. */
  readonly countedSince: (saleId: string, at: number) => boolean;
}

const refuse = (
  reason: Parameters<typeof SALES_REFUSALS.refuse>[0],
  code: 'VALIDATION_FAILED' | 'PERMISSION_DENIED' | 'ENTITY_NOT_FOUND' = 'VALIDATION_FAILED',
): RuleRefusal => SALES_REFUSALS.refuse(reason, { code });

const within = (book: DemoSalesBook, permission: string, amount: number): boolean => {
  const limit = book.limitOf(permission);
  return limit === null || amount <= limit;
};

interface DemoCart {
  /** The sale's or quote's id, when it has one before it is recorded. */
  readonly id: string | null;
  readonly customerId: string | null;
  readonly itemIds: readonly string[];
  readonly discount: number;
  /** What the goods come to before the discount. */
  readonly gross: number;
}

/** What a sale and a quote both hold to: their buyer, goods and discount. */
export function judgeCart(book: DemoSalesBook, cart: DemoCart): void {
  if (cart.customerId !== null && book.buyer(cart.customerId) === null) {
    throw refuse('customerNotFound', 'ENTITY_NOT_FOUND');
  }
  for (const itemId of cart.itemIds) {
    const item = book.item(itemId);
    if (item === null) throw refuse('itemNotFound', 'ENTITY_NOT_FOUND');
    if (item.archived) throw SALES_REFUSALS.refuse('itemArchived');
  }
  if (cart.discount === 0 || within(book, SALES_PERMISSION.discount, cart.discount)) return;
  const permits = cart.id === null ? [] : book.approvedDiscounts(cart.id);
  if (permits.some((one) => one.discount >= cart.discount && one.total <= cart.gross)) return;
  throw refuse('discountOverLimit', 'PERMISSION_DENIED');
}

export function judgeSale(
  book: DemoSalesBook,
  sale: DemoCart & {
    readonly bon: number;
    readonly rounding: number;
    readonly roundingStep: number;
  },
): void {
  judgeCart(book, sale);
  if (
    sale.rounding !== 0 &&
    !roundingAllowed(sale.gross - sale.discount, sale.rounding, sale.roundingStep)
  ) {
    throw refuse('wrongRounding');
  }
  if (sale.bon === 0) return;
  const buyer = sale.customerId === null ? null : book.buyer(sale.customerId);
  if (buyer === null) throw refuse('bonNeedsCustomer');
  if ((buyer.phone ?? '').trim() === '') throw refuse('needsPhone');
  if (sale.bon > buyer.bonLimit) throw refuse('bonOverLimit');
}

export function judgeQuote(book: DemoSalesBook, quote: DemoCart, validUntil: number): void {
  judgeCart(book, quote);
  if (validUntil <= book.now || validUntil > book.now + MAX_QUOTE_DAYS * DAY_MS) {
    throw refuse('wrongValidUntil');
  }
}

export function judgeSaleCancel(book: DemoSalesBook, sale: SaleRow): void {
  if (book.countedSince(sale.id, sale.soldAt)) throw refuse('drawerClosed');
  if (!within(book, MONEY_PERMISSION.refund, sale.total - sale.returnedAmount)) {
    throw refuse('cancelOverLimit', 'PERMISSION_DENIED');
  }
}

/** `forGoods`: swapped for other goods, which needs no refund limit. */
export function judgeSaleReturn(
  book: DemoSalesBook,
  sale: SaleRow,
  amount: number,
  forGoods: boolean,
): void {
  if (
    !withinReturnDays(sale.soldAt, book.now, RETURN_DAYS) &&
    !book.holds(SALES_PERMISSION.returnLate)
  ) {
    throw refuse('pastReturnDays', 'PERMISSION_DENIED');
  }
  if (!forGoods && !within(book, MONEY_PERMISSION.refund, amount)) {
    throw refuse('returnOverLimit', 'PERMISSION_DENIED');
  }
}

/** A reseller's prices, or owing money, need a number to reach the customer on. */
export function judgeBuyerTerms(book: DemoSalesBook, customerId: string, asks: boolean): void {
  const buyer = book.buyer(customerId);
  if (buyer === null) throw refuse('customerNotFound', 'ENTITY_NOT_FOUND');
  if (asks && (buyer.phone ?? '').trim() === '') throw refuse('needsPhone');
}

export function judgeClaim(book: DemoSalesBook, sale: SaleRow, warrantyDays: number): void {
  if (warrantyDays === 0) throw refuse('noWarranty');
  if (!withinReturnDays(sale.soldAt, book.now, warrantyDays)) throw refuse('pastWarranty');
}
