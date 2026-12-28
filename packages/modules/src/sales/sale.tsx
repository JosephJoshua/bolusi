// Ringing up a sale at the counter, the same on the phone and the PC: the customer (anyone at Umum
// unless one is picked), the cart with each item at that customer's category price here, and the
// payment for its total. Prices are never typed: they come from the price lists, and the server
// checks each again. Each app only draws it.
//
// A QRIS line on a method connected to Xendit is paid by its QR (money/qris-hooks.tsx). The server
// takes a QR only for a bill it knows, so the cart is opened first (`openCheckout`) under the
// number its sale will carry; the QR's payment reaches this device by sync, and the sale is rung up
// after it under the same id, the QR counted. Nothing leaves stock before the money is in.
import { formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useChangeCheck, type ChangeCheck } from '../money/change-check.js';
import { useOpenFirst } from '../money/open-first.js';
import { useCashDrawer, useDrawerHere } from '../money/drawers.js';
import { tm } from '../money/i18n.js';
import { cashRounding } from './cash-rounding.js';
import {
  DEPOSIT_METHOD,
  followDue,
  startingLines,
  holdsTyped,
  moneyInHand,
  NO_METHOD,
  paymentEntry,
  pickedAccount,
  rupiah,
  type PaymentDeposit,
  type PaymentEntry,
  type PaymentLine,
} from '../money/payment-entry.js';
import { qrAmountOk, qrStands, useQrisCheckout, type QrisCheckout } from '../money/qris-hooks.js';
import { canSimulateQris, type QrisPort } from '../money/qris.js';
import type { PaymentAccountRow } from '../money/queries.js';
import type { ItemPack } from '../inventory/item-pack.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { normalizePhone, phoneInvalid, recordedAs } from '../repair/contact.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import {
  useActionRunner,
  useToast,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';

import {
  EMPTIED_AFTER_MS,
  MAX_HELD_CARTS,
  heldLines,
  type CartDraft,
  type ExchangeDraft,
  type TakenOffLine,
  type SalesDraft,
} from './cart-draft.js';
import { inUnit, withPieces, type LineUnit } from './cart-packs.js';
import { paidCartOf, type PaidCart } from './held.js';
import { categoryName } from './category-settings.js';
import { useNumberHolder } from './number-holder.js';
import {
  MAX_SALE_LINE_NAME,
  MAX_SALE_LINES,
  MAX_SALE_QTY,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
} from './constants.js';
import { tsales, type SalesKey } from './i18n.js';
import {
  LOST_CART_AFTER_MS,
  type CustomerTermsRow,
  type ItemPricesRow,
  type LostCartRow,
  type PaketRow,
  type PriceCategoryRow,
  type SaleCustomerRow,
} from './queries.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import {
  NO_DISCOUNT,
  pendingDiscount,
  useSaleDiscount,
  type DiscountDraft,
  type SaleDiscount,
} from './sale-discount.js';
import { asksApproval } from '../repair/flows.js';
import { cashBackAfter } from './sale-cancel.js';
import { useExchangeNow, type ExchangeStart } from './sale-exchange.js';
import type { CartPick } from './order-match.js';
import { bonState, NO_BON, type BonDraft, type BonState } from './sale-bon.js';
import {
  applyPakets,
  paketSaving,
  paketsSaving,
  lentByQuote,
  outsidePakets,
  withQuoted,
  type SalePaket,
} from './paket.js';
import { sameAsOpened, termsHoldAt } from './checkout-opened.js';
import { quoteHolds, type QuoteDetail } from './quotes.js';

/** One item in the cart as the counter picked it. */
export interface CartLine {
  readonly itemId: string;
  /** The product's name, with the option (the colour) after it. */
  readonly name: string;
  readonly qty: number;
  /**
   * The stock here: selling more than that warns, never stops. Null for Jasa, which keeps no stock.
   * The kept cart holds it as it was when picked; `Sale.lines` has it as it is now.
   */
  readonly onHand: number | null;
  /** Counted in the item's pack, as the counter chose (cart-packs.ts); `qty` stays in pieces. */
  readonly inPacks?: boolean | undefined;
  /** The pieces it held before it was switched to packs, until its count changes. */
  readonly before?: number | undefined;
}

/** A cart line with what it sells for. */
export interface PricedLine extends CartLine {
  /** Null while the prices load, or when the item has no price in this category. */
  readonly unitPrice: number | null;
  readonly amount: number | null;
  /** How the item comes in a box; null for one that does not. */
  readonly pack: ItemPack | null;
}

/** What to add: an item, or one option of a product. */
export type { CartPick };

/** A sale saved: what the done step shows. */
export interface SaleDone {
  /** For its receipt. */
  readonly saleId: string;
  readonly saleNumber: string;
  /** The day Riwayat has it on. */
  readonly soldAt: number;
  readonly total: number;
  /** Change handed back on the cash lines. */
  readonly change: number;
  /** Some of it was paid in cash: only then is "no change" worth saying. */
  readonly cash: boolean;
  readonly customerName: string | null;
  /** Left owing on bon under the customer's name, 0 when none. */
  readonly bon: number;
  /** "Tukar barang": the sale whose pieces paid for this one, and what goes back of their worth. */
  readonly exchange: {
    readonly saleNumber: string;
    readonly amount: number;
    /** Paid beside it; bon apart. */
    readonly paid: number;
    /** Cash given back now, and what waits for an owner to give back from Kas. */
    readonly cashBack: number;
    readonly waits: number;
  } | null;
}

/** "Tukar barang" on the cart: the goods brought back pay for the ones in it. */
export interface CartExchange {
  readonly draft: ExchangeDraft;
  /** What they pay of the cart as it is now. */
  readonly pays: number;
  /** What the cart falls short of their worth: money back to the customer, 0 when it does not. */
  readonly left: number;
  /** What the customer pays for the rest of the cart, rounding in it; null while prices load. */
  readonly due: number | null;
  /** How much less than their worth the cart comes to, what came off a bon with it; 0 when none. */
  readonly rest: number;
  /** `rest` is more than this person may take off a sale, so the cart cannot be saved yet. */
  readonly blocked: boolean;
  /** Lets go of the exchange: an ordinary cart again. */
  readonly detach: () => void;
}

export interface Sale {
  readonly customer: SaleCustomerRow | null;
  readonly setCustomer: (customer: SaleCustomerRow | null) => void;
  /**
   * Opens the customer pick, or says why it stays shut: another customer's prices would change the
   * total under a QR already shown or paid.
   */
  readonly pickCustomer: (open: () => void) => void;
  /** The category the customer buys at, Umum's until the list loads. */
  readonly categoryId: string | null;
  readonly categoryName: string;
  /** Whoever is selling may set sell prices themselves: an item with no price says where. */
  readonly setsPrices: boolean;
  /** More than Umum on the list: only then is the category worth showing. */
  readonly hasCategories: boolean;
  readonly lines: readonly PricedLine[];
  /** The cart at its prices, before pakets and any discount; null while a line has no price yet. */
  readonly gross: number | null;
  /**
   * "Paket": the pakets the cart's lines make up (paket.ts `applyPakets`), each with what one saves;
   * their saving comes off before the discount.
   */
  readonly pakets: readonly SalePaket[];
  /** The business's pakets on the list, to put one's items in the cart at once. */
  readonly paketList: readonly PaketRow[];
  /** Puts a paket's items in the cart, added to what is there. */
  readonly addPaket: (paket: PaketRow) => void;
  /**
   * Whether a paket comes off at this customer's prices: its items cost more alone than it does.
   * True while the prices are read.
   */
  readonly paketOffered: (paket: PaketRow) => boolean;
  /** An amount off the whole sale, the seller's own or approved. */
  readonly discount: SaleDiscount;
  /** Bon for the named customer: part or all of the sale left owing, within their limit. */
  readonly bon: SaleBon;
  /** False when the cart is locked and nothing went in; the person is told why. */
  readonly add: (pick: CartPick) => boolean;
  /** Several items at once with how many of each ("Isi dari pesan"), added to what is there. */
  readonly addLines: (lines: readonly { readonly pick: CartPick; readonly qty: number }[]) => void;
  /** In pieces, whichever unit the line counts in. */
  readonly setQty: (itemId: string, qty: number) => void;
  /** Counts a line in its item's pack, or in pieces again. */
  readonly setUnit: (itemId: string, unit: LineUnit) => void;
  readonly remove: (itemId: string) => void;
  /** One piece fewer, and the line goes with its last; a locked cart says why it stays. */
  readonly takeOne: (itemId: string) => void;
  /** The cart holds as many lines as a sale may. */
  readonly full: boolean;
  readonly pieces: number;
  /** What the sale comes to: the lines less pakets and the discount. Null while a line has no price yet. */
  readonly total: number | null;
  /**
   * "Pembulatan": paid all in cash here and now, what the total rounds by to the store's step
   * (cash-rounding.ts); the customer pays the total with it. 0 otherwise.
   */
  readonly rounding: number;
  /** The store's step for it, Rp; 0 rounds nothing. */
  readonly roundingStep: number;
  /** Lines with no price in the customer's category: the sale waits until an owner sets one. */
  readonly unpriced: readonly PricedLine[];
  readonly payment: {
    readonly lines: readonly PaymentLine[];
    readonly setLines: (lines: readonly PaymentLine[]) => void;
    readonly newKey: () => string;
    /** Against what is still due: the total less what the QR already took or is bringing in. */
    readonly entry: PaymentEntry;
    /** QRIS through Xendit, with `show` opening the cart on the server before its QR. */
    readonly qris: QrisCheckout;
    /** Paid by QR and in this device's ledger: the sale counts it. */
    readonly paidByQr: number;
    /** The server's QRIS calls; absent where the device cannot reach it. */
    readonly qrisPort: QrisPort | undefined;
    /** Test mode: whoever manages the methods may have Xendit pay a QR. */
    readonly canSimulate: boolean;
    /** The customer's deposit ("Titipan"), offered as a method while something is left. */
    readonly deposit: PaymentDeposit | null;
    /** What the lines take from it. */
    readonly fromDeposit: number;
    /** The DP on its penawaran, already on the lines; 0 once the counter changes them. */
    readonly downPaid: number;
    /**
     * The QR line to show next, when showing it is all that is left to do: the cart's main button
     * then shows it. Null otherwise.
     */
    readonly nextQr: string | null;
  };
  /**
   * Money came in, or may still come in, by QR for this cart: it cannot be emptied, and its total
   * cannot drop below what was paid.
   */
  readonly heldByQr: boolean;
  /** Paid or being paid by QR, or its discount waiting: no line may change. */
  readonly locked: boolean;
  /** Why the cart takes no change now; null while it does. */
  readonly lockedText: string | null;
  readonly accounts: readonly PaymentAccountRow[];
  /** Everything is in: a cart, every price, and payments of exactly the total. */
  readonly ready: boolean;
  /** Something is in the cart or the customer was picked: leaving would lose it. */
  readonly touched: boolean;
  readonly runner: ActionRunner;
  readonly changeCheck: ChangeCheck;
  readonly submit: () => void;
  /** The sale just saved, until a new one is started. */
  readonly done: SaleDone | null;
  /**
   * Another number each time the cart in hand starts over (sold, emptied, held, another taken up):
   * a screen keys what it holds open for the cart by it, so nothing is left open for the next one.
   */
  readonly cartKey: number;
  /**
   * What is typed on the cart as it stands (quantities, payment, discount, bon); calling the result
   * puts it back, for a barcode a scanner typed into one of those fields.
   */
  readonly mark: () => () => void;
  /** Counts the times `mark` put the fields back, so each drops the text it was showing. */
  readonly putBacks: number;
  /** Clears everything for the next customer. */
  readonly startNew: () => void;
  /** "Kosongkan keranjang": the cart wiped before it was paid, which stays on record. */
  readonly emptyCart: () => void;
  /** Carts set aside on this device, oldest first. */
  readonly held: readonly CartDraft[];
  /**
   * Carts of this store paid by QR and never saved, which no cart on this device holds: the device
   * that took the payment lost them. Carrying on with one rings it up here, oldest first.
   */
  readonly paidCarts: readonly PaidCart[];
  /**
   * "Tahan": the cart can be set aside (something in it, no QR, room in the list). One whose
   * discount waits for its answer may be: the request is on the cart's own id.
   */
  readonly canHold: boolean;
  readonly hold: () => void;
  /** Carry on with a held cart; the cart in hand, if any, is held in its place. */
  readonly resume: (key: string) => void;
  /**
   * "Penawaran": the quote the cart was made from, read; `holds` while its prices still count (not
   * past its last day nor withdrawn). Null for a cart from no quote.
   */
  readonly quote: {
    readonly detail: QuoteDetail | null;
    readonly holds: boolean;
    /** An item the cart has more of than quoted, so at the list price now; null while none. */
    readonly over: { readonly name: string; readonly qty: number } | null;
    /** Let go for the usual prices; the sale closes it all the same. */
    readonly usual: boolean;
    /** Lets go of its prices: the cart is at the list again. Null once let go. */
    readonly detach: (() => void) | null;
  } | null;
  /** "Tukar barang": the goods brought back that pay for this cart; null for an ordinary one. */
  readonly exchange: CartExchange | null;
  /**
   * Starts a cart for goods that replace those brought back, the cart in hand set aside first;
   * false when it cannot be (being paid, or no room to set it aside).
   */
  readonly fromExchange: (start: ExchangeStart) => boolean;
  /**
   * Takes a quote into the cart to be sold, the cart in hand set aside first; false when it cannot
   * be (a QR open, or no room to set the cart aside).
   */
  readonly fromQuote: (detail: QuoteDetail) => boolean;
  /** "Isi lagi" on a sale the server refused: its cart; false when this one cannot be set aside. */
  readonly fromRefused: (cart: CartDraft) => boolean;
  /** The cart may be kept as a quote: a named customer, every price, no QR, not from a quote. */
  readonly canQuote: boolean;
  /** "Simpan penawaran": the cart kept as a quote until `validUntil`, then emptied. */
  readonly saveQuote: (validUntil: number, note: string) => void;
  /** The quote just saved, until it is closed or a new cart starts. */
  readonly quoteSaved: QuoteSaved | null;
  readonly closeQuoteSaved: () => void;
}

/** A quote just saved from the cart: what its done step shows. */
export interface QuoteSaved {
  readonly quoteId: string;
  readonly quoteNumber: string;
  readonly total: number;
  readonly customerName: string;
  readonly validUntil: number;
}

/** The device's kept carts, from the app's device drafts. */
export interface SaleDraftKeeping {
  readonly restored: SalesDraft | null;
  readonly onChange: (draft: SalesDraft | null) => void;
}

const NO_ITEMS_READ: ReadonlyMap<string, ItemPricesRow> = new Map();
const NO_ACCOUNTS: readonly PaymentAccountRow[] = [];
const NO_PAKETS: readonly PaketRow[] = [];
const NO_SALE_PAKETS: readonly SalePaket[] = [];

interface CheckoutOpened {
  readonly id: string;
  readonly saleNumber: string;
  readonly total: number;
}

function usePaymentAccounts(): readonly PaymentAccountRow[] | null {
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'paymentAccounts',
  );
  if (accounts.status === 'ready') return accounts.data;
  return accounts.status === 'error' ? NO_ACCOUNTS : null;
}

/** Bon on the cart, as the screens draw it. */
export interface SaleBon extends BonState {
  readonly on: boolean;
  /** The limit in force for the customer, and what they already owe here. */
  readonly limit: number;
  readonly owed: number;
  /** Of `owed`, what is past its due date: no new bon until it is paid. */
  readonly overdue: number;
  readonly setOn: (on: boolean) => void;
  /** The amount left owing; null goes back to everything not paid now. */
  readonly setAmount: (amount: number | null) => void;
}

/** `now` is the device's clock (the demo's own on the phone preview), for when bon falls due. */
export function useSale(keeping?: SaleDraftKeeping, now: () => number = Date.now): Sale {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const changeCheck = useChangeCheck();
  const cash = useCashDrawer();
  const drawer = useDrawerHere();
  const loadedAccounts = usePaymentAccounts();
  const accounts = loadedAccounts ?? NO_ACCOUNTS;

  // The cart in hand and those held come back as the device kept them.
  const [restored] = useState(() => keeping?.restored ?? null);
  const [discountDraft, setDiscountDraft] = useState<DiscountDraft>(
    restored?.current?.discount ?? NO_DISCOUNT,
  );
  const [bonDraft, setBonDraft] = useState<BonDraft>(restored?.current?.bon ?? NO_BON);
  const [customer, setCustomer] = useState<SaleCustomerRow | null>(
    restored?.current?.customer ?? null,
  );
  const [cart, setCart] = useState<readonly CartLine[]>(restored?.current?.lines ?? []);
  // "Penawaran": the quote the cart was made from, whose prices it charges while it holds.
  const [quoteId, setQuoteId] = useState<string | null>(restored?.current?.quoteId ?? null);
  // "Gunakan harga biasa": the cart is at the list, and the sale still closes the quote.
  const [usualPrices, setUsualPrices] = useState(restored?.current?.usualPrices ?? false);
  const [exchangeKept, setExchange] = useState<ExchangeDraft | null>(
    restored?.current?.exchange ?? null,
  );
  // When the cart in hand was started and what was taken off it; null while it has nothing in it.
  const rung = useRef<Rung | null>(rungOf(restored?.current ?? null));
  const [quoteSaved, setQuoteSaved] = useState<QuoteSaved | null>(null);
  const [held, setHeld] = useState<readonly CartDraft[]>(restored?.held ?? []);
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(null);
  // The DP of a quote the cart let go of: still the customer's Titipan, so it still pays first.
  const [keptDownPaid, setKeptDownPaid] = useState<PaymentDeposit | null>(null);
  const [done, setDone] = useState<SaleDone | null>(null);
  const keys = useRef(0);
  const money = useMoneyRuntime();
  // The cart's id on the server once a QR is asked for, with the number and total it was opened at.
  const [checkout, setCheckout] = useState<CheckoutOpened | null>(
    restored?.current?.checkout ?? null,
  );
  // The cart's own id, minted when a discount is asked for it or a QR opens it; its sale takes it.
  const checkoutId = useRef<string | null>(
    restored?.current?.checkout?.id ?? restored?.current?.saleId ?? null,
  );
  const [cartId, setCartId] = useState<string | null>(checkoutId.current);
  // The refused sale the cart was filled in from: it stays that sale until it is emptied on purpose.
  const [refusedId, setRefusedId] = useState<string | null>(
    restored?.current?.refused === true ? restored.current.saleId : null,
  );
  const mintCartId = (): string => {
    const id = (checkoutId.current ??= runtime.newId());
    setCartId(id);
    return id;
  };
  const [showing, setShowing] = useState<string | null>(null);
  const [cartKey, setCartKey] = useState(0);
  const toast = useToast();

  const roundingRead = useSalesQuery(
    async (rt) => (await rt.query('cashRounding', {})).rows[0]?.step ?? 0,
    'cashRounding',
  );
  const roundingStep = roundingRead.status === 'ready' ? roundingRead.data : 0;

  const categories = useSalesQuery(
    async (rt) => (await rt.query('priceCategories', {})).rows as readonly PriceCategoryRow[],
    'priceCategories',
  );
  const categoryRows = categories.status === 'ready' ? categories.data : [];
  const umum = categoryRows.find((row) => row.isUmum) ?? null;
  // Read again for the customer in hand: a cart held or kept since may name a category the owner
  // has changed, and the server prices the sale at the one in force now.
  const terms = useSalesQuery(
    async (rt) =>
      customer === null
        ? null
        : (((await rt.query('customerTerms', { customerIds: [customer.id], now: now() }))
            .rows[0] as CustomerTermsRow | undefined) ?? null),
    `saleCustomerTerms:${customer?.id ?? ''}`,
  );
  const termsNow =
    terms.status === 'ready' && terms.data?.customerId === customer?.id ? terms.data : null;
  const categoryId = termsNow?.categoryId ?? customer?.categoryId ?? umum?.id ?? null;
  const category = categoryRows.find((row) => row.id === categoryId) ?? umum;

  const paketRead = useSalesQuery(
    async (rt) => (await rt.query('pakets', {})).rows as readonly PaketRow[],
    'pakets',
  );
  const paketList = paketRead.status === 'ready' ? paketRead.data : NO_PAKETS;
  // The cart's items, and every paket's: whether a paket is offered at this customer's prices.
  const ids = [
    ...new Set([
      ...cart.map((line) => line.itemId),
      ...paketList.flatMap((paket) => paket.items.map((item) => item.itemId)),
    ]),
  ];
  const idsKey = [...ids].sort().join(',');
  const prices = useSalesQuery(
    async (rt) =>
      ids.length === 0
        ? NO_ITEMS_READ
        : new Map(
            ((await rt.query('itemPrices', { itemIds: ids })).rows as readonly ItemPricesRow[]).map(
              (row) => [row.itemId, row],
            ),
          ),
    `salePrices:${idsKey}`,
  );
  // The last prices read stay shown while a new line's are read, so the total does not flicker.
  const lastPrices = useRef<ReadonlyMap<string, ItemPricesRow>>(NO_ITEMS_READ);
  if (prices.status === 'ready') lastPrices.current = prices.data;

  const quoteRead = useSalesQuery(
    async (rt) =>
      quoteId === null
        ? null
        : ((await rt.query('quote', { quoteId, now: now() })).rows[0] ?? null),
    `saleQuote:${quoteId ?? ''}`,
  );
  const quote = quoteRead.status === 'ready' ? quoteRead.data : null;
  // A cart its QR already paid for keeps the terms it was opened on while they hold (checkout-opened.ts).
  const openedRead = useSalesQuery(
    async (rt) =>
      checkout === null
        ? null
        : ((await rt.query('saleCheckout', { checkoutId: checkout.id })).rows[0] ?? null),
    `saleCheckout:${checkout?.id ?? ''}`,
  );
  const opened = openedRead.status === 'ready' ? openedRead.data : null;
  const openedSame =
    opened !== null &&
    sameAsOpened(opened, {
      customerId: customer?.id ?? null,
      lines: cart,
      discount: discountDraft.amount === null ? null : { amount: discountDraft.amount, reason: '' },
    })
      ? opened
      : null;
  const openedOn =
    openedSame?.terms != null && termsHoldAt(openedSame.terms, now()) ? openedSame.terms : null;
  const lapsed = openedSame?.terms != null && openedOn === null;
  // A cart another device lost says it only by the prices it was opened on.
  const atList = usualPrices || (openedSame?.terms != null && openedSame.terms.quoteId === null);
  // Past its last day, withdrawn, sold once already, or let go for the usual prices, the quote lends
  // nothing: the cart is at the list again (rules.ts `quoteHeld`).
  const quoteNow =
    quote !== null &&
    !atList &&
    quote.customerId === customer?.id &&
    (openedOn?.quoteId === quote.id || quoteHolds(quote, now())) &&
    (quote.saleId === null || quote.saleId === cartId);
  // What a sale from the cart names, so the quote is sold with it: also past its last day, or at the
  // usual prices, when it lends none.
  const quoteSold =
    quoteNow ||
    (quote !== null &&
      quote.customerId === customer?.id &&
      quote.cancelledAt === null &&
      (quote.saleId === null || quote.saleId === cartId));
  // The quote is its customer's own: with another picked it lends nothing and is not shown, and it
  // is back once they are picked again.
  const quoteShown =
    quoteId !== null && !usualPrices && (quote === null || quote.customerId === customer?.id);
  const lent = quoteNow ? lentByQuote(quote, cart) : null;
  const quoted: ReadonlyMap<string, number> =
    openedOn === null
      ? (lent?.prices ?? new Map())
      : new Map(openedOn.prices.map((line) => [line.itemId, line.unitPrice]));

  const read = lastPrices.current;
  const lines: readonly PricedLine[] = cart.map((line) => {
    const unitPrice =
      quoted.get(line.itemId) ??
      priceIn(read, line.itemId, categoryId) ??
      // Off the list by now: a paid cart keeps its price, so it can still be rung up.
      openedSame?.terms?.prices.find((one) => one.itemId === line.itemId)?.unitPrice ??
      null;
    // The stock as it is now: it may have sold out while the cart was held.
    const onHand = read.has(line.itemId) ? read.get(line.itemId)!.onHand : line.onHand;
    return {
      ...line,
      onHand,
      unitPrice,
      amount: unitPrice === null ? null : unitPrice * line.qty,
      pack: read.get(line.itemId)?.pack ?? null,
    };
  });

  // More of an item than quoted, dearer by now: said over the cart.
  const overQuoted = (quoteNow ? quote.lines : []).find((asked) =>
    lines.some(
      (line) =>
        line.itemId === asked.itemId &&
        line.qty > asked.qty &&
        line.unitPrice !== null &&
        line.unitPrice > asked.unitPrice,
    ),
  );

  // A quote named by the cart is read before its prices count: else a total would jump.
  const pricesRead =
    cart.every((line) => read.has(line.itemId)) &&
    (quoteId === null || quoteRead.status !== 'loading');
  const unpriced = pricesRead ? lines.filter((line) => line.unitPrice === null) : [];
  const gross =
    pricesRead && unpriced.length === 0
      ? lines.reduce((sum, line) => sum + (line.amount ?? 0), 0)
      : null;
  // A cart opened for a QR keeps the pakets it was opened with, whatever its goods replace.
  const openedPakets = openedOn?.pakets ?? NO_SALE_PAKETS;
  const offered = withQuoted(paketList, lent?.pakets ?? []);
  // Pieces no paket of this cart needs replace the goods first, whatever order they were picked in.
  const spare = outsidePakets(
    lines,
    applyPakets(lines, offered).map(({ paketId, count }) => ({
      items: offered.find((paket) => paket.id === paketId)?.items ?? [],
      count,
    })),
  );
  const exchange = useExchangeNow(
    exchangeKept,
    openedPakets.length > 0
      ? []
      : [...spare, ...lines.map((line, i) => ({ ...line, qty: line.qty - spare[i]!.qty }))].flatMap(
          ({ itemId, qty, unitPrice }) =>
            unitPrice === null || qty === 0
              ? []
              : [{ itemId, qty, unitPrice, productId: read.get(itemId)?.productId ?? null }],
        ),
  );
  // Goods that keep the paket of those they replace make up no paket of this cart.
  const loose = lines.map((line) => ({
    ...line,
    qty: (exchange?.kept ?? []).reduce(
      (left, one) => (one.by === line.itemId ? left - one.qty : left),
      line.qty,
    ),
  }));
  const cartPakets =
    gross === null ? NO_SALE_PAKETS : (openedOn?.pakets ?? applyPakets(loose, offered));
  // The pieces of a paket swapped for its other colours keep its saving on this sale.
  const pakets =
    gross === null || exchange?.saving === undefined
      ? cartPakets
      : [...cartPakets, { paketId: exchange.saleId, count: 1, ...exchange.saving }];
  const net = gross === null ? null : gross - paketsSaving(pakets);
  const discount = useSaleDiscount({
    draft: discountDraft,
    onDraft: setDiscountDraft,
    gross: net,
    cartId: mintCartId,
    knownCartId: cartId,
    quoted:
      quoteNow && quote.discount > 0
        ? { amount: quote.discount, gross: quote.total + quote.discount }
        : null,
  });
  const total = net === null ? null : net - discount.applied;
  const paketsSent = cartPakets.map(({ paketId, count }) => ({ paketId, count }));
  const discountReady = ['none', 'own', 'approved', 'quoted'].includes(discount.status);
  const appliedDiscount =
    discount.applied > 0 ? { amount: discount.applied, reason: discountDraft.reason.trim() } : null;
  const pieces = cart.reduce((sum, line) => sum + line.qty, 0);
  const qrMoney = useMoneyQuery(
    async (rt) =>
      checkout === null
        ? null
        : ((await rt.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: checkout.id }))
            .rows[0] ?? null),
    `saleMoney:${checkout?.id ?? ''}`,
  );
  const recorded = useMemo(
    () =>
      qrMoney.status !== 'ready'
        ? null
        : new Set((qrMoney.data?.entries ?? []).map((entry) => entry.id)),
    [qrMoney],
  );
  const paidByQr = qrMoney.status === 'ready' ? (qrMoney.data?.paid ?? 0) : 0;
  // Goods brought back pay first, up to what the cart comes to.
  const swapped = Math.min(exchange?.credit ?? 0, Math.max(0, (total ?? 0) - paidByQr));
  const swapLeft =
    exchange === null || total === null || cart.length === 0 ? 0 : exchange.credit - swapped;
  // Goods worth less than what came back take the difference off the old sale, whether it was paid
  // or still on bon: the server weighs all of it as a refund (rules.ts, `requireSwapWithinLimit`).
  const swapRest =
    exchange === null || total === null || cart.length === 0
      ? 0
      : Math.max(0, exchange.credit + exchange.offBon - (exchange.rounding ?? 0) - total);
  const refunds = money.hasPermission(MONEY_PERMISSION.refund);
  const swapBlocked =
    swapRest > 0 &&
    asksApproval(refunds, refunds ? money.limitOf(MONEY_PERMISSION.refund) : null, swapRest);
  // "Titipan": what the customer left with this store pays like any method, up to what is left.
  const deposit: PaymentDeposit | null =
    customer !== null && termsNow !== null && termsNow.deposit > 0
      ? { customerId: customer.id, left: termsNow.deposit }
      : null;
  // What the counter took now, or shows a QR for: money in hand, never let go for bon. Beside
  // another line each amount was set on purpose, once its method is picked.
  const beforeBon = Math.max(0, (total ?? 0) - paidByQr - swapped);
  const typedPaid = (typedLines ?? []).reduce((sum, line) => {
    const amount = rupiah(line.amount) ?? 0;
    if (line.qr !== undefined && recorded?.has(line.qr.id) === true) return sum;
    if (line.qr !== undefined && qrStands(checkout?.id, line.qr.id, recorded)) return sum + amount;
    const set = typedLines !== null && typedLines.length > 1 && line.account !== NO_METHOD;
    return sum + (set ? amount : moneyInHand(line, deposit, beforeBon));
  }, 0);
  // The DP on the penawaran it is made from pays first, until the counter types the payment itself.
  const quoteDownPaid =
    quoteId !== null
      ? quote !== null && quote.customerId === customer?.id
        ? quote.downPaid
        : 0
      : keptDownPaid !== null && keptDownPaid.customerId === customer?.id
        ? keptDownPaid.left
        : 0;
  const downPaid =
    typedLines === null && deposit !== null ? Math.min(quoteDownPaid, deposit.left, beforeBon) : 0;
  const bonNow = bonState(
    bonDraft,
    termsNow,
    customer !== null && (customer.phone ?? '').trim() !== '',
    total === null ? null : beforeBon,
    runtime.hasPermission(SALES_PERMISSION.setCustomerCategory),
    typedPaid + downPaid,
  );
  const bonReady =
    bonNow.status === 'unavailable' ||
    bonNow.status === 'overdue' ||
    bonNow.status === 'off' ||
    bonNow.status === 'ok';
  const due = Math.max(0, (total ?? 0) - paidByQr - swapped - bonNow.applied);
  // One line follows what is due as the cart changes, until its amount is typed (`followDue`).
  const qris = useQrisCheckout({
    port: money.qris,
    document:
      checkout === null
        ? null
        : { kind: SALES_DOCUMENT_KIND, id: checkout.id, label: checkout.saleNumber },
    lines: typedLines ?? startingLines(due, downPaid),
    follow: (shown, pending) => followDue(shown, due - pending, deposit),
    setLines,
    recorded,
    newId: () => money.newId(),
  });
  // Paid all in cash, here and now: never with a QR or bon in it.
  const allCash =
    checkout === null &&
    paidByQr === 0 &&
    bonNow.applied === 0 &&
    qris.lines.length > 0 &&
    qris.lines.every((line) => pickedAccount(line.account, accounts) === cash.ref);
  const rounded =
    allCash && total !== null && discountReady ? cashRounding(total, roundingStep) : 0;
  // Nothing to round when the cash left to pay beside goods brought back is less than the step.
  const rounding = due + rounded > 0 ? rounded : 0;
  // A line still at what was due before rounding follows the rounded figure.
  const paymentLines =
    rounding === 0
      ? qris.lines
      : qris.lines.map((line) =>
          rupiah(line.amount) === due ? { ...line, amount: String(due + rounding) } : line,
        );
  const entry = paymentEntry(
    due + rounding - qris.pending,
    paymentLines,
    accounts,
    cash.ref,
    qris.qrAccounts,
    qris.blocking,
    deposit,
  );
  const heldByQr = paidByQr > 0 || qris.pending > 0 || qris.blocking > 0;
  // Paid (or being paid) by QR, or its discount waiting for an answer: the lines stay as they are,
  // so what is saved is what the customer paid for and what the discount was asked on.
  const locked = heldByQr || discount.status === 'waiting';
  // As it is when goods arrive: a scan reads the item first, and may land a moment later. While the
  // cart is being saved it is about to be emptied, and with it anything put in now.
  const lock = useRef<SalesKey | null>(null);
  lock.current = runner.busy
    ? 'sales.checkout.lockedSaving'
    : !locked
      ? null
      : lockedKey(heldByQr, qris.blocking > 0);
  /** Whether the cart may not change now; the person is told why. */
  const refused = (): boolean => {
    const why = lock.current;
    if (why === null) return false;
    toast?.({
      // A toast is one line; the cart itself says it in full.
      message: tsales(
        why === 'sales.checkout.lockedDiscount' ? 'sales.checkout.lockedDiscountToast' : why,
      ),
      tone: 'neutral',
    });
    return true;
  };
  /** Puts goods in the cart; a locked one says why it cannot take them. */
  const putIn = (update: (all: readonly CartLine[]) => readonly CartLine[]): boolean => {
    if (refused()) return false;
    // The next customer's first item puts away the sale or the quote just saved.
    setDone(null);
    setQuoteSaved(null);
    rung.current ??= { at: Date.now(), removed: [] };
    setCart(update);
    return true;
  };
  const qrProblems = Object.entries(entry.problems);
  const nextQr =
    discountReady &&
    total !== null &&
    qris.open === null &&
    qris.blocking === 0 &&
    entry.overpaid === 0 &&
    qrProblems.length > 0 &&
    qrProblems.every(([, problem]) => problem === 'qr')
      ? (paymentLines.find((line) => entry.problems[line.key] === 'qr' && qrAmountOk(line))?.key ??
        null)
      : null;
  // The last pieces of a Paket swapped for the same product: what they cost was paid already.
  const nothingToPay = total === 0 && paidByQr === 0 && exchange?.saving !== undefined;
  // An amount typed beside it is money the counter took: it is lowered or saved, never dropped.
  const paidUp =
    typedPaid === 0 &&
    (nothingToPay ||
      paidUpByQr(total, paidByQr, openedSame !== null) ||
      // Goods brought back, or bon, cover all of it: no payment is taken beside them.
      ((swapped > 0 || bonNow.applied > 0) &&
        total !== null &&
        due === 0 &&
        (paidByQr === 0 || entry.overpaid === 0)));

  const ready =
    cart.length > 0 &&
    total !== null &&
    (total > 0 || nothingToPay) &&
    (total >= paidByQr || paidUp) &&
    loadedAccounts !== null &&
    recorded !== null &&
    qris.pending === 0 &&
    qris.blocking === 0 &&
    (entry.complete || paidUp) &&
    discountReady &&
    bonReady &&
    !swapBlocked &&
    done === null;

  // The QR asked for while the cart was being opened on the server, shown once it is.
  const showQr = qris.show;
  useEffect(() => {
    if (showing === null || checkout === null || checkout.total !== total) return;
    setShowing(null);
    showQr(showing);
  }, [showing, checkout, total, showQr]);

  /** Put the cart on record as it is emptied. It never waits for that, nor stops for it. */
  const recordEmptied = (last: readonly PricedLine[]): void => {
    const kept = rung.current;
    rung.current = null;
    if (kept === null || last.length === 0) return;
    runtime
      .run('recordEmptiedCart', {
        lines: heldLines(last.map(takenOff), kept.removed).map((line) => ({
          ...line,
          name: line.name.slice(0, MAX_SALE_LINE_NAME),
        })),
      })
      .catch(() => undefined);
  };

  /** Nothing was in the cart yet: its payment, discount, bon and id go; whose cart it is stays. */
  const startOver = (discountNow: DiscountDraft): void => {
    setLines(null);
    setCheckout(null);
    setShowing(null);
    checkoutId.current = refusedId;
    setCartId(refusedId);
    setDiscountDraft(discountNow);
    setBonDraft(NO_BON);
    keys.current = 0;
    setCartKey((n) => n + 1);
  };
  const clear = (): void => {
    startOver(NO_DISCOUNT);
    setRefusedId(null);
    checkoutId.current = null;
    setCartId(null);
    rung.current = null;
    setCustomer(null);
    setCart([]);
    setKeptDownPaid(null);
    setQuoteId(null);
    setUsualPrices(false);
    setExchange(null);
  };

  // Kept on the device as it changes; the app skips a write that repeats the last one.
  const onDraft = keeping?.onChange;
  useEffect(() => {
    if (onDraft === undefined) return;
    const current: CartDraft | null =
      cart.length === 0 && customer === null && checkout === null && exchange === null
        ? null
        : {
            key: 'current',
            customer,
            lines: [...cart],
            checkout,
            saleId: cartId,
            ...(refusedId === null ? {} : { refused: true }),
            discount: discountDraft === NO_DISCOUNT ? null : discountDraft,
            bon: bonDraft.on ? bonDraft : null,
            quoteId,
            usualPrices,
            exchange,
            total,
            rungAt: rung.current?.at ?? null,
            removed: [...(rung.current?.removed ?? [])],
            heldAt: null,
          };
    onDraft(current === null && held.length === 0 ? null : { current, held: [...held] });
  }, [
    onDraft,
    customer,
    cart,
    checkout,
    cartId,
    refusedId,
    discountDraft,
    bonDraft,
    quoteId,
    usualPrices,
    exchange,
    total,
    held,
  ]);

  const inHand = (heldAt: number): CartDraft => ({
    key: `held-${String(heldAt)}-${String(held.length)}`,
    customer,
    lines: [...cart],
    checkout,
    saleId: cartId,
    ...(refusedId === null ? {} : { refused: true }),
    discount: discountDraft === NO_DISCOUNT ? null : discountDraft,
    bon: bonDraft.on ? bonDraft : null,
    quoteId,
    usualPrices,
    exchange,
    total,
    rungAt: rung.current?.at ?? null,
    removed: [...(rung.current?.removed ?? [])],
    heldAt,
  });
  const take = (entry: CartDraft): void => {
    rung.current = rungOf(entry);
    setCustomer(entry.customer);
    setCart(entry.lines);
    setLines(null);
    setKeptDownPaid(null);
    setCheckout(entry.checkout);
    setShowing(null);
    checkoutId.current = entry.checkout?.id ?? entry.saleId;
    setCartId(checkoutId.current);
    setRefusedId(entry.refused === true ? entry.saleId : null);
    setDiscountDraft(entry.discount ?? NO_DISCOUNT);
    setBonDraft(entry.bon ?? NO_BON);
    setQuoteId(entry.quoteId);
    setUsualPrices(entry.usualPrices);
    setExchange(entry.exchange);
    keys.current = 0;
    setCartKey((n) => n + 1);
  };
  const canHold =
    cart.length > 0 &&
    !heldByQr &&
    done === null &&
    held.length < MAX_HELD_CARTS &&
    qris.blocking === 0 &&
    qris.pending === 0 &&
    qris.open === null;
  const hold = (): void => {
    if (!canHold) return;
    // Read now, not when React runs the update: `clear` lets go of what was taken off.
    const aside = inHand(Date.now());
    setHeld((all) => [...all, aside]);
    clear();
    runner.clearError();
  };
  // Carts paid by QR that no cart here holds: another device took the payment and lost the cart.
  const lost = useSalesQuery(
    async (rt) =>
      rt.hasPermission(SALES_PERMISSION.sell)
        ? (await rt.query('lostCarts', { paidBefore: Date.now() - LOST_CART_AFTER_MS })).rows
        : [],
    'lostCarts',
  );
  const paidCarts = useMemo(() => {
    const kept = new Set(
      [checkout, ...held.map((cartHeld) => cartHeld.checkout)].map((one) => one?.id),
    );
    return (lost.status === 'ready' ? lost.data : [])
      .filter((row: LostCartRow) => !kept.has(row.id))
      .map(paidCartOf);
  }, [lost, checkout, held]);

  const canResume = (key: string): boolean =>
    qris.blocking === 0 &&
    qris.pending === 0 &&
    (cart.length === 0 || held.filter((cartHeld) => cartHeld.key !== key).length < MAX_HELD_CARTS);
  const resume = (key: string): void => {
    const entry =
      held.find((cartHeld) => cartHeld.key === key) ??
      paidCarts.find((paidCart) => paidCart.cart.key === key)?.cart;
    if (entry === undefined || qris.blocking > 0 || qris.pending > 0) return;
    const rest = held.filter((cartHeld) => cartHeld.key !== key);
    // A cart another device lost leaves no place in the list for the one in hand.
    if (cart.length > 0 && rest.length >= MAX_HELD_CARTS) {
      toast?.({ message: tsales('sales.held.full', { max: MAX_HELD_CARTS }), tone: 'neutral' });
      return;
    }
    // The cart in hand takes the resumed one's place in the list.
    setHeld(cart.length > 0 ? [...rest, inHand(Date.now())] : rest);
    take(entry);
    setDone(null);
    setQuoteSaved(null);
    runner.clearError();
  };
  // "Penawaran": the cart priced for its named customer, kept as a quote instead of sold.
  const canQuote =
    customer !== null &&
    cart.length > 0 &&
    !quoteShown &&
    exchange === null &&
    gross !== null &&
    discountReady &&
    checkout === null &&
    refusedId === null &&
    !heldByQr &&
    done === null;
  const saveQuote = (validUntil: number, note: string): void => {
    if (!canQuote || customer === null) return;
    const id = mintCartId();
    const buyer = customer.name;
    void runner
      .run(() =>
        runtime.run('writeQuote', {
          quoteId: id,
          customerId: customer.id,
          lines: cart.map((line) => ({ itemId: line.itemId, qty: line.qty })),
          discount: appliedDiscount,
          pakets: paketsSent,
          validUntil,
          note: note.trim() === '' ? null : note.trim(),
        }),
      )
      .then((result) => {
        if (result === undefined) return;
        setQuoteSaved({
          quoteId: result.quoteId,
          quoteNumber: result.quoteNumber,
          total: result.total,
          customerName: buyer,
          validUntil,
        });
        clear();
      });
  };
  // An empty cart in place of the one in hand, which is set aside first; false when it cannot be.
  const setAside = (): boolean => {
    if (qris.blocking > 0 || qris.pending > 0) return false;
    if (cart.length > 0) {
      if (!canHold) return false;
      const aside = inHand(Date.now());
      setHeld((all) => [...all, aside]);
    }
    clear();
    setDone(null);
    setQuoteSaved(null);
    runner.clearError();
    return true;
  };
  const fromExchange = (start: ExchangeStart): boolean => {
    if (!setAside()) return false;
    setCustomer(start.customer);
    setExchange(start.exchange);
    return true;
  };
  // "Isi lagi" on a refused sale: its cart, or the one already filled in from it.
  const fromRefused = (refused: CartDraft): boolean => {
    if (cartId !== null && cartId === refused.saleId) return true;
    const waiting = held.find((cartHeld) => cartHeld.saleId === refused.saleId);
    if (waiting !== undefined) {
      if (!canResume(waiting.key)) return false;
      resume(waiting.key);
      return true;
    }
    if (!setAside()) return false;
    take(refused);
    rung.current = { at: Date.now(), removed: [] };
    return true;
  };
  // A quote taken into the cart to be sold.
  const fromQuote = (detail: QuoteDetail): boolean => {
    if (!setAside()) return false;
    setCustomer({
      id: detail.customerId,
      name: detail.customerName,
      phone: detail.customerPhone,
      categoryId: detail.categoryId,
    });
    setCart(
      detail.lines.map((line) => ({
        itemId: line.itemId,
        name: line.name,
        qty: line.qty,
        onHand: line.onHand,
      })),
    );
    rung.current = { at: Date.now(), removed: [] };
    setQuoteId(detail.id);
    setDiscountDraft(quoteDiscount(detail));
    return true;
  };

  const detachQuote = (): void => {
    // Emptied later, the cart lets go of the quote itself, whose DP still pays first.
    if (customer !== null) setKeptDownPaid({ customerId: customer.id, left: quoteDownPaid });
    setUsualPrices(true);
  };

  const startNew = (): void => {
    clear();
    setDone(null);
    setQuoteSaved(null);
    runner.clearError();
  };

  const emptyCart = (): void => {
    if (runner.busy) return;
    recordEmptied(lines);
    startNew();
  };

  /**
   * Open the cart on the server as it is now (again if it changed, nothing if not), then show the QR.
   * Its goods go with it, so another device can ring it up if this one loses the cart.
   */
  const show = (key: string): void => {
    if (total === null || cart.length === 0 || !discountReady) return;
    const id = mintCartId();
    void runner
      .run(() =>
        runtime.run('openCheckout', {
          checkoutId: id,
          customerId: customer?.id ?? null,
          lines: cart.map((line) => ({ itemId: line.itemId, qty: line.qty })),
          discount: appliedDiscount,
          pakets: paketsSent,
          quoteId: quoteSold ? quoteId : null,
          quoteLapsed: !quoteNow,
          lapsed,
        }),
      )
      .then((opened) => {
        if (opened === undefined) return;
        setCheckout({ id, saleNumber: opened.saleNumber, total: opened.total });
        setShowing(key);
      });
  };

  const submit = (): void => {
    if (!ready || total === null) return;
    const payments = paidUp ? [] : [...entry.payments];
    const change = paidUp ? 0 : entry.change;
    const byCash = payments.some((payment) => payment.account === cash.ref);
    const save = (): void => {
      void runner
        .run(async () => {
          const input = {
            customerId: customer?.id ?? null,
            lines: cart.map((line) => ({ itemId: line.itemId, qty: line.qty })),
            checkoutId: checkout?.id ?? null,
            saleId: checkout === null ? checkoutId.current : null,
            discount: appliedDiscount,
            payments,
            bon: bonNow.applied,
            rounding,
            pakets: paketsSent,
            quoteId: quoteSold ? quoteId : null,
            quoteLapsed: !quoteNow,
            lapsed,
          };
          if (exchange === null)
            return { ...(await runtime.run('recordSale', input)), cashBack: 0 };
          const { saleId, saleNumber, reason, lines: back } = exchange;
          const result = await runtime.run('exchangeSale', {
            back: {
              saleId,
              reason,
              lines: back.map(({ itemId, qty, damaged, cause }) => ({
                itemId,
                qty,
                damaged,
                cause,
              })),
            },
            sale: input,
          });
          // Goods worth less: the rest is still on the sale they came from, and its cash goes back.
          const cashBack =
            result.left > 0
              ? await cashBackAfter(money, { id: saleId, saleNumber }, false, drawer)
              : 0;
          return { ...result, cashBack };
        })
        .then((result) => {
          if (result === undefined) return;
          // Only here, once per sale: a reprint opens nothing.
          if (byCash) drawer.open();
          setDone({
            saleId: result.saleId,
            saleNumber: result.saleNumber,
            soldAt: now(),
            total: result.total,
            change,
            cash: byCash,
            customerName: customer?.name ?? null,
            bon: bonNow.applied,
            exchange:
              exchange === null
                ? null
                : {
                    saleNumber: exchange.saleNumber,
                    amount: exchange.credit,
                    paid: result.total - swapped - bonNow.applied,
                    cashBack: result.cashBack,
                    waits: Math.max(0, swapLeft - result.cashBack),
                  },
          });
          // Saved: the cart is empty at once, so nothing on screen still reads as in it.
          clear();
        });
    };
    openFirst(byCash, () => changeCheck.guard(payments, save));
  };
  const openFirst = useOpenFirst(submit);

  /** A cart line with `qty` pieces in it, as many as one may hold (cart-packs.ts). */
  const holding = (line: CartLine, qty: number): CartLine => ({
    ...line,
    ...withPieces(
      { ...line, pack: read.get(line.itemId)?.pack ?? null },
      Math.max(1, Math.min(MAX_SALE_QTY, qty)),
    ),
  });

  const addLines: Sale['addLines'] = (picked) =>
    putIn((all) => {
      let next = [...all];
      for (const { pick, qty } of picked) {
        const at = next.findIndex((line) => line.itemId === pick.itemId);
        if (at >= 0) {
          const line = next[at]!;
          next[at] = holding(line, line.qty + qty);
        } else if (next.length < MAX_SALE_LINES) {
          next = [
            ...next,
            {
              itemId: pick.itemId,
              name: pick.name,
              qty: Math.max(1, Math.min(MAX_SALE_QTY, qty)),
              onHand: pick.onHand,
            },
          ];
        }
      }
      return next;
    });

  /** What is about to leave the cart stays in mind while the cart does. */
  const remember = (line: PricedLine): void => {
    const kept = rung.current;
    if (kept === null) return;
    rung.current = { ...kept, removed: heldLines(kept.removed, [takenOff(line)]) };
  };

  const setQty = (itemId: string, qty: number): void => {
    const line = lines.find((one) => one.itemId === itemId);
    if (locked || line === undefined) return;
    if (qty < line.qty) remember(line);
    setCart((all) => all.map((one) => (one.itemId === itemId ? holding(one, qty) : one)));
  };

  const setUnit = (itemId: string, unit: LineUnit): void => {
    const line = lines.find((one) => one.itemId === itemId);
    if (locked || line === undefined || line.pack === null) return;
    const counted = inUnit(line, unit);
    if (counted.qty < line.qty) remember(line);
    setCart((all) => all.map((one) => (one.itemId === itemId ? { ...one, ...counted } : one)));
  };

  const remove = (itemId: string): void => {
    const line = lines.find((one) => one.itemId === itemId);
    const kept = rung.current;
    // While the sale is being saved the cart is no longer the counter's to empty.
    if (locked || runner.busy || line === undefined || kept === null) return;
    setCart((all) => all.filter((one) => one.itemId !== itemId));
    if (lines.length > 1) {
      remember(line);
    } else {
      // A clock set back since then makes the age negative: no slip of the finger either.
      const age = Date.now() - kept.at;
      if (age >= 0 && age < EMPTIED_AFTER_MS) rung.current = null;
      else recordEmptied([line]);
      // As "Kosongkan": the next goods owe nothing to these. The buyer stays, picked before the
      // goods as often as not, and with them an exchange or a quote and the discount it promised.
      startOver(quoteNow ? quoteDiscount(quote) : NO_DISCOUNT);
      if (!quoteShown) {
        setQuoteId(null);
        setUsualPrices(false);
      }
    }
  };

  const takeOne = (itemId: string): void => {
    const line = lines.find((one) => one.itemId === itemId);
    if (line === undefined || refused()) return;
    if (line.qty <= 1) {
      remove(itemId);
      return;
    }
    remember(line);
    // From the count as it is by then: two quick presses take two.
    setCart((all) => all.map((one) => (one.itemId === itemId ? holding(one, one.qty - 1) : one)));
  };

  const [putBacks, setPutBacks] = useState(0);
  const mark = (): (() => void) => {
    const kept = rung.current;
    return () => {
      rung.current = kept;
      setCart(cart);
      setLines(typedLines);
      setDiscountDraft(discountDraft);
      setBonDraft(bonDraft);
      setQuoteId(quoteId);
      setUsualPrices(usualPrices);
      setPutBacks((n) => n + 1);
    };
  };

  return {
    customer,
    // Only what the cart keeps: a row from the list carries its category's name besides.
    pickCustomer: (open) => {
      if (!heldByQr) open();
      else toast?.({ message: tsales(lockedKey(true, qris.blocking > 0)), tone: 'neutral' });
    },
    setCustomer: (picked) => {
      if (heldByQr && picked?.id !== customer?.id) return;
      // Bon is the customer's own: another customer starts without it (as without a quote, which
      // `quoteShown` keeps to its own).
      if (picked?.id !== customer?.id) setBonDraft(NO_BON);
      setCustomer(picked === null ? null : keptCustomer(picked));
    },
    categoryId,
    categoryName: category === null ? '' : categoryName(category),
    setsPrices: runtime.hasPermission(SALES_PERMISSION.setPrices),
    hasCategories: categoryRows.length > 1,
    lines,
    gross,
    pakets,
    paketList,
    paketOffered: (paket) => {
      if (!paket.items.every((item) => read.has(item.itemId))) return true;
      const saving = paketSaving(paket, (itemId) => priceIn(read, itemId, categoryId));
      return saving !== null && saving > 0;
    },
    addPaket: (paket) => addLines(paket.items.map((item) => ({ pick: item, qty: item.qty }))),
    discount,
    bon: {
      ...bonNow,
      on: bonDraft.on,
      limit: termsNow?.bonLimit ?? 0,
      owed: termsNow?.bonOwed ?? 0,
      overdue: termsNow?.bonOverdue ?? 0,
      // Beside cash or a code typed on a line that follows what is due, the bon keeps its amount
      // while that is corrected: it would otherwise move with every key.
      setOn: (on) =>
        setBonDraft({
          on,
          amount:
            on && holdsTyped(typedLines ?? []) && typedPaid > 0
              ? Math.min(beforeBon - typedPaid, bonNow.room ?? 0) || null
              : null,
        }),
      setAmount: (amount) => setBonDraft({ on: true, amount }),
    },
    add: (pick) =>
      putIn((all) => {
        const found = all.find((line) => line.itemId === pick.itemId);
        if (found !== undefined) {
          return all.map((line) => (line === found ? holding(line, line.qty + 1) : line));
        }
        if (all.length >= MAX_SALE_LINES) return all;
        return [...all, { itemId: pick.itemId, name: pick.name, qty: 1, onHand: pick.onHand }];
      }),
    addLines,
    setQty,
    setUnit,
    remove,
    takeOne,
    full: cart.length >= MAX_SALE_LINES,
    pieces,
    total,
    rounding,
    roundingStep,
    unpriced,
    payment: {
      lines: paymentLines,
      setLines,
      newKey: () => `line${String((keys.current += 1))}`,
      entry,
      // Everything this cart's QRs brought in, synced in here or still coming: a cart carried on
      // from another device shows what its QR already took.
      qris: { ...qris, show, received: Math.max(qris.received, paidByQr + qris.pending) },
      paidByQr,
      nextQr,
      qrisPort: money.qris,
      canSimulate: canSimulateQris(runtime.hasPermission),
      deposit,
      fromDeposit: paymentLines.reduce(
        (sum, line) => sum + (line.account === DEPOSIT_METHOD ? (rupiah(line.amount) ?? 0) : 0),
        0,
      ),
      downPaid: Math.min(due, downPaid),
    },
    heldByQr,
    locked,
    lockedText: locked ? tsales(lockedKey(heldByQr, qris.blocking > 0)) : null,
    accounts,
    ready,
    touched: cart.length > 0 || customer !== null || exchange !== null,
    runner,
    changeCheck,
    submit,
    done,
    cartKey,
    mark,
    putBacks,
    startNew,
    emptyCart,
    held,
    paidCarts,
    canHold,
    hold,
    resume,
    quote: quoteShown
      ? {
          detail: quote,
          holds: quoteNow,
          over: overQuoted ?? null,
          usual: false,
          detach: detachQuote,
        }
      : usualPrices && quoteSold
        ? { detail: quote, holds: false, over: null, usual: true, detach: null }
        : null,
    exchange:
      exchange === null
        ? null
        : {
            draft: exchange,
            pays: swapped,
            left: swapLeft,
            rest: swapRest,
            due: total === null ? null : due + rounding,
            blocked: swapBlocked,
            detach: () => setExchange(null),
          },
    fromExchange,
    fromRefused,
    fromQuote,
    canQuote,
    saveQuote,
    quoteSaved,
    closeQuoteSaved: () => setQuoteSaved(null),
  };
}

/** Why a locked cart takes no change: a QR still to be paid, one paid, or a discount asked for. */
function lockedKey(heldByQr: boolean, unpaidQr: boolean): SalesKey {
  if (!heldByQr) return 'sales.checkout.lockedDiscount';
  return unpaidQr ? 'sales.checkout.lockedQr' : 'sales.checkout.lockedPaid';
}

/** The discount a quote promised, as the cart starts from it. */
function quoteDiscount(quote: Pick<QuoteDetail, 'discount' | 'discountReason'>): DiscountDraft {
  return quote.discount > 0
    ? { amount: quote.discount, reason: quote.discountReason ?? '' }
    : NO_DISCOUNT;
}

/** The cart in hand since its first item: when that was, and what was taken off it. */
interface Rung {
  readonly at: number;
  readonly removed: readonly TakenOffLine[];
}

function rungOf(cart: CartDraft | null): Rung | null {
  if (cart === null || cart.lines.length === 0) return null;
  return { at: cart.rungAt ?? 0, removed: cart.removed };
}

function takenOff(line: PricedLine): TakenOffLine {
  return { itemId: line.itemId, name: line.name, qty: line.qty, unitPrice: line.unitPrice };
}

function keptCustomer(row: SaleCustomerRow): SaleCustomerRow {
  return { id: row.id, name: row.name, phone: row.phone, categoryId: row.categoryId };
}

/** How many of an item are in the cart, for a search row's badge. */
export function qtyInCart(sale: Pick<Sale, 'lines'>, itemId: string): number {
  return sale.lines.find((line) => line.itemId === itemId)?.qty ?? 0;
}

/** Whether the payment lines show: something is due now, or an amount typed is still there to lower. */
export function paymentShown(sale: Pick<Sale, 'total' | 'bon' | 'exchange' | 'payment'>): boolean {
  if (sale.total === null) return false;
  return (
    sale.total > sale.bon.applied + (sale.exchange?.pays ?? 0) || sale.payment.lines.length > 0
  );
}

/**
 * Paid in full by QR, synced in: nothing is left to take. A QR paid twice (one cancelled but still
 * paid), or prices lowered since, leave more than the cart comes to; the extra is given back from
 * Kas ("Lebih bayar"). Goods taken off a cart after it was paid (`sameCart` no longer) leave it
 * short of what was paid: not paid up.
 */
export function paidUpByQr(total: number | null, paidByQr: number, sameCart: boolean): boolean {
  if (total === null) return false;
  return paidByQr === total || (paidByQr > total && sameCart);
}

/**
 * What stands over the save: what the customer pays now, what stays on bon and the change to give, or
 * the way a QR is taken, so it is read where the button is pressed, never scrolled away above it. A
 * line each, so an amount never breaks at a large font.
 */
export function checkoutLine(sale: Sale): string | undefined {
  const swap = sale.exchange;
  // What the customer does not hand over now: on bon, paid by QR already, by goods brought back, or
  // from their Titipan (unless that pays all of it).
  const covered = sale.bon.applied + sale.payment.paidByQr + (swap?.pays ?? 0);
  const rest = (sale.total ?? 0) + sale.rounding - covered;
  const beside = covered + (sale.payment.fromDeposit < rest ? sale.payment.fromDeposit : 0);
  const bon =
    sale.bon.applied === 0
      ? null
      : tsales('sales.checkout.allBon', { amount: formatMoney(sale.bon.applied) });
  const lines = (...facts: readonly (string | null)[]): string =>
    facts.filter((fact) => fact !== null).join('\n');
  // The change to hand back, once it is all paid: said over the save so it is never below the fold.
  // With what it comes to, so the counter checks both as the money is handed back.
  if (sale.ready && sale.payment.entry.change > 0 && sale.total !== null) {
    return lines(
      tsales(beside === 0 ? 'sales.checkout.dueLine' : 'sales.checkout.dueNowLine', {
        amount: formatMoney(sale.total + sale.rounding - beside),
      }),
      bon,
      tsales('sales.checkout.changeLine', { amount: formatMoney(sale.payment.entry.change) }),
    );
  }
  if (sale.total === null) return undefined;
  if (cashBesideBon(sale)) return undefined;
  // Paid in full by QR already: the total stands in the cart and the hint says it is paid.
  if (sale.ready && sale.payment.paidByQr > 0 && sale.payment.paidByQr >= sale.total) {
    return undefined;
  }
  // Nothing to say of money until something replaces the goods brought back.
  if (swap !== null && sale.lines.length === 0) return undefined;
  if (swap !== null && swap.blocked) return undefined;
  if (swap !== null && swap.left > 0) {
    return tsales('sales.exchange.giveBack', { amount: formatMoney(swap.left) });
  }
  const now = Math.max(0, sale.total + sale.rounding - beside);
  if (swap !== null && now === 0 && sale.bon.applied === 0) {
    return tsales('sales.exchange.covered');
  }
  const amount = formatMoney(now);
  const qrLine = sale.payment.lines.find((line) => line.key === sale.payment.nextQr);
  if (qrLine !== undefined) {
    const method =
      sale.accounts.find((account) => `account:${account.id}` === qrLine.account)?.name ?? 'QRIS';
    return tsales('sales.checkout.qrLine', {
      // Its own part where the rest is paid another way.
      amount: formatMoney(rupiah(qrLine.amount) ?? now),
      method: joinFactsWhole([method]),
    });
  }
  if (now === 0 && bon !== null) return bon;
  return beside > 0
    ? lines(tsales('sales.checkout.dueNowLine', { amount }), bon)
    : tsales('sales.checkout.dueLine', { amount });
}

/**
 * Cash is in the box while bon takes all there is to pay: that cash would be recorded nowhere, so
 * the bon comes down first.
 */
function cashBesideBon(sale: Pick<Sale, 'payment' | 'bon' | 'ready'>): boolean {
  const { lines, entry } = sale.payment;
  return (
    !sale.ready &&
    sale.bon.applied > 0 &&
    (entry.overpaid > 0 || entry.paid === 0) &&
    lines.some((line) => (rupiah(line.tendered) ?? 0) > 0)
  );
}

/** What saving does, where the cart does not show it: an exchange whose rest goes on bon. */
function readyHintKey(sale: Pick<Sale, 'payment' | 'bon' | 'exchange'>): SalesKey | null {
  const nothingPaid = sale.payment.entry.payments.length === 0 && sale.payment.paidByQr === 0;
  return nothingPaid && sale.bon.status === 'ok' && (sale.exchange?.pays ?? 0) > 0
    ? 'sales.exchange.restBon'
    : null;
}

export function saleHintKey(
  sale: Pick<
    Sale,
    'lines' | 'total' | 'unpriced' | 'payment' | 'ready' | 'discount' | 'bon' | 'exchange'
  >,
): SalesKey | null {
  if (sale.lines.length === 0) return 'sales.hint.empty';
  if (sale.unpriced.length > 0) return 'sales.hint.noPrice';
  if (sale.total === null) return 'sales.hint.loading';
  switch (sale.discount.status) {
    case 'incomplete':
      return 'sales.hint.discountIncomplete';
    case 'tooLarge':
      return 'sales.hint.discountTooLarge';
    case 'ask':
      return sale.discount.holds ? 'sales.discount.askOverLimit' : 'sales.hint.discountAsk';
    case 'waiting':
      return 'sales.hint.discountWaiting';
    case 'rejected':
      return 'sales.hint.discountRejected';
    default:
      break;
  }
  // Neither is put right by the bon: said first.
  if (sale.exchange?.blocked === true) return 'sales.exchange.cheaperNext';
  // A QR the customer can still pay: it is paid, or cancelled, before anything else.
  if (sale.payment.qris.blocking > 0) return 'sales.hint.qrOpen';
  switch (sale.bon.status) {
    case 'empty':
      return 'sales.hint.bonEmpty';
    case 'tooLarge':
      return 'sales.hint.bonTooLarge';
    case 'overRoom':
      return 'sales.hint.bonOverRoom';
    default:
      break;
  }
  if (sale.ready) {
    if (sale.payment.paidByQr > sale.total) return 'sales.hint.paidTwice';
    // Paid in full by QR already (a cart carried on, or paid here): nothing more is taken.
    if (sale.payment.paidByQr > 0 && sale.payment.paidByQr === sale.total)
      return 'sales.hint.paidByQr';
    return readyHintKey(sale);
  }
  if (sale.payment.qris.pending > 0) return 'sales.hint.qrComing';
  if (sale.total < sale.payment.paidByQr) return 'sales.hint.belowPaid';
  const problems = Object.values(sale.payment.entry.problems);
  if (problems.includes('pick')) return 'sales.hint.pick';
  if (problems.includes('deposit')) return 'sales.hint.depositOver';
  if (cashBesideBon(sale)) return 'sales.hint.cashBesideBon';
  // Too much in: taking some off, not filling more in, is what is left to do.
  if (sale.payment.entry.overpaid > 0) return 'sales.hint.overpaid';
  if (problems.includes('qr')) return 'sales.hint.showQr';
  if (problems.includes('tendered')) return 'sales.hint.tendered';
  if (problems.includes('reference')) return 'sales.hint.reference';
  return 'sales.hint.payment';
}

/**
 * What the footer says under the cart: what still stands in the way of saving, or what it does that the cart
 * does not show. Null where the button says it already.
 */
/** The part of the checkout the line over the save is about, for its way there; null when none is. */
export type SalePart = 'items' | 'discount' | 'bon' | 'payment';

const HINT_PART: Partial<Record<SalesKey, SalePart>> = {
  'sales.hint.noPrice': 'items',
  'sales.hint.discountIncomplete': 'discount',
  'sales.hint.discountTooLarge': 'discount',
  'sales.hint.discountRejected': 'discount',
  'sales.hint.bonEmpty': 'bon',
  'sales.hint.bonTooLarge': 'bon',
  'sales.hint.bonOverRoom': 'bon',
  'sales.hint.qrOpen': 'payment',
  'sales.hint.pick': 'payment',
  'sales.hint.depositOver': 'payment',
  'sales.hint.cashBesideBon': 'payment',
  'sales.hint.overpaid': 'payment',
  'sales.hint.tendered': 'payment',
  'sales.hint.reference': 'payment',
  'sales.hint.payment': 'payment',
};

export function saleHintPart(sale: Parameters<typeof saleHintKey>[0]): SalePart | null {
  const key = saleHintKey(sale);
  return key === null ? null : (HINT_PART[key] ?? null);
}

export function saleHint(
  sale: Pick<
    Sale,
    'lines' | 'total' | 'unpriced' | 'payment' | 'ready' | 'discount' | 'bon' | 'exchange'
  >,
): string | null {
  const key = saleHintKey(sale);
  if (key === null || key === 'sales.hint.showQr') return null;
  const { entry } = sale.payment;
  // Something is in, not all of it: say how much is missing.
  if (
    key === 'sales.hint.payment' &&
    entry.remaining > 0 &&
    (entry.payments.length > 0 || sale.payment.paidByQr > 0)
  ) {
    return tsales('sales.hint.short', { amount: formatMoney(entry.remaining) });
  }
  // Why less than the total is asked for.
  if (key === 'sales.hint.pick' && sale.payment.downPaid > 0) {
    return tsales('sales.downPayment.pickRest', {
      paid: formatMoney(sale.payment.downPaid),
      left: formatMoney(entry.paid - sale.payment.downPaid),
    });
  }
  if (key === 'sales.hint.cashBesideBon') {
    // What is in hand beyond what the bon leaves to pay; cash counted out short of its line is only that.
    const inHand = sale.payment.lines.reduce((sum, line) => {
      const amount = rupiah(line.amount) ?? 0;
      const cash = rupiah(line.tendered) ?? 0;
      return sum + (cash > 0 && (amount === 0 || cash < amount) ? cash : amount);
    }, 0);
    const over = inHand - Math.max(0, entry.paid - entry.overpaid);
    const bon = sale.bon.applied - over;
    return bon > 0 ? tsales(key, { amount: formatMoney(bon) }) : tsales('sales.hint.cashNoBon');
  }
  return tsales(key);
}

/** "Rp 1.110.000 jika disetujui": the total once a waiting discount is approved; else null. */
export function totalIfApproved(sale: Pick<Sale, 'total' | 'discount'>): string | null {
  const pending = pendingDiscount(sale.discount);
  if (pending === 0 || sale.total === null) return null;
  return tsales('sales.discount.ifApproved', { amount: formatMoney(sale.total - pending) });
}

/** A customer to sell to, with their category's name. */
export interface SaleCustomerChoice extends SaleCustomerRow {
  readonly categoryName: string;
  /** Buys at Umum: no category worth showing. */
  readonly atUmum: boolean;
}

/**
 * The store's customers for `text` (the newest when nothing is typed), each with their category.
 * The last list stays while the next is read; `current` says the one shown is for `text`.
 */
export function useSaleCustomers(
  text: string,
  retry = 0,
): QueryState<readonly SaleCustomerChoice[]> & { readonly current: boolean } {
  const read = useSalesQuery(
    async (rt) => {
      const [customers, categories] = await Promise.all([
        rt.query('saleCustomers', { text, limit: 30 }),
        rt.query('priceCategories', {}),
      ]);
      const rows = categories.rows as readonly PriceCategoryRow[];
      const byId = new Map(rows.map((row) => [row.id, row]));
      const choices = (customers.rows as readonly SaleCustomerRow[]).map((row) => {
        const category = byId.get(row.categoryId);
        return {
          ...row,
          categoryName: category === undefined ? '' : categoryName(category),
          atUmum: category === undefined || category.isUmum,
        };
      });
      return { text, choices };
    },
    `saleCustomers:${text}:${String(retry)}`,
  );
  return read.status === 'ready'
    ? { status: 'ready', data: read.data.choices, current: read.data.text === text }
    : { ...read, current: false };
}

/** What was searched for and not found, as the new customer's number or name. */
function customerFrom(searched: string): { readonly name: string; readonly phone: string } {
  const text = searched.trim();
  return /\d/.test(text) ? { name: '', phone: text } : { name: text, phone: '' };
}

/** "Tambah pelanggan" at the till or in Pelanggan: a name, and a number when there is one. */
export interface NewCustomerForm {
  readonly canAdd: boolean;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly phone: string;
  readonly setPhone: (phone: string) => void;
  readonly phoneWrong: boolean;
  /** Another customer who has the number typed; it may still be saved. */
  readonly holder: { readonly id: string; readonly name: string } | null;
  /** Takes `holder` instead of making a new customer. */
  readonly pickHolder: () => void;
  readonly ready: boolean;
  readonly runner: ActionRunner;
  /** Saves the customer (or finds the same one) and hands them on. */
  readonly save: () => void;
  readonly reset: () => void;
  /** Starts from what was searched for and not found: most likely the new customer. */
  readonly startFrom: (searched: string) => void;
  /** Something was typed here, beyond what it started from. */
  readonly dirty: boolean;
}

/** Whoever takes in servisan may add customers; the list is the same one. */
export function useCanAddCustomer(): boolean {
  return useSalesRuntime().hasPermission(REPAIR_PERMISSION.intake);
}

/**
 * `onCustomer` gets the customer saved, or the one who already has the number once they are taken
 * instead; `onSaved` only hears of a save. `searched` is what the form starts from.
 */
export function useNewCustomer(
  onCustomer: (customer: SaleCustomerRow) => void,
  onSaved?: () => void,
  searched = '',
): NewCustomerForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const canAdd = useCanAddCustomer();
  const [start, setStart] = useState(() => customerFrom(searched));
  const [name, setName] = useState(start.name);
  const [phone, setPhone] = useState(start.phone);
  const phoneWrong = phone.trim() !== '' && phoneInvalid(phone);
  const holder = useNumberHolder(phone, null);
  // The same name and number is that customer again, whom saving picks.
  const another =
    holder !== null && !recordedAs(holder, { name, phone: normalizePhone(phone) }) ? holder : null;
  const ready = name.trim() !== '' && !phoneWrong;
  const startFrom = (text: string): void => {
    const from = customerFrom(text);
    setStart(from);
    setName(from.name);
    setPhone(from.phone);
  };
  const reset = (): void => {
    startFrom('');
    runner.clearError();
  };
  return {
    canAdd,
    name,
    setName,
    phone,
    setPhone,
    phoneWrong,
    holder: another,
    pickHolder: () => {
      if (another === null) return;
      reset();
      onCustomer(another);
    },
    ready,
    runner,
    reset,
    startFrom,
    dirty: name.trim() !== start.name || phone.trim() !== start.phone,
    save: () => {
      if (!ready) return;
      const typed = { name: name.trim(), phone: phone.trim() === '' ? null : phone.trim() };
      void runner
        .run(async () => {
          const { customerId } = await runtime.run('addSaleCustomer', typed);
          // Their category, when the number found someone already here.
          const found = (
            await runtime.query('saleCustomers', { text: typed.phone ?? typed.name, limit: 50 })
          ).rows.find((row: SaleCustomerRow) => row.id === customerId);
          const umum = (await runtime.query('priceCategories', {})).rows.find(
            (row: PriceCategoryRow) => row.isUmum,
          );
          return (
            found ?? {
              id: customerId,
              name: typed.name,
              phone: typed.phone,
              categoryId: umum?.id ?? '',
            }
          );
        })
        .then((customer) => {
          if (customer === undefined) return;
          reset();
          onSaved?.();
          onCustomer(customer);
        });
    },
  };
}

/**
 * The checkout's main button: what is left to do. A discount still to be asked for, then a QR still
 * to be shown or paid, take the save's place; else it saves once everything is in.
 */
export function saleNextStep(sale: Sale): {
  readonly label: string;
  readonly run: () => void;
  readonly disabled: boolean;
} {
  if (sale.discount.needsAsk) {
    return { label: tsales('sales.discount.ask'), run: sale.discount.ask, disabled: false };
  }
  const { nextQr, lines, entry, qris } = sale.payment;
  // A QR the customer can still pay is seen to first, where it is also cancelled.
  const waiting =
    qris.blocking === 0
      ? undefined
      : lines.find(
          (line) => entry.problems[line.key] === 'qr' && qris.qrAccounts.has(line.account ?? ''),
        );
  const stray = qris.blocking === 0 ? undefined : qris.unresolved.find((one) => !one.cancelling);
  const show =
    nextQr !== null
      ? () => qris.show(nextQr)
      : stray !== undefined
        ? () => qris.showAgain(stray.charge.id)
        : waiting !== undefined
          ? () => qris.show(waiting.key)
          : null;
  if (show !== null) return { label: tm('money.qris.show'), run: show, disabled: false };
  return { label: tsales('sales.checkout.save'), run: sale.submit, disabled: !sale.ready };
}

/**
 * A sale to start for a customer picked elsewhere (their page). `nonce` is when it was asked
 * (`Date.now()`): each is taken once, so a screen mounted again with the same request starts nothing.
 */
export type SellTo =
  | { readonly nonce: number; readonly customer: SaleCustomerRow }
  /** "Jadikan penjualan" on a quote in Pesanan: the quote taken into the cart (`fromQuote`). */
  | { readonly nonce: number; readonly quote: QuoteDetail }
  /** "Isi lagi" on a refused sale (`fromRefused`). */
  | { readonly nonce: number; readonly refused: CartDraft }
  /** "Tukar barang" on a sale in Riwayat: its pieces brought back pay for the cart. */
  | { readonly nonce: number; readonly exchange: ExchangeStart };

const sellToTaken = new Set<number>();

/**
 * Takes `sellTo` into the cart once: the customer becomes the buyer. A cart already filled for
 * anyone else (a walk-in too) is held first, or, while it is being paid or with no room to hold it,
 * left as it is with a note why; `onTaken` runs either way (the screen shows its cart). A quote or
 * an exchange is taken into the cart in place of a customer (`fromQuote`, `fromExchange`).
 */
export function useSellTo(
  sale: Sale,
  sellTo: SellTo | null,
  onTaken?: (taken: SellTo) => void,
): void {
  const toast = useToast();
  useEffect(() => {
    if (sellTo === null || sellToTaken.has(sellTo.nonce)) return;
    sellToTaken.add(sellTo.nonce);
    onTaken?.(sellTo);
    if (sale.done !== null) sale.startNew();
    if ('quote' in sellTo) {
      if (!sale.fromQuote(sellTo.quote)) {
        toast?.({ message: tsales('sales.quote.cantTake'), tone: 'neutral' });
      }
      return;
    }
    if ('refused' in sellTo) {
      if (!sale.fromRefused(sellTo.refused)) {
        toast?.({ message: tsales('sales.refused.cantTake'), tone: 'neutral' });
      }
      return;
    }
    if ('exchange' in sellTo) {
      if (!sale.fromExchange(sellTo.exchange)) {
        toast?.({ message: tsales('sales.exchange.cantTake'), tone: 'neutral' });
      }
      return;
    }
    if (sale.lines.length > 0 && sale.customer?.id !== sellTo.customer.id) {
      // Being paid, or no room to hold it: the cart stays as it is, and says why the customer waits.
      if (!sale.canHold) {
        toast?.({
          message: tsales('sales.sell.sellToWaits', { name: sellTo.customer.name }),
          tone: 'neutral',
        });
        return;
      }
      sale.hold();
    }
    // An exchange still without its goods is the earlier buyer's.
    if (sale.lines.length === 0) sale.exchange?.detach();
    sale.setCustomer(sellTo.customer);
  }, [sale, sellTo, onTaken, toast]);
}

/** An item's price in a category, from the prices read; null when unread or unset there. */
function priceIn(
  read: ReadonlyMap<string, ItemPricesRow>,
  itemId: string,
  categoryId: string | null,
): number | null {
  return read.get(itemId)?.prices.find((price) => price.categoryId === categoryId)?.price ?? null;
}
