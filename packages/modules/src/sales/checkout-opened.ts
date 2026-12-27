// A cart opened for a QR payment and paid, priced as it stood when it was opened: what its customer
// paid for is what is rung up, whatever a price, a paket, the customer's category or a quote's last
// day did since (product-scope.md, "POS: selling goods"). Only for that very cart: other goods,
// another customer or another discount are at the list as it is now. Only a payment its provider
// confirmed counts, since any other is the counter's own word: one for the whole cart holds its
// terms for good, a part of it to the end of the next store day.
import { storeDayBounds } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { documentBalance } from '../money/rules.js';
import type { MoneyDatabase } from '../money/schema.js';
import { canonicalJson } from '../shared/canonical-json.js';
import { customerCategoryAt } from './bon-limit.js';
import { DAY_MS, SALES_DOCUMENT_KIND } from './constants.js';
import type { SaleDiscount } from './operations.js';
import {
  applyPakets,
  paketsAt,
  paketsSaving,
  paketsWithItems,
  lentByQuote,
  withQuoted,
  zSalePakets,
  type SalePaket,
} from './paket.js';
import { loadPrices, sellPrice } from './pricing.js';
import type { SalesDatabase } from './schema.js';

/** What a cart held when it was opened. */
export interface OpenedCart {
  readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
  readonly discount: SaleDiscount | null;
  readonly quoteId?: string | undefined;
}

/** The terms a paid cart was opened on. */
export interface OpenedTerms {
  readonly categoryId: string;
  readonly prices: readonly { readonly itemId: string; readonly unitPrice: number }[];
  readonly pakets: readonly SalePaket[];
  readonly quoteId: string | null;
}

/** How long a cart's payments hold the terms it was opened on. */
export interface TermsHeld {
  /** The last moment they hold; null when they hold for good. */
  readonly until: number | null;
}

/** Whether the terms a cart was opened on still hold at `at`; past it, it is at the list again. */
export function termsHoldAt(held: TermsHeld, at: number): boolean {
  return held.until === null || at <= held.until;
}

/** What payments hold: `confirmed` by a provider, of which no more than is `left` on the cart. */
export function heldBy(
  checkout: { readonly total: number; readonly openedAt: number },
  { confirmed, left }: { readonly confirmed: number; readonly left: number },
): TermsHeld | null {
  const paid = Math.min(confirmed, left);
  if (paid <= 0) return null;
  return {
    until: paid >= checkout.total ? null : storeDayBounds(checkout.openedAt + DAY_MS).end - 1,
  };
}

/** What a cart's provider-confirmed payments, less money given back, hold; null when none stands. */
export async function termsHeld(
  db: object,
  storeId: string,
  checkout: { readonly id: string; readonly total: number; readonly openedAt: number },
): Promise<TermsHeld | null> {
  const confirmed = await (db as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('amount'), eb.lit(0)).as('paid'))
    .where('storeId', '=', storeId)
    .where('documentKind', '=', SALES_DOCUMENT_KIND)
    .where('documentId', '=', checkout.id)
    .where('kind', '=', 'payment_received')
    .where('provider', 'is not', null)
    .where('voidedAt', 'is', null)
    .executeTakeFirst();
  // Nothing is charged before the sale is rung up: what was paid is what the balance is below 0.
  const balance = await documentBalance(db as Parameters<typeof documentBalance>[0], storeId, {
    kind: SALES_DOCUMENT_KIND,
    id: checkout.id,
  });
  return heldBy(checkout, { confirmed: Number(confirmed?.paid ?? 0), left: -balance });
}

/** Whether a cart is still the one that was opened: its goods, its customer and its discount. */
export function sameAsOpened(
  opened: { readonly customerId: string | null; readonly cart: OpenedCart | null },
  cart: {
    readonly customerId: string | null;
    readonly lines: OpenedCart['lines'];
    readonly discount: SaleDiscount | null;
  },
): boolean {
  if (opened.cart === null || opened.customerId !== cart.customerId) return false;
  const goods = (lines: OpenedCart['lines']): string => {
    const qtyOf = new Map<string, number>();
    for (const line of lines) {
      qtyOf.set(line.itemId, (qtyOf.get(line.itemId) ?? 0) + line.qty);
    }
    return canonicalJson([...qtyOf].sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return (
    goods(opened.cart.lines) === goods(cart.lines) &&
    (opened.cart.discount?.amount ?? 0) === (cart.discount?.amount ?? 0)
  );
}

/**
 * The terms in force when a cart was opened, by which it came to the total it was opened at: its
 * quote's prices, or the list's where its seller chose those ("Gunakan harga biasa"). Null when
 * neither does (its opener had not heard of a change): it is then at the list as it is now.
 */
export async function openedTerms(
  db: Kysely<SalesDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  checkout: OpenedCheckout,
): Promise<OpenedTerms | null> {
  const { cart } = checkout;
  const withQuote = await termsOpenedOn(db, scope, checkout);
  if (withQuote !== null || cart?.quoteId === undefined) return withQuote;
  const { lines, discount } = cart;
  return termsOpenedOn(db, scope, { ...checkout, cart: { lines, discount } });
}

interface OpenedCheckout {
  readonly id: string;
  readonly customerId: string | null;
  readonly cart: OpenedCart | null;
  readonly total: number;
  readonly openedAt: number;
}

async function termsOpenedOn(
  db: Kysely<SalesDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  checkout: OpenedCheckout,
): Promise<OpenedTerms | null> {
  const { cart, customerId, openedAt: at } = checkout;
  if (cart === null || cart.lines.length === 0) return null;
  const categoryId =
    customerId === null ? scope.tenantId : await customerCategoryAt(db, scope, customerId, at);
  const quote = cart.quoteId === undefined ? null : await quoteAt(db, scope, cart.quoteId, at);
  const lent = quote === null ? null : lentByQuote(quote, cart.lines);
  const itemIds = [...new Set(cart.lines.map((line) => line.itemId))];
  const listed = await loadPrices(db, scope, itemIds, at);
  const prices: { itemId: string; unitPrice: number }[] = [];
  for (const itemId of itemIds) {
    const unitPrice =
      lent?.prices.get(itemId) ?? sellPrice(listed, itemId, categoryId, scope.tenantId);
    if (unitPrice === null) return null;
    prices.push({ itemId, unitPrice });
  }
  const priceOf = new Map(prices.map((one) => [one.itemId, one.unitPrice]));
  const lines = itemIds.map((itemId) => ({
    itemId,
    qty: cart.lines.reduce((sum, line) => sum + (line.itemId === itemId ? line.qty : 0), 0),
    unitPrice: priceOf.get(itemId)!,
  }));
  const pakets = applyPakets(
    lines,
    withQuoted(
      [...(await paketsAt(db, scope.tenantId, null, at)).values()].filter((one) => !one.archived),
      lent?.pakets ?? [],
    ),
  );
  const total =
    lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0) -
    paketsSaving(pakets) -
    (cart.discount?.amount ?? 0);
  if (total !== checkout.total) return null;
  return { categoryId, prices, pakets, quoteId: quote === null ? null : (cart.quoteId ?? null) };
}

/** What a quote lent at `at`; null once past its last day or withdrawn by then. */
async function quoteAt(
  db: Kysely<SalesDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  quoteId: string,
  at: number,
) {
  const quote = await db
    .selectFrom('salesQuotes')
    .select(['validUntil', 'cancelledAt', 'writtenAt', 'paketsJson'])
    .where('id', '=', quoteId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  if (quote === undefined || at > Number(quote.validUntil)) return null;
  if (quote.cancelledAt !== null && at >= Number(quote.cancelledAt)) return null;
  return quoteTerms(db, scope.tenantId, quoteId, quote);
}

/** The lines and pakets a quote holds, as they stood when it was written. */
export async function quoteTerms(
  db: Kysely<SalesDatabase>,
  tenantId: string,
  quoteId: string,
  quote: { readonly writtenAt: number | string; readonly paketsJson: string },
) {
  const lines = (
    await db
      .selectFrom('salesQuoteLines')
      .select(['itemId', 'name', 'qty', 'unitPrice'])
      .where('quoteId', '=', quoteId)
      .where('tenantId', '=', tenantId)
      .execute()
  ).map((line) => ({
    itemId: line.itemId,
    name: line.name,
    qty: Number(line.qty),
    unitPrice: Number(line.unitPrice),
  }));
  const pakets = zSalePakets.safeParse(JSON.parse(quote.paketsJson));
  return {
    lines,
    pakets: await paketsWithItems(
      db,
      tenantId,
      pakets.success ? pakets.data : [],
      Number(quote.writtenAt),
      lines,
    ),
  };
}
