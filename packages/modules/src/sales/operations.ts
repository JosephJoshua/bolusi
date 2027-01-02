// The `sales` op types. The category list is tenant-wide and the business owner's; a customer's
// category and bon limit are the store's, since customers are each store's own. Everything is read
// with `sales.read`, held by everyone who sells, because the counter prices from it.
import { z } from 'zod';

import { entityUnit, type OperationDeclaration, type OperationUnit } from '@bolusi/core';
import { zMediaRef, zMsEpoch, zUuid, zUuidV7 } from '@bolusi/schemas';

import { MONEY_PERMISSION } from '../money/constants.js';

import {
  billSentApplier,
  paymentPromisedApplier,
  checkoutOpenedApplier,
  saleRecordedApplier,
  saleSettledApplier,
  saleCancelledApplier,
  serviceTakenBackApplier,
  saleReturnedApplier,
  warrantyClaimedApplier,
  warrantySetApplier,
  cashRoundingSetApplier,
  orderWordLearnedApplier,
  customerBonLimitSetApplier,
  customerCategorySetApplier,
  openingAnsweredApplier,
  openingBonRecordedApplier,
  openingBonVoidedApplier,
  quoteWrittenApplier,
  quoteCancelledApplier,
  quoteDownPaidApplier,
  quoteOrderedApplier,
  quoteAgreedApplier,
  orderLinkSetApplier,
  customerKtpMarkedApplier,
  customerKtpRecordedApplier,
  cartEmptiedApplier,
  priceCategoriesSetApplier,
  pricesSetApplier,
  storePricesSetApplier,
  priceRulesSetApplier,
} from './applier.js';
import {
  counterOrderClosedApplier,
  counterOrderSentApplier,
  counterOrderTakenApplier,
} from './counter-orders.js';
import { MAX_KTP_NAME } from './ktp.js';
import { COUNTER_ORDER_CLOSED } from './machine.js';
import { zKeptPieces, zSwapSaving } from './returns.js';
import {
  MAX_DISCOUNT_REASON,
  MAX_DOWN_PAYMENTS,
  MAX_SALE_LINE_NAME,
  MAX_SALE_LINES,
  MAX_SALE_QTY,
  SALE_PLACES,
  SALES_SALE_ENTITY,
  SALES_RETURN_ENTITY,
  MAX_BON_DAYS,
  MAX_BON_LIMIT,
  MAX_CATEGORY_NAME,
  MAX_PRICE_CATEGORIES,
  MAX_PRICES_PER_SAVE,
  MAX_RULE_PERCENT,
  MAX_SELL_PRICE,
  SALES_BILLING_ENTITY,
  SALES_CUSTOMER_ENTITY,
  SALES_CUSTOMER_KTP_ENTITY,
  SALES_OP,
  SALES_PERMISSION,
  SALES_PRICE_CATEGORIES_ENTITY,
  SALES_PRICES_ENTITY,
  SALES_PRICE_RULE_ENTITY,
  SALES_STORE_PRICES_ENTITY,
  SALES_WARRANTY_CLAIM_ENTITY,
  SALES_WARRANTY_ENTITY,
  SALES_CASH_ROUNDING_ENTITY,
  SALES_OPENING_ANSWER_ENTITY,
  CASH_ROUNDING_STEPS,
  MAX_CASH_ROUNDING,
  type CashRoundingStep,
  SALES_ORDER_WORD_ENTITY,
  SALES_OPENING_BON_ENTITY,
  MAX_WARRANTY_DAYS,
  MAX_ORDER_WORDS,
  MAX_QUOTE_NOTE,
  SALES_QUOTE_ENTITY,
  SALES_ORDER_LINK_ENTITY,
  SALES_EMPTIED_CART_ENTITY,
  SALES_COUNTER_ORDER_ENTITY,
  ORDER_DELIVERIES,
} from './constants.js';
import {
  billSentRule,
  paymentPromisedRule,
  checkoutOpenedRule,
  saleRecordedRule,
  saleSettledRule,
  saleCancelledRule,
  serviceTakenBackRule,
  saleReturnedRule,
  warrantyClaimedRule,
  warrantyClaimWhole,
  warrantySetRule,
  ownStoreRule,
  orderWordLearnedRule,
  saleCancelWhole,
  saleSoldWhole,
  saleReturnWhole,
  saleExchangedRule,
  saleExchangeWhole,
  customerBonLimitSetRule,
  customerCategorySetRule,
  openingBonRecordedRule,
  openingBonVoidedRule,
  priceCategoriesSetRule,
  pricesSetRule,
  storePricesSetRule,
  priceRulesSetRule,
  paketSetRule,
  quoteWrittenRule,
  quoteCancelledRule,
  quoteDownPaidRule,
  quoteOrderedRule,
  quoteAgreedRule,
  orderLinkSetRule,
  customerKtpMarkedRule,
  customerKtpRecordedRule,
  counterOrderSentRule,
  counterOrderTakenRule,
  counterOrderClosedRule,
} from './rules.js';
import type { SalesDatabase } from './schema.js';
import { paketDeclaration, zSalePakets } from './paket.js';

export const zBonLimit = z.number().int().min(0).max(MAX_BON_LIMIT);
export const zCategoryName = z.string().trim().min(1).max(MAX_CATEGORY_NAME);

export const zBonDays = z.number().int().min(1).max(MAX_BON_DAYS);

/** A category's name and bon terms. Lists saved before bon had a due date carry no `bonDays`. */
const zCategoryTerms = z
  .object({ name: zCategoryName, bonLimit: zBonLimit, bonDays: zBonDays.optional() })
  .strict();

/**
 * The whole list: Umum, then the others in order. A category left out is archived and its
 * customers buy at Umum again.
 */
const priceCategoriesSetPayloadV1 = z
  .object({
    umum: zCategoryTerms,
    others: z.array(zCategoryTerms.extend({ id: zUuid }).strict()).max(MAX_PRICE_CATEGORIES - 1),
  })
  .strict();

/**
 * v2 names the list it was edited from: `basis` is when that list was saved (Umum's `updatedAt`),
 * null when none was ever saved. A save made from an older list than the newest is refused, so a
 * phone that was offline never undoes another device's categories.
 */
export const priceCategoriesSetPayload = priceCategoriesSetPayloadV1
  .extend({ basis: z.number().int().nonnegative().nullable() })
  .strict();
export type PriceCategoriesSetPayload = z.infer<typeof priceCategoriesSetPayload>;

/** Null puts the customer back at Umum. */
export const customerCategorySetPayload = z.object({ categoryId: zUuid.nullable() }).strict();

/** What a customer owed on bon before the store started with Bolusi, and when it is due. */
export const openingBonRecordedPayload = z
  .object({
    customerId: zUuid,
    amount: z.number().int().min(1).max(MAX_BON_LIMIT),
    dueOn: zMsEpoch,
    note: z.string().trim().max(MAX_DISCOUNT_REASON).nullable(),
  })
  .strict();
export type OpeningBonRecordedPayload = z.infer<typeof openingBonRecordedPayload>;

export const openingBonVoidedPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON) })
  .strict();

/** `none`: nothing was owed before Bolusi; false takes that answer back. */
export const openingAnsweredPayload = z.object({ none: z.boolean() }).strict();
export type OpeningAnsweredPayload = z.infer<typeof openingAnsweredPayload>;

/** Null gives the customer their category's limit again. */
export const customerBonLimitSetPayload = z.object({ bonLimit: zBonLimit.nullable() }).strict();

export const customerKtpRecordedPayload = z
  .object({
    nik: z.string().regex(/^\d{16}$/),
    name: z.string().trim().min(1).max(MAX_KTP_NAME),
    photo: zMediaRef,
  })
  .strict();
export type CustomerKtpRecordedPayload = z.infer<typeof customerKtpRecordedPayload>;

export const customerKtpMarkedPayload = z.object({}).strict();

export const billSentPayload = z.object({}).strict();

/** Null takes the promise off. */
export const paymentPromisedPayload = z.object({ promisedOn: zMsEpoch.nullable() }).strict();
export type PaymentPromisedPayload = z.infer<typeof paymentPromisedPayload>;

export const zSellPrice = z.number().int().min(1).max(MAX_SELL_PRICE);

/**
 * One item's prices on the business's list, by category (Umum's is the business's id). Null clears
 * one: that category then buys at Umum's price. Categories left out keep what they had.
 */
export const pricesSetPayload = z
  .object({
    prices: z
      .array(z.object({ categoryId: zUuid, price: zSellPrice.nullable() }).strict())
      .min(1)
      .max(MAX_PRICE_CATEGORIES)
      .refine((prices) => new Set(prices.map((p) => p.categoryId)).size === prices.length, {
        message: 'a category is listed twice',
      }),
  })
  .strict();
export type PricesSetPayload = z.infer<typeof pricesSetPayload>;

/**
 * What this store charges apart from the business's list, by item and category. Null charges the
 * list's price again. Rows left out keep what they had.
 */
export const storePricesSetPayload = z
  .object({
    prices: z
      .array(z.object({ itemId: zUuid, categoryId: zUuid, price: zSellPrice.nullable() }).strict())
      .min(1)
      .max(MAX_PRICES_PER_SAVE)
      .refine(
        (prices) =>
          new Set(prices.map((p) => `${p.itemId}:${p.categoryId}`)).size === prices.length,
        { message: 'a price is listed twice' },
      ),
  })
  .strict();
export type StorePricesSetPayload = z.infer<typeof storePricesSetPayload>;

/**
 * What one item category's goods cost under Umum's price, by price category, in whole percent. Null
 * takes the rule off: that category then buys at Umum's price. Categories left out keep theirs.
 */
export const priceRulesSetPayload = z
  .object({
    rules: z
      .array(
        z
          .object({
            categoryId: zUuid,
            percent: z.number().int().min(1).max(MAX_RULE_PERCENT).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_PRICE_CATEGORIES)
      .refine((rules) => new Set(rules.map((rule) => rule.categoryId)).size === rules.length, {
        message: 'a category is listed twice',
      }),
  })
  .strict();
export type PriceRulesSetPayload = z.infer<typeof priceRulesSetPayload>;

/** An amount off a whole sale, and why. */
export const zSaleDiscount = z
  .object({
    amount: z.number().int().min(1).max(MAX_SELL_PRICE),
    reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON),
  })
  .strict();
export type SaleDiscount = z.infer<typeof zSaleDiscount>;

/** One item on a sale: how many, at the price its customer's category pays here. */
export const zSaleLine = z
  .object({
    itemId: zUuidV7,
    /** The item's name when it sold, for the receipt and history. */
    name: z.string().trim().min(1).max(MAX_SALE_LINE_NAME),
    qty: z.number().int().min(1).max(MAX_SALE_QTY),
    unitPrice: zSellPrice,
  })
  .strict();

/**
 * A sale as rung up: its number, the customer (null for Umum) and the category its prices came
 * from, each item once, and the total. Its money and stock moves are ops of their own, naming it.
 */
/** What a sale paid all in cash was rounded by: at most half the largest step either way. */
export const saleRecordedRounding = z
  .number()
  .int()
  .min(-MAX_CASH_ROUNDING / 2)
  .max(MAX_CASH_ROUNDING / 2)
  .default(0);

export const saleRecordedPayload = z
  .object({
    saleNumber: z.string().min(1).max(30),
    customerId: zUuid.nullable(),
    categoryId: zUuid,
    lines: z
      .array(zSaleLine)
      .min(1)
      .max(MAX_SALE_LINES)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'an item is listed twice',
      }),
    /**
     * Taken off the lines, with why: the total is the lines less it. Within the seller's price drop
     * limit, or an approved request for this sale. Null when sold at the list.
     */
    discount: zSaleDiscount.nullable().default(null),
    total: z.number().int().min(1),
    /**
     * Left owing on bon by a named customer: the sale is settled with this much still on its money
     * document, paid back from Kas later. 0 when paid in full.
     */
    bon: z.number().int().min(0).default(0),
    /**
     * "Pembulatan": what a sale paid all in cash was rounded by to the store's step, already in the
     * total; negative rounds down. 0 when not rounded.
     */
    rounding: saleRecordedRounding,
    /** "Paket": the pakets the lines made up; each one's saving is already off the total. */
    pakets: zSalePakets,
    /**
     * "Penawaran": the quote it was made from, whose prices and discount it may keep while the
     * quote holds. Null for a sale at the list.
     */
    quoteId: zUuid.nullable().default(null),
    /** "Kirim ke kasir": the order it was made from. Null for a sale rung up at the counter. */
    orderId: zUuid.nullable().default(null),
    /**
     * Who served the customer, when someone else rang the sale up: whoever sent the order, or a
     * salesperson the cashier names. The sale counts for them. Null when the cashier served.
     */
    servedBy: zUuid.nullable().default(null),
  })
  .strict()
  .refine((payload) => payload.bon <= payload.total, {
    message: 'more on bon than the sale',
    path: ['bon'],
  });
export type SaleRecordedPayload = z.infer<typeof saleRecordedPayload>;

export const saleSettledPayload = z.object({}).strict();

/** The lines of a sale or a quote: each item once. */
const zPricedLines = z
  .array(zSaleLine)
  .min(1)
  .max(MAX_SALE_LINES)
  .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
    message: 'an item is listed twice',
  });

/**
 * "Penawaran": goods priced for a named customer at their category's prices then, with any
 * discount and pakets as a sale has them, held until `validUntil`.
 */
export const quoteWrittenPayload = z
  .object({
    quoteNumber: z.string().min(1).max(30),
    customerId: zUuid,
    categoryId: zUuid,
    lines: zPricedLines,
    discount: zSaleDiscount.nullable(),
    pakets: zSalePakets,
    /** The lines less pakets and the discount. */
    total: z.number().int().min(1),
    validUntil: zMsEpoch,
    note: z.string().trim().max(MAX_QUOTE_NOTE).nullable(),
  })
  .strict();
export type QuoteWrittenPayload = z.infer<typeof quoteWrittenPayload>;

/** "Kirim ke kasir": what a customer wants, priced as a sale would be, with nothing off but pakets. */
export const counterOrderSentPayload = z
  .object({
    /** The named customer, or null for one nobody named. */
    customerId: zUuid.nullable(),
    categoryId: zUuid,
    lines: zPricedLines,
    pakets: zSalePakets,
    /** The lines less pakets, as the customer was told. The cashier's cart is priced again. */
    total: z.number().int().min(1),
  })
  .strict();
export type CounterOrderSentPayload = z.infer<typeof counterOrderSentPayload>;

/** `released`: put back by whoever opened it, for any cashier to take. */
export const counterOrderTakenPayload = z.object({ released: z.boolean() }).strict();
export type CounterOrderTakenPayload = z.infer<typeof counterOrderTakenPayload>;

export const counterOrderClosedPayload = z.object({ why: z.enum(COUNTER_ORDER_CLOSED) }).strict();
export type CounterOrderClosedPayload = z.infer<typeof counterOrderClosedPayload>;

/** "Batalkan penawaran", with why. */
export const quoteCancelledPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON) })
  .strict();
export type QuoteCancelledPayload = z.infer<typeof quoteCancelledPayload>;

/** "Terima DP": the payments on the buyer's deposit left for this quote. */
export const quoteDownPaidPayload = z
  .object({ entryIds: z.array(zUuid).min(1).max(MAX_DOWN_PAYMENTS) })
  .strict();
export type QuoteDownPaidPayload = z.infer<typeof quoteDownPaidPayload>;

/**
 * A reseller's order from their link, written by the server: their goods at their category's
 * prices then, with no discount or paket, held for the store to confirm until `validUntil`.
 */
export const quoteOrderedPayload = z
  .object({
    quoteNumber: z.string().min(1).max(30),
    customerId: zUuid,
    categoryId: zUuid,
    lines: zPricedLines,
    total: z.number().int().min(1),
    validUntil: zMsEpoch,
    delivery: z.enum(ORDER_DELIVERIES),
    /** The reseller's note to the store. */
    note: z.string().trim().max(MAX_QUOTE_NOTE).nullable(),
  })
  .strict();
export type QuoteOrderedPayload = z.infer<typeof quoteOrderedPayload>;

/** "Setuju": the buyer agreed to the store's quote from their link. */
export const quoteAgreedPayload = z.object({}).strict();

/**
 * "Link pesanan" made or replaced (a new nonce and its code), or turned off (both null). The code
 * is a hash of the nonce and where the link lives (order-link.ts); the rule checks one against
 * the other.
 */
export const orderLinkSetPayload = z
  .object({
    nonce: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .nullable(),
    code: z
      .string()
      .regex(/^[0-9A-HJKMNP-TV-Z]{12}$/)
      .nullable(),
  })
  .strict()
  .refine((payload) => (payload.nonce === null) === (payload.code === null), {
    message: 'a nonce goes with its code',
    path: ['code'],
  });
export type OrderLinkSetPayload = z.infer<typeof orderLinkSetPayload>;

/** An emptied cart: everything it held, at the prices it showed. */
export const cartEmptiedPayload = z
  .object({
    lines: z
      .array(
        z
          .object({
            itemId: zUuid,
            name: z.string().min(1).max(MAX_SALE_LINE_NAME),
            qty: z.number().int().min(1).max(MAX_SALE_QTY),
            /** Null when the item had no price for the customer. */
            unitPrice: z.number().int().min(1).max(MAX_SELL_PRICE).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_SALE_LINES),
  })
  .strict();
export type CartEmptiedPayload = z.infer<typeof cartEmptiedPayload>;

/** "Batalkan penjualan": the whole sale taken back, with why. */
export const saleCancelledPayload = z
  .object({ reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON) })
  .strict();

/**
 * "Retur barang": pieces of one sale brought back, each item once, damaged ones to Rusak, and
 * their share of what the sale cost (the server works it out again and refuses another figure).
 */
export const saleReturnedPayload = z
  .object({
    saleId: zUuid,
    reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON),
    lines: z
      .array(
        z
          .object({
            itemId: zUuid,
            qty: z.number().int().min(1).max(MAX_SALE_QTY),
            damaged: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_SALE_LINES),
    amount: z.number().int().min(0),
  })
  .strict();
export type SaleReturnedPayload = z.infer<typeof saleReturnedPayload>;

/** As a return, naming the sale of the goods taken instead, which its unit shares. */
export const saleExchangedPayload = saleReturnedPayload
  .extend({
    exchangeTo: zUuidV7,
    /** The pieces swapped for the same product at the same price, which keep their paket whole. */
    kept: zKeptPieces.optional(),
    /** What of their paket's saving the new sale takes off itself (`swapSaving`). */
    saving: zSwapSaving.optional(),
  })
  .strict();
export type SaleExchangedPayload = z.infer<typeof saleExchangedPayload>;

/** "Pembulatan tunai": the step a store rounds a cash sale to from now on. Id = the store id. */
export const cashRoundingSetPayload = z
  .object({
    step: z.union(
      CASH_ROUNDING_STEPS.map((step) => z.literal(step)) as unknown as [
        z.ZodLiteral<CashRoundingStep>,
        z.ZodLiteral<CashRoundingStep>,
        ...z.ZodLiteral<CashRoundingStep>[],
      ],
    ),
  })
  .strict();
export type CashRoundingSetPayload = z.infer<typeof cashRoundingSetPayload>;

/** One item category's warranty, in days from the sale; null for none. Id = the category id. */
export const warrantySetPayload = z
  .object({ days: z.number().int().min(1).max(MAX_WARRANTY_DAYS).nullable() })
  .strict();
export type WarrantySetPayload = z.infer<typeof warrantySetPayload>;

/**
 * Faulty pieces of one item on a sale swapped for the same item. The claim's two stock moves name
 * it: the new pieces out of stock, the faulty ones into Rusak.
 */
export const warrantyClaimedPayload = z
  .object({
    saleId: zUuid,
    itemId: zUuid,
    qty: z.number().int().min(1).max(MAX_SALE_QTY),
    reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON),
  })
  .strict();
export type WarrantyClaimedPayload = z.infer<typeof warrantyClaimedPayload>;

/** A buyer's words matched to an item ("Isi dari pesan"); for that buyer, or anyone when null. */
export const orderWordLearnedPayload = z
  .object({
    customerId: zUuid.nullable(),
    said: z.string().trim().min(1).max(MAX_ORDER_WORDS),
    itemId: zUuid,
  })
  .strict();
export type OrderWordLearnedPayload = z.infer<typeof orderWordLearnedPayload>;

/**
 * A cart that was about to be paid by a payment provider's QR: the number its sale would carry and
 * its total then. On record only: none is opened any more (rules.ts `checkoutOpenedRule`).
 */
const checkoutOpenedPayloadV1 = z
  .object({
    saleNumber: z.string().min(1).max(30),
    total: z.number().int().min(1),
  })
  .strict();
/**
 * The cart as it was opened, its customer, goods and discount besides its total.
 */
export const checkoutOpenedPayload = checkoutOpenedPayloadV1
  .extend({
    customerId: zUuid.nullable(),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: z.number().int().min(1).max(MAX_SALE_QTY) }).strict())
      .min(1)
      .max(MAX_SALE_LINES),
    discount: zSaleDiscount.nullable(),
    /** "Penawaran": the quote the cart was made from. */
    quoteId: zUuid.nullable().default(null),
  })
  .strict();
export type CheckoutOpenedPayload = z.infer<typeof checkoutOpenedPayload>;
/** An op from an app before the cart's goods were kept: its total only. */
export type CheckoutOpenedPayloadV1 = z.infer<typeof checkoutOpenedPayloadV1>;

const P = SALES_PERMISSION;

/** The sale a return brings pieces back from: its pieces' unit closes with it. */
/** A Jasa line of the sale (the op's entity) taken back by its cancel or return. */
export const serviceTakenBackPayload = z
  .object({ itemId: zUuid, qty: z.number().int().min(1).max(MAX_SALE_QTY) })
  .strict();

const saleOfReturn: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly saleId?: unknown }).saleId;
  return typeof id === 'string' ? id : null;
};

/** The new sale an exchange is for, whose unit holds both sides of it. */
const newSaleOfExchange: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly exchangeTo?: unknown }).exchangeTo;
  return typeof id === 'string' ? id : null;
};

export const SALES_OPERATIONS: Readonly<Record<string, OperationDeclaration<SalesDatabase>>> = {
  ...paketDeclaration(paketSetRule),
  [SALES_OP.priceCategoriesSet]: {
    schemaVersion: 2,
    payload: priceCategoriesSetPayload,
    payloadByVersion: { 1: priceCategoriesSetPayloadV1 },
    // A list saved without naming the list it was edited from could undo another device's save.
    minPushVersion: 2,
    scope: 'tenant',
    reversal: 'Superseded by the next sales.price_categories_set.',
    apply: priceCategoriesSetApplier,
    rule: priceCategoriesSetRule,
    permission: P.manageCategories,
    read: P.read,
    entityType: SALES_PRICE_CATEGORIES_ENTITY,
  },
  [SALES_OP.customerCategorySet]: {
    schemaVersion: 1,
    payload: customerCategorySetPayload,
    reversal: 'Superseded by the next sales.customer_category_set.',
    apply: customerCategorySetApplier,
    rule: customerCategorySetRule,
    permission: P.setCustomerCategory,
    read: P.read,
    entityType: SALES_CUSTOMER_ENTITY,
  },
  [SALES_OP.customerBonLimitSet]: {
    schemaVersion: 1,
    payload: customerBonLimitSetPayload,
    reversal: 'Superseded by the next sales.customer_bon_limit_set.',
    apply: customerBonLimitSetApplier,
    rule: customerBonLimitSetRule,
    permission: P.setBonLimit,
    read: P.read,
    entityType: SALES_CUSTOMER_ENTITY,
    audit: {
      fields: [
        {
          field: 'bonLimit',
          after: 'bonLimit',
          before: { previous: [SALES_OP.customerBonLimitSet] },
        },
      ],
    },
  },
  [SALES_OP.customerKtpRecorded]: {
    schemaVersion: 1,
    payload: customerKtpRecordedPayload,
    reversal: 'Superseded by the next sales.customer_ktp_recorded.',
    apply: customerKtpRecordedApplier,
    rule: customerKtpRecordedRule,
    // Whoever sells on bon or takes a Titipan keeps it; only owners read it back.
    permission: P.sell,
    read: P.readKtp,
    entityType: SALES_CUSTOMER_KTP_ENTITY,
  },
  [SALES_OP.customerKtpMarked]: {
    schemaVersion: 1,
    payload: customerKtpMarkedPayload,
    reversal: 'Superseded by the next sales.customer_ktp_marked.',
    apply: customerKtpMarkedApplier,
    rule: customerKtpMarkedRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_CUSTOMER_ENTITY,
  },
  [SALES_OP.billSent]: {
    schemaVersion: 1,
    payload: billSentPayload,
    reversal: 'None: a message sent cannot be taken back; the debt stays listed under Belum lunas.',
    apply: billSentApplier,
    rule: billSentRule,
    permission: P.bill,
    read: P.bill,
    entityType: SALES_BILLING_ENTITY,
    // An owner bills for each of their stores, a closed one's last debts included.
    anyStore: true,
  },
  [SALES_OP.paymentPromised]: {
    schemaVersion: 1,
    payload: paymentPromisedPayload,
    reversal: 'Superseded by the next sales.payment_promised; null takes the promise off.',
    apply: paymentPromisedApplier,
    rule: paymentPromisedRule,
    permission: P.bill,
    read: P.bill,
    entityType: SALES_BILLING_ENTITY,
    // An owner bills for each of their stores, a closed one's last debts included.
    anyStore: true,
  },
  [SALES_OP.openingBonRecorded]: {
    schemaVersion: 1,
    payload: openingBonRecordedPayload,
    reversal: 'Reversed by sales.opening_bon_voided, with its charge taken off.',
    apply: openingBonRecordedApplier,
    rule: openingBonRecordedRule,
    // What the store started with is the owner's to say, as for its bank and kasbon openings.
    permission: MONEY_PERMISSION.recordAccountMoney,
    read: P.read,
    entityType: SALES_OPENING_BON_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.openingBonVoided]: {
    schemaVersion: 1,
    payload: openingBonVoidedPayload,
    reversal: 'Not reversible: the bon is recorded again.',
    apply: openingBonVoidedApplier,
    rule: openingBonVoidedRule,
    permission: MONEY_PERMISSION.recordAccountMoney,
    read: P.read,
    entityType: SALES_OPENING_BON_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.openingAnswered]: {
    schemaVersion: 1,
    payload: openingAnsweredPayload,
    reversal: 'Reversed by answering the other way.',
    apply: openingAnsweredApplier,
    rule: ownStoreRule,
    // Whoever writes those debts down says there are none.
    permission: MONEY_PERMISSION.recordAccountMoney,
    read: P.read,
    entityType: SALES_OPENING_ANSWER_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.pricesSet]: {
    schemaVersion: 1,
    payload: pricesSetPayload,
    scope: 'tenant',
    reversal: 'Reversed by setting the earlier prices again, or null to clear one.',
    apply: pricesSetApplier,
    rule: pricesSetRule,
    permission: P.setPrices,
    read: P.read,
    entityType: SALES_PRICES_ENTITY,
    audit: {
      fields: [
        {
          field: 'sellPrice',
          after: 'price',
          before: { previous: [SALES_OP.pricesSet] },
          list: { key: 'prices', by: 'categoryId', names: SALES_PRICE_CATEGORIES_ENTITY },
        },
      ],
    },
  },
  [SALES_OP.storePricesSet]: {
    schemaVersion: 1,
    payload: storePricesSetPayload,
    reversal: 'Reversed by setting the earlier prices again, or null to follow the list.',
    apply: storePricesSetApplier,
    rule: storePricesSetRule,
    permission: P.setStorePrices,
    read: P.read,
    entityType: SALES_STORE_PRICES_ENTITY,
  },
  [SALES_OP.priceRulesSet]: {
    schemaVersion: 1,
    payload: priceRulesSetPayload,
    scope: 'tenant',
    reversal: 'Reversed by setting the earlier percents again, or null to take one off.',
    apply: priceRulesSetApplier,
    rule: priceRulesSetRule,
    permission: P.setPrices,
    read: P.read,
    entityType: SALES_PRICE_RULE_ENTITY,
    audit: {
      fields: [
        {
          field: 'underUmum',
          after: 'percent',
          before: { previous: [SALES_OP.priceRulesSet] },
          list: { key: 'rules', by: 'categoryId', names: SALES_PRICE_CATEGORIES_ENTITY },
        },
      ],
    },
  },
  [SALES_OP.checkoutOpened]: {
    schemaVersion: 2,
    payload: checkoutOpenedPayload,
    payloadByVersion: { 1: checkoutOpenedPayloadV1 },
    reversal: 'Superseded by the next sales.checkout_opened; the sale rung up takes its place.',
    apply: checkoutOpenedApplier,
    rule: checkoutOpenedRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_SALE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.saleRecorded]: {
    schemaVersion: 1,
    // Stands only with its pieces out of stock, charged and paid (core op-units.ts): settled closes it.
    unit: entityUnit('part'),
    payload: saleRecordedPayload,
    reversal: 'Never edited: Batalkan penjualan or a return takes it back.',
    apply: saleRecordedApplier,
    rule: saleRecordedRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_SALE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.saleSettled]: {
    schemaVersion: 1,
    // Closes the sale's unit: the sale, each of its pieces sold, its charge and payments between.
    unit: { ...entityUnit('close'), whole: saleSoldWhole },
    payload: saleSettledPayload,
    reversal: 'Not reversible: the sale was paid in full. A return gives money back.',
    apply: saleSettledApplier,
    rule: saleSettledRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_SALE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.saleCancelled]: {
    schemaVersion: 1,
    // Stands only with every piece back in stock and its charge off (core op-units.ts).
    unit: { ...entityUnit('close'), whole: saleCancelWhole },
    payload: saleCancelledPayload,
    reversal: 'Not reversible: the sale was taken back. Selling it again is a new sale.',
    apply: saleCancelledApplier,
    rule: saleCancelledRule,
    // Taking a sale back gives its money back: an owner, or a Manajer within their refund limit.
    permission: MONEY_PERMISSION.refund,
    read: P.read,
    entityType: SALES_SALE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.saleReturned]: {
    schemaVersion: 1,
    // Stands only with its pieces back and its share off the sale (core op-units.ts).
    unit: { key: saleOfReturn, role: 'close', whole: saleReturnWhole },
    payload: saleReturnedPayload,
    reversal: 'Not reversible: the goods came back. Selling them again is a new sale.',
    apply: saleReturnedApplier,
    rule: saleReturnedRule,
    // Goods back means money back: an owner, or a Manajer within their refund limit.
    permission: MONEY_PERMISSION.refund,
    read: P.read,
    entityType: SALES_RETURN_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.saleExchanged]: {
    schemaVersion: 1,
    // One unit with the sale of the goods taken instead: pieces back, their value moved, the new
    // goods sold and paid, or none of it (core op-units.ts).
    unit: { key: newSaleOfExchange, role: 'close', whole: saleExchangeWhole },
    payload: saleExchangedPayload,
    reversal: 'Not reversible: the goods came back. The new sale is cancelled or returned itself.',
    apply: saleReturnedApplier,
    rule: saleExchangedRule,
    // No money goes back, so whoever sells does it.
    permission: P.sell,
    read: P.read,
    entityType: SALES_RETURN_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.serviceTakenBack]: {
    schemaVersion: 1,
    // In its cancel's or return's unit, where a piece back in stock would be (core op-units.ts).
    unit: entityUnit('part'),
    payload: serviceTakenBackPayload,
    reversal: 'Not reversible, as the cancel or return it belongs to.',
    apply: serviceTakenBackApplier,
    rule: serviceTakenBackRule,
    permission: MONEY_PERMISSION.refund,
    read: P.read,
    entityType: SALES_SALE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.warrantySet]: {
    schemaVersion: 1,
    payload: warrantySetPayload,
    scope: 'tenant',
    reversal: 'Reversed by setting the earlier days again, or none.',
    apply: warrantySetApplier,
    rule: warrantySetRule,
    // Warranty terms are part of the business's price list: the main owner's.
    permission: P.setPrices,
    read: P.read,
    entityType: SALES_WARRANTY_ENTITY,
  },
  [SALES_OP.cashRoundingSet]: {
    schemaVersion: 1,
    payload: cashRoundingSetPayload,
    reversal: 'Reversed by setting the earlier step again.',
    apply: cashRoundingSetApplier,
    rule: ownStoreRule,
    // The store's own setting, beside what it charges apart from the list.
    permission: P.setStorePrices,
    read: P.read,
    entityType: SALES_CASH_ROUNDING_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.orderWordLearned]: {
    schemaVersion: 1,
    payload: orderWordLearnedPayload,
    scope: 'tenant',
    reversal: 'Replaced by the next match of the same words.',
    apply: orderWordLearnedApplier,
    rule: orderWordLearnedRule,
    // Whoever sells fills carts from orders; a word only suggests, and the person checks the cart.
    permission: P.sell,
    read: P.read,
    entityType: SALES_ORDER_WORD_ENTITY,
  },
  [SALES_OP.quoteWritten]: {
    schemaVersion: 1,
    payload: quoteWrittenPayload,
    reversal: 'Superseded by the next sales.quote_issued; withdrawn by sales.quote_cancelled.',
    apply: quoteWrittenApplier,
    rule: quoteWrittenRule,
    // Whoever sells quotes the same prices; a discount on it is judged as on a sale.
    permission: P.sell,
    read: P.read,
    entityType: SALES_QUOTE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.quoteCancelled]: {
    schemaVersion: 1,
    payload: quoteCancelledPayload,
    reversal: 'Not reversible: a new quote is written.',
    apply: quoteCancelledApplier,
    rule: quoteCancelledRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_QUOTE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.quoteDownPaid]: {
    schemaVersion: 1,
    payload: quoteDownPaidPayload,
    reversal: 'The payment is cancelled in Kas (money.payment_voided).',
    apply: quoteDownPaidApplier,
    rule: quoteDownPaidRule,
    // Only names the quote: the payments are judged as any Titipan, under the money permissions.
    permission: P.sell,
    read: P.read,
    entityType: SALES_QUOTE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.quoteOrdered]: {
    schemaVersion: 1,
    payload: quoteOrderedPayload,
    reversal: 'Withdrawn by sales.quote_cancelled.',
    apply: quoteOrderedApplier,
    rule: quoteOrderedRule,
    // Written only by the server for the reseller's link; the rule refuses any other author.
    permission: null,
    read: P.read,
    entityType: SALES_QUOTE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.quoteAgreed]: {
    schemaVersion: 1,
    payload: quoteAgreedPayload,
    reversal: 'Not reversible: the store withdraws the quote instead.',
    apply: quoteAgreedApplier,
    rule: quoteAgreedRule,
    // Written only by the server for the buyer's link; the rule refuses any other author.
    permission: null,
    read: P.read,
    entityType: SALES_QUOTE_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.orderLinkSet]: {
    schemaVersion: 1,
    payload: orderLinkSetPayload,
    reversal: 'Superseded by the next sales.order_link_set.',
    apply: orderLinkSetApplier,
    rule: orderLinkSetRule,
    // Who sets a customer's price category decides who may order at it from a link.
    permission: P.setCustomerCategory,
    read: P.read,
    entityType: SALES_ORDER_LINK_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.counterOrderSent]: {
    schemaVersion: 1,
    payload: counterOrderSentPayload,
    reversal: 'Taken off the list by sales.counter_order_closed; sold by sales.sale_recorded.',
    apply: counterOrderSentApplier,
    rule: counterOrderSentRule,
    permission: P.prepare,
    read: P.read,
    entityType: SALES_COUNTER_ORDER_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.counterOrderTaken]: {
    schemaVersion: 1,
    payload: counterOrderTakenPayload,
    reversal: 'Put back by another with `released`; the next to open it replaces whoever had it.',
    apply: counterOrderTakenApplier,
    rule: counterOrderTakenRule,
    permission: P.sell,
    read: P.read,
    entityType: SALES_COUNTER_ORDER_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.counterOrderClosed]: {
    schemaVersion: 1,
    payload: counterOrderClosedPayload,
    reversal: 'Not reversible: the order is sent again, or its goods rung up at the counter.',
    apply: counterOrderClosedApplier,
    rule: counterOrderClosedRule,
    permission: P.prepare,
    read: P.read,
    entityType: SALES_COUNTER_ORDER_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.cartEmptied]: {
    schemaVersion: 1,
    payload: cartEmptiedPayload,
    reversal: 'Not reversible: it records what happened, and nothing was sold.',
    apply: cartEmptiedApplier,
    rule: null,
    permission: P.sell,
    read: P.read,
    entityType: SALES_EMPTIED_CART_ENTITY,
    places: SALE_PLACES,
  },
  [SALES_OP.warrantyClaimed]: {
    schemaVersion: 1,
    // Stands only with its pieces swapped into Rusak (core op-units.ts).
    unit: { ...entityUnit('close'), whole: warrantyClaimWhole },
    payload: warrantyClaimedPayload,
    reversal:
      'Not reversible: the pieces were swapped. A wrong swap is set right with stock moves.',
    apply: warrantyClaimedApplier,
    rule: warrantyClaimedRule,
    // No money moves, and the faulty piece shows in Perlu dicek as Masuk Rusak: the counter swaps.
    permission: P.sell,
    read: P.read,
    entityType: SALES_WARRANTY_CLAIM_ENTITY,
    places: SALE_PLACES,
  },
};
