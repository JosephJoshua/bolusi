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
  /** An item, or a product whose options share its price; archived once none of them is sold. */
  readonly priced: (id: string) => { readonly archived: boolean } | null;
  /** A price category on the list, one taken off it, or null for one that never was. */
  readonly priceCategory: (categoryId: string) => 'listed' | 'off' | null;
  readonly isItemCategory: (id: string) => boolean;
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
    /** The quote it is sold from while it holds: its discount carries over, on no smaller a cart. */
    readonly quote: { readonly discount: number; readonly total: number } | null;
  },
): void {
  const { quote } = sale;
  const quoted =
    quote !== null && sale.discount <= quote.discount && sale.gross >= quote.total + quote.discount;
  judgeCart(book, quoted ? { ...sale, discount: 0 } : sale);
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

export function judgeQuote(
  book: DemoSalesBook,
  quote: DemoCart,
  validUntil: number,
  /** A sale or a quote already has its id. */
  taken: boolean,
): void {
  if (taken) throw refuse('quoteWrittenTwice');
  judgeCart(book, quote);
  if (validUntil <= book.now || validUntil > book.now + MAX_QUOTE_DAYS * DAY_MS) {
    throw refuse('wrongValidUntil');
  }
}

export function judgeSaleCancel(book: DemoSalesBook, sale: SaleRow): void {
  if (book.countedSince(sale.id, sale.soldAt)) throw refuse('drawerClosed');
  if (!within(book, MONEY_PERMISSION.refund, sale.left)) {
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
    !withinReturnDays(sale.returnDaysFrom, book.now, RETURN_DAYS) &&
    !book.holds(SALES_PERMISSION.returnLate)
  ) {
    throw refuse('pastReturnDays', 'PERMISSION_DENIED');
  }
  if (!forGoods && !within(book, MONEY_PERMISSION.refund, amount)) {
    throw refuse('returnOverLimit', 'PERMISSION_DENIED');
  }
}

/** Goods worth `rest` less taken for the ones brought back: leaving it off the bill is a refund. */
export function judgeSwapRest(book: DemoSalesBook, rest: number): void {
  if (rest > 0 && !within(book, MONEY_PERMISSION.refund, rest)) {
    throw refuse('returnOverLimit', 'PERMISSION_DENIED');
  }
}

/** A reseller's prices, or owing money, need a number to reach the customer on. */
export function judgeBuyerTerms(book: DemoSalesBook, customerId: string, asks: boolean): void {
  const buyer = book.buyer(customerId);
  if (buyer === null) throw refuse('customerNotFound', 'ENTITY_NOT_FOUND');
  if (asks && (buyer.phone ?? '').trim() === '') throw refuse('needsPhone');
}

interface PriceRow {
  readonly categoryId: string;
  /** Null clears it, which only needs what it was on to have existed. */
  readonly price: number | null;
}

function judgePriceCategories(book: DemoSalesBook, rows: readonly PriceRow[]): void {
  for (const { categoryId, price } of rows) {
    const category = book.priceCategory(categoryId);
    if (category === null || (category === 'off' && price !== null)) {
      throw refuse('categoryNotFound');
    }
  }
}

export function judgePrices(
  book: DemoSalesBook,
  rows: readonly (PriceRow & { readonly itemId: string })[],
): void {
  for (const { itemId, price } of rows) {
    const item = book.priced(itemId);
    if (item === null || (item.archived && price !== null)) {
      throw refuse('itemNotFound', 'ENTITY_NOT_FOUND');
    }
  }
  judgePriceCategories(book, rows);
}

/** `itemCategoryId` is the business's id for goods in no category. */
export function judgePriceRules(
  book: DemoSalesBook,
  tenantId: string,
  itemCategoryId: string,
  rules: readonly { readonly categoryId: string; readonly percent: number | null }[],
): void {
  if (itemCategoryId !== tenantId) judgeItemCategory(book, itemCategoryId);
  if (rules.some((rule) => rule.categoryId === tenantId)) throw refuse('categoryNotFound');
  judgePriceCategories(
    book,
    rules.map(({ categoryId, percent }) => ({ categoryId, price: percent })),
  );
}

export function judgeItemCategory(book: DemoSalesBook, id: string): void {
  if (!book.isItemCategory(id)) throw refuse('itemCategoryNotFound', 'ENTITY_NOT_FOUND');
}

/** A paket's items are all still sold; one taken off the list may hold any. */
export function judgePaket(
  book: DemoSalesBook,
  itemIds: readonly string[],
  archived: boolean,
): void {
  if (archived) return;
  if (itemIds.some((id) => book.item(id)?.archived !== false)) throw refuse('wrongPaket');
}

export function judgeCheckout(sold: boolean, total: number, paid: number): void {
  if (sold) throw refuse('saleRecordedTwice');
  if (total < paid) throw refuse('belowPaid');
}

export function judgeClaim(
  book: DemoSalesBook,
  sale: Pick<SaleRow, 'soldAt'>,
  warrantyDays: number,
): void {
  if (warrantyDays === 0) throw refuse('noWarranty');
  if (!withinReturnDays(sale.soldAt, book.now, warrantyDays)) throw refuse('pastWarranty');
}
