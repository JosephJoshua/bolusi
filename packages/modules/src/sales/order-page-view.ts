// What a reseller's order page shows (order-page.ts reads it; apps/web draws it), worked out from
// what the server sends (`PublicOrderPage`) and the reseller's cart. Platform-free and in the
// current language, so the page only lays it out.
//
// Written for someone who may read little: short words, one action per card, the amounts in full,
// and every state of their penawaran said the same way each time.
import { formatDayInText, formatMoney } from '@bolusi/i18n';
import type { OrderQuoteStep, PublicOrderPage, PublicOrderRequest } from '@bolusi/schemas';
import { MAX_ORDER_QTY } from '@bolusi/schemas';

import { storeWhatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import type { OrderDelivery } from './constants.js';
import { tsales } from './i18n.js';

// What the web page needs besides the view, so it loads this entry and not the whole module.
export { registerSalesCatalog, tsales } from './i18n.js';
export { ORDER_PATH_PREFIX, type OrderDelivery } from './constants.js';
export { displayOrderCode, normalizeOrderCode } from './order-link.js';

export type OrderStepTone = 'warning' | 'success' | 'neutral' | 'muted';

const STEP_TONE: Readonly<Record<OrderQuoteStep, OrderStepTone>> = {
  needsYou: 'warning',
  agreed: 'success',
  sent: 'neutral',
  done: 'success',
  cancelled: 'muted',
};

/** Pieces of each item in the cart, by item id. */
export type OrderCart = Readonly<Record<string, number>>;

type PageItem = PublicOrderPage['items'][number];

export interface OrderQuoteView {
  readonly id: string;
  readonly number: string;
  readonly step: OrderQuoteStep;
  readonly stepLabel: string;
  readonly tone: OrderStepTone;
  readonly lines: readonly {
    readonly key: string;
    readonly name: string;
    readonly each: string;
    readonly amount: string;
  }[];
  readonly discount: string | null;
  readonly total: string;
  /** "12 barang": the pieces on it. */
  readonly pieces: string;
  /** "Harga berlaku sampai …" while it waits; null otherwise. */
  readonly validUntil: string | null;
  /** How an order from the link goes to the reseller, and the words the reseller picked it by. */
  readonly delivery: { readonly kind: OrderDelivery; readonly label: string } | null;
  readonly note: string | null;
}

export function orderQuoteView(quote: PublicOrderPage['quotes'][number]): OrderQuoteView {
  const waiting = quote.step === 'needsYou' || quote.step === 'agreed' || quote.step === 'sent';
  return {
    id: quote.id,
    number: quote.number,
    step: quote.step,
    stepLabel: tsales(`sales.orderPage.step.${quote.step}`),
    tone: STEP_TONE[quote.step],
    lines: quote.lines.map((line, index) => ({
      key: `${String(index)}:${line.name}`,
      name: line.name,
      each: tsales('sales.orderPage.each', {
        qty: String(line.qty),
        price: formatMoney(line.unitPrice),
      }),
      amount: formatMoney(line.qty * line.unitPrice),
    })),
    discount: quote.discount > 0 ? `−${formatMoney(quote.discount)}` : null,
    total: formatMoney(quote.total),
    pieces: tsales('sales.orderPage.cartCount', {
      count: String(quote.lines.reduce((sum, line) => sum + line.qty, 0)),
    }),
    validUntil:
      waiting && !quote.fromLink
        ? tsales('sales.orderPage.validUntil', { date: formatDayInText(quote.validUntil) })
        : null,
    delivery:
      quote.delivery === null
        ? null
        : {
            kind: quote.delivery,
            label: tsales(
              quote.delivery === 'pickup' ? 'sales.orderPage.pickup' : 'sales.orderPage.delivery',
            ),
          },
    note: quote.note,
  };
}

/**
 * The store's penawaran waiting for "Setuju", the orders still going on, and those done or cancelled,
 * each newest first as sent.
 */
export function orderQuotes(page: PublicOrderPage): {
  readonly needsYou: readonly OrderQuoteView[];
  readonly open: readonly OrderQuoteView[];
  readonly finished: readonly OrderQuoteView[];
} {
  const views = page.quotes.map(orderQuoteView);
  const finished = (view: OrderQuoteView) => view.step === 'done' || view.step === 'cancelled';
  return {
    needsYou: views.filter((view) => view.step === 'needsYou'),
    open: views.filter((view) => view.step !== 'needsYou' && !finished(view)),
    finished: views.filter(finished),
  };
}

/** The groups the goods are filed under, in the order the page lists them. */
export function orderGroups(page: PublicOrderPage): readonly string[] {
  const groups: string[] = [];
  for (const item of page.items) {
    if (item.group !== null && !groups.includes(item.group)) groups.push(item.group);
  }
  return groups;
}

function words(text: string): string[] {
  return text
    .toLocaleLowerCase('id')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

/** The goods matching what was typed (every word, anywhere in the name) in `group`, if one. */
export function findGoods(
  items: readonly PageItem[],
  typed: string,
  group: string | null,
): readonly PageItem[] {
  const wanted = words(typed);
  return items.filter((item) => {
    if (group !== null && item.group !== group) return false;
    if (wanted.length === 0) return true;
    const name = words(`${item.name} ${item.group ?? ''}`).join(' ');
    return wanted.every((word) => name.includes(word));
  });
}

/** One more or one fewer of an item; a count at 0 leaves the cart. */
export function changeCart(cart: OrderCart, itemId: string, by: number): OrderCart {
  const next = Math.max(0, Math.min(MAX_ORDER_QTY, (cart[itemId] ?? 0) + by));
  return setInCart(cart, itemId, next);
}

export function setInCart(cart: OrderCart, itemId: string, qty: number): OrderCart {
  const rest = Object.fromEntries(Object.entries(cart).filter(([id]) => id !== itemId));
  const kept = Math.max(0, Math.min(MAX_ORDER_QTY, Math.floor(qty)));
  return kept === 0 ? rest : { ...rest, [itemId]: kept };
}

/**
 * The cart as the page now offers it: goods no longer offered or sold out are dropped, so what is
 * left can be ordered. `dropped` says whether anything went.
 */
export function cartOnPage(
  cart: OrderCart,
  page: PublicOrderPage,
): { readonly cart: OrderCart; readonly dropped: boolean } {
  const offered = new Map(page.items.map((item) => [item.id, item]));
  let kept: OrderCart = {};
  let dropped = false;
  for (const [itemId, qty] of Object.entries(cart)) {
    if (offered.get(itemId)?.available === true) kept = { ...kept, [itemId]: qty };
    else dropped = true;
  }
  return { cart: kept, dropped };
}

/** An item's price as the page shows it. */
export const orderPrice = (price: number): string => formatMoney(price);

export interface OrderCartView {
  readonly lines: readonly {
    readonly item: PageItem;
    readonly qty: number;
    readonly amount: string;
  }[];
  readonly pieces: number;
  readonly total: number;
  readonly totalText: string;
}

export function orderCartView(cart: OrderCart, page: PublicOrderPage): OrderCartView {
  const lines = page.items
    .filter((item) => (cart[item.id] ?? 0) > 0)
    .map((item) => {
      const qty = cart[item.id] ?? 0;
      return { item, qty, amount: formatMoney(qty * item.price) };
    });
  const total = lines.reduce((sum, line) => sum + line.qty * line.item.price, 0);
  return {
    lines,
    pieces: lines.reduce((sum, line) => sum + line.qty, 0),
    total,
    totalText: formatMoney(total),
  };
}

export function orderRequest(
  view: OrderCartView,
  delivery: PublicOrderRequest['delivery'],
  note: string,
): PublicOrderRequest {
  const trimmed = note.trim();
  return {
    lines: view.lines.map((line) => ({ itemId: line.item.id, qty: line.qty })),
    delivery,
    note: trimmed === '' ? null : trimmed,
    total: view.total,
  };
}

/** The store's WhatsApp chat, opened with a line naming the order page; null without a number. */
export function storeChatUrl(page: PublicOrderPage): string | null {
  const number = storeWhatsAppNumber(page.store.phone);
  return number === null
    ? null
    : whatsAppUrl(number, tsales('sales.orderPage.chatMessage', { name: page.customerName }));
}
