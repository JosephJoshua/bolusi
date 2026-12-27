// The `sales` commands. Whether each op may be recorded is its rule's (rules.ts).
import { ORDER_NONCE_BYTES, orderCodeFor, orderNonceFrom } from './order-link.js';
import { z } from 'zod';

import {
  DomainError,
  type CommandContext,
  type CommandHandlerResult,
  type OpDraft,
} from '@bolusi/core';
import { zMsEpoch, zUuid, zUuidV7 } from '@bolusi/schemas';

import {
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  RUSAK_CAUSES,
  type RusakCause,
} from '../inventory/constants.js';
import {
  chargeOp,
  exchangeChargeOp,
  paymentOp,
  reduceChargeOp,
  refundOp,
  zPaymentInput,
} from '../money/commands.js';
import { depositDocument, SYSTEM_ACCOUNT } from '../money/constants.js';
import { documentMoneyQuery } from '../money/queries.js';
import { zPhone } from '../repair/phone-input.js';
import { REPAIR_CUSTOMER_ENTITY, REPAIR_OP } from '../repair/constants.js';
import { recordedAs } from '../repair/contact.js';
import { canonicalJson } from '../shared/canonical-json.js';
import {
  DEFAULT_BON_DAYS,
  MAX_DISCOUNT_REASON,
  MAX_DOWN_PAYMENTS,
  MAX_PAYMENTS,
  MAX_SALE_LINE_NAME,
  MAX_SALE_LINES,
  MAX_SALE_QTY,
  SALE_SINK_KIND,
  SALES_DOCUMENT_KIND,
  SALES_SALE_ENTITY,
  SALES_RETURN_ENTITY,
  MAX_PRICE_CATEGORIES,
  SALES_CUSTOMER_ENTITY,
  SALES_CUSTOMER_KTP_ENTITY,
  SALES_OP,
  SALES_PRICE_CATEGORIES_ENTITY,
  MAX_ITEM_CATEGORIES_PER_SAVE,
  MAX_PRICES_PER_SAVE,
  SALES_PRICES_ENTITY,
  SALES_PRICE_RULE_ENTITY,
  SALES_STORE_PRICES_ENTITY,
  SALES_ORDER_WORD_ENTITY,
  SALES_WARRANTY_CLAIM_ENTITY,
  SALES_WARRANTY_ENTITY,
  SALES_CASH_ROUNDING_ENTITY,
  SALES_OPENING_ANSWER_ENTITY,
  WARRANTY_SINK_KIND,
  OPENING_BON_DOCUMENT_KIND,
  SALES_OPENING_BON_ENTITY,
  SALES_QUOTE_ENTITY,
  MAX_QUOTE_NOTE,
  SALES_ORDER_LINK_ENTITY,
  SALES_EMPTIED_CART_ENTITY,
} from './constants.js';
import {
  customerKtpRecordedPayload,
  openingAnsweredPayload,
  openingBonRecordedPayload,
  cartEmptiedPayload,
  openingBonVoidedPayload,
  orderWordLearnedPayload,
  priceRulesSetPayload,
  pricesSetPayload,
  storePricesSetPayload,
  zBonDays,
  zBonLimit,
  zCategoryName,
  zSellPrice,
  warrantySetPayload,
  cashRoundingSetPayload,
  saleRecordedRounding,
  zSaleDiscount,
  quoteCancelledPayload,
  type SaleDiscount,
} from './operations.js';
import { nextQuoteNumberQuery, quoteQuery } from './quotes.js';
import {
  customerTermsQuery,
  saleCheckoutQuery,
  itemPricesQuery,
  nextSaleNumberQuery,
  saleCustomersQuery,
  saleItemsQuery,
  saleQuery,
  cashRoundingQuery,
  paketsQuery,
} from './queries.js';
import { orderWordKey } from './order-words.js';
import {
  linesHoldPakets,
  outsidePakets,
  paketSaving,
  paketsSaving,
  lentByQuote,
  paketApplied,
  withQuoted,
  zCartPakets,
  type Paket,
  type SalePaket,
} from './paket.js';
import { keptPieces, returnAmount, returnSplit, swapSaving, type SwapSaving } from './returns.js';
import { sameAsOpened, type OpenedTerms } from './checkout-opened.js';
import { checkoutCartOf } from './applier.js';
import { saleAllows, saleStage } from './machine.js';

export const setPriceCategoriesInput = z
  .object({
    /** The `savedAt` of the list this edit was made from (`priceCategoriesBasisOf`). */
    basis: z.number().int().nonnegative().nullable(),
    umum: z
      .object({
        name: zCategoryName,
        bonLimit: zBonLimit,
        bonDays: zBonDays.default(DEFAULT_BON_DAYS),
      })
      .strict(),
    others: z
      .array(
        z
          .object({
            /** The category being kept; absent for a new one, whose id is minted here. */
            id: zUuid.optional(),
            name: zCategoryName,
            bonLimit: zBonLimit,
            bonDays: zBonDays.default(DEFAULT_BON_DAYS),
          })
          .strict(),
      )
      .max(MAX_PRICE_CATEGORIES - 1),
  })
  .strict();

/** Save the whole category list. A category left out is archived. */
export function setPriceCategoriesHandler(
  input: z.output<typeof setPriceCategoriesInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ categoryIds: readonly string[] }> {
  const others = input.others.map((category) => ({
    id: category.id ?? ctx.newId(),
    name: category.name,
    bonLimit: category.bonLimit,
    bonDays: category.bonDays,
  }));
  return {
    ops: [
      ctx.op({
        type: SALES_OP.priceCategoriesSet,
        entityType: SALES_PRICE_CATEGORIES_ENTITY,
        entityId: ctx.tenantId,
        payload: { umum: input.umum, others, basis: input.basis },
      }),
    ],
    result: { categoryIds: others.map((category) => category.id) },
  };
}

function requireStore(ctx: CommandContext, field: string): void {
  if (ctx.storeId !== null) return;
  throw new DomainError(
    'VALIDATION_FAILED',
    { field, issue: 'this device has no store' },
    'a store-less device has no customers or store prices',
  );
}

export const setCustomerCategoryInput = z
  .object({ customerId: zUuid, categoryId: zUuid.nullable() })
  .strict();

/** Put a customer in a category, or back at Umum (null). */
export function setCustomerCategoryHandler(
  input: z.output<typeof setCustomerCategoryInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'customerId');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.customerCategorySet,
        entityType: SALES_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: { categoryId: input.categoryId },
      }),
    ],
    result: null,
  };
}

export const setOrderLinkInput = z.object({ customerId: zUuid, on: z.boolean() }).strict();

/**
 * "Link pesanan": a new link for the customer (`on`), whose code replaces any before it, or their
 * link turned off. Returns the new code.
 */
export function setOrderLinkHandler(
  input: z.output<typeof setOrderLinkInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ readonly code: string | null }> {
  requireStore(ctx, 'customerId');
  let link: { nonce: string | null; code: string | null } = { nonce: null, code: null };
  if (input.on) {
    const nonce = orderNonceFrom(ctx.randomBytes(ORDER_NONCE_BYTES));
    const owner = {
      tenantId: ctx.tenantId,
      storeId: ctx.storeId ?? '',
      customerId: input.customerId,
    };
    link = { nonce, code: orderCodeFor(owner, nonce, ctx.sha256) };
  }
  return {
    ops: [
      ctx.op({
        type: SALES_OP.orderLinkSet,
        entityType: SALES_ORDER_LINK_ENTITY,
        entityId: input.customerId,
        payload: link,
      }),
    ],
    result: { code: link.code },
  };
}

export const setCustomerBonLimitInput = z
  .object({ customerId: zUuid, bonLimit: zBonLimit.nullable() })
  .strict();

/** Give a customer their own bon limit, or their category's again (null). */
export function setCustomerBonLimitHandler(
  input: z.output<typeof setCustomerBonLimitInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'customerId');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.customerBonLimitSet,
        entityType: SALES_CUSTOMER_ENTITY,
        entityId: input.customerId,
        payload: { bonLimit: input.bonLimit },
      }),
    ],
    result: null,
  };
}

export const keepCustomerKtpInput = customerKtpRecordedPayload
  .extend({ customerId: zUuid })
  .strict();
export type KeepCustomerKtpInput = z.input<typeof keepCustomerKtpInput>;

/** "Simpan KTP": the KTP for owners, and for the counter only that there is one. */
export function keepCustomerKtpHandler(
  input: z.output<typeof keepCustomerKtpInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'customerId');
  const { customerId, ...ktp } = input;
  return {
    ops: [
      ctx.op({
        type: SALES_OP.customerKtpRecorded,
        entityType: SALES_CUSTOMER_KTP_ENTITY,
        entityId: customerId,
        payload: ktp,
      }),
      ctx.op({
        type: SALES_OP.customerKtpMarked,
        entityType: SALES_CUSTOMER_ENTITY,
        entityId: customerId,
        payload: {},
      }),
    ],
    result: null,
  };
}

/** The money document of a bon from before Bolusi; Kas names it by its kind. */
export function openingBonDocument(bonId: string) {
  return { kind: OPENING_BON_DOCUMENT_KIND, id: bonId, label: 'Bon sebelum Bolusi' } as const;
}

export const recordOpeningBonInput = openingBonRecordedPayload
  .extend({ bonId: zUuidV7.optional() })
  .strict();

/**
 * "Mulai menggunakan Bolusi": what a customer owed on bon before the store started, charged to the
 * opening balance so it is owed in Kas and counts toward their bon limit like any bon.
 */
export function recordOpeningBonHandler(
  input: z.output<typeof recordOpeningBonInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ bonId: string }> {
  requireStore(ctx, 'customerId');
  const bonId = input.bonId ?? ctx.newId();
  return {
    ops: [
      ctx.op({
        type: SALES_OP.openingBonRecorded,
        entityType: SALES_OPENING_BON_ENTITY,
        entityId: bonId,
        payload: {
          customerId: input.customerId,
          amount: input.amount,
          dueOn: input.dueOn,
          note: input.note,
        },
      }),
      chargeOp(ctx, openingBonDocument(bonId), input.amount, SYSTEM_ACCOUNT.openingBalance),
    ],
    result: { bonId },
  };
}

export const answerOpeningInput = openingAnsweredPayload;

/** "Tidak ada": nothing was owed before Bolusi, or that answer taken back. Nothing else changes. */
export function answerOpeningHandler(
  input: z.output<typeof answerOpeningInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'none');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.openingAnswered,
        entityType: SALES_OPENING_ANSWER_ENTITY,
        entityId: ctx.storeId!,
        payload: { none: input.none },
      }),
    ],
    result: null,
  };
}

export const voidOpeningBonInput = openingBonVoidedPayload.extend({ bonId: zUuid }).strict();

/** An owner cancels a bon from before Bolusi entered by mistake, while all of it is still owed. */
export async function voidOpeningBonHandler(
  input: z.output<typeof voidOpeningBonInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  requireStore(ctx, 'bonId');
  const document = openingBonDocument(input.bonId);
  const money = (await ctx.query(documentMoneyQuery, { kind: document.kind, id: document.id }))
    .rows[0];
  const owed = money === undefined ? 0 : money.charged - money.reduced;
  if (owed <= 0) throw invalid('bonId', 'nothing left to cancel');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.openingBonVoided,
        entityType: SALES_OPENING_BON_ENTITY,
        entityId: input.bonId,
        payload: { reason: input.reason },
      }),
      reduceChargeOp(ctx, document, owed, input.reason),
    ],
    result: null,
  };
}

export const setPricesInput = z.object({ itemId: zUuid }).extend(pricesSetPayload.shape).strict();

/** Set one item's prices on the business's list; a null clears that category's. */
export function setPricesHandler(
  input: z.output<typeof setPricesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [
      ctx.op({
        type: SALES_OP.pricesSet,
        entityType: SALES_PRICES_ENTITY,
        entityId: input.itemId,
        payload: { prices: input.prices },
      }),
    ],
    result: null,
  };
}

export const setStorePricesInput = storePricesSetPayload;

/** Set what this store charges apart from the list; a null follows the list again. */
export function setStorePricesHandler(
  input: z.output<typeof setStorePricesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  requireStore(ctx, 'prices');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.storePricesSet,
        entityType: SALES_STORE_PRICES_ENTITY,
        entityId: ctx.storeId!,
        payload: { prices: input.prices },
      }),
    ],
    result: null,
  };
}

/** Items one save of "Ubah harga" carries. */
export const MAX_ITEMS_PRICED = 50;

export const setManyPricesInput = z
  .object({
    prices: z
      .array(z.object({ itemId: zUuid, categoryId: zUuid, price: zSellPrice.nullable() }).strict())
      .min(1)
      .max(MAX_PRICES_PER_SAVE)
      .refine((rows) => new Set(rows.map((row) => row.itemId)).size <= MAX_ITEMS_PRICED, {
        message: 'too many items in one save',
      }),
  })
  .strict();

/**
 * Set the prices of many items on the business's list at once ("Ubah harga"), all or none; a null
 * clears one. This store's own are `setStorePrices`, which takes many already.
 */
export function setManyPricesHandler(
  input: z.output<typeof setManyPricesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return { ops: priceOps(ctx, input.prices, 'list'), result: null };
}

/** The ops that set these prices: one per item on the business's list, one in all for this store's. */
export function priceOps(
  ctx: CommandContext,
  prices: readonly {
    readonly itemId: string;
    readonly categoryId: string;
    readonly price: number | null;
  }[],
  priceList: 'list' | 'store',
): OpDraft[] {
  if (prices.length === 0) return [];
  if (priceList === 'store') {
    requireStore(ctx, 'prices');
    return [
      ctx.op({
        type: SALES_OP.storePricesSet,
        entityType: SALES_STORE_PRICES_ENTITY,
        entityId: ctx.storeId!,
        payload: { prices },
      }),
    ];
  }
  return [...new Set(prices.map((row) => row.itemId))].map((itemId) =>
    ctx.op({
      type: SALES_OP.pricesSet,
      entityType: SALES_PRICES_ENTITY,
      entityId: itemId,
      payload: {
        prices: prices
          .filter((row) => row.itemId === itemId)
          .map(({ categoryId, price }) => ({ categoryId, price })),
      },
    }),
  );
}

export const setPriceRulesInput = z
  .object({
    rules: z
      .array(
        z
          .object({
            /** The item category, or the business's id for items filed under none. */
            itemCategoryId: zUuid,
            rules: priceRulesSetPayload.shape.rules,
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ITEM_CATEGORIES_PER_SAVE),
  })
  .strict();
export type SetPriceRulesInput = z.input<typeof setPriceRulesInput>;

/** Set what price categories pay under Umum, one op for each item category changed. */
export function setPriceRulesHandler(
  input: z.output<typeof setPriceRulesInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: input.rules.map((one) =>
      ctx.op({
        type: SALES_OP.priceRulesSet,
        entityType: SALES_PRICE_RULE_ENTITY,
        entityId: one.itemCategoryId,
        payload: { rules: one.rules },
      }),
    ),
    result: null,
  };
}

// ── a sale ─────────────────────────────────────────────────────────────────────────────────────

const zSaleLines = z
  .array(z.object({ itemId: zUuid, qty: z.number().int().min(1).max(MAX_SALE_QTY) }).strict())
  .min(1)
  .max(MAX_SALE_LINES);

/**
 * The terms a paid cart was opened on ran out (`termsHoldAt`), by the screen's clock: it is priced
 * at the list again. The sale's rule judges it by its own time.
 */
const zLapsed = z.boolean().default(false);

/**
 * The quote a cart names is past its last day, by the screen's clock, or its seller chose the usual
 * prices ("Gunakan harga biasa"): it lends no prices, and is still sold with the cart. The sale's
 * rule judges it by its own time, and takes the list's prices beside the quote's.
 */
const zQuoteLapsed = z.boolean().default(false);

export const recordSaleInput = z
  .object({
    /** The customer; null for an anonymous sale at Umum. */
    customerId: zUuid.nullable(),
    lines: zSaleLines,
    /**
     * The cart opened for a QR payment (`openCheckout`), whose id and number the sale takes; null
     * when nothing was paid by QR.
     */
    checkoutId: zUuid.nullable().default(null),
    /**
     * The cart's own id, minted on the device when a discount was asked for it, which the sale
     * takes; null otherwise. With a QR checkout, the same id.
     */
    saleId: zUuidV7.nullable().default(null),
    /** An amount off the whole sale, and why; null when sold at the list. */
    discount: zSaleDiscount.nullable().default(null),
    /**
     * How the rest is paid: with what the QR already took, exactly its total. None when the QR took
     * more than the total (paid twice).
     */
    payments: z.array(zPaymentInput).max(MAX_PAYMENTS),
    /** Left owing on bon by the named customer; the payments cover the rest. */
    bon: z.number().int().min(0).default(0),
    /**
     * "Pembulatan": what a sale paid all in cash rounds by to the store's step (cash-rounding.ts);
     * the payments cover the rounded total. 0 otherwise.
     */
    rounding: saleRecordedRounding,
    /** The pakets the cart makes up (paket.ts `applyPakets`): their saving comes off the total. */
    pakets: zCartPakets,
    /** "Penawaran": the quote the cart was made from, whose prices it charges while it holds. */
    quoteId: zUuid.nullable().default(null),
    quoteLapsed: zQuoteLapsed,
    lapsed: zLapsed,
  })
  .strict();

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue }, issue);
}

interface PricedSale {
  readonly categoryId: string;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
    readonly unitPrice: number;
  }[];
  /** What it comes to, the pakets' saving and the discount taken off. */
  readonly total: number;
  /** Its Jasa items, which leave no stock. */
  readonly services: ReadonlySet<string>;
  /** The pakets applied, each with what one saved at these prices. */
  readonly pakets: readonly SalePaket[];
  /** The lines without the pieces its pakets hold: those save there, not where swapped goods did. */
  readonly loose: PricedSale['lines'];
  /** "Penawaran": the quote it is sold from; null when none. */
  readonly quoteId: string | null;
}

/** The cart at the customer's category price here, one line per item. */
async function priceSale(
  input: {
    readonly customerId: string | null;
    readonly lines: z.output<typeof zSaleLines>;
    readonly discount: SaleDiscount | null;
    readonly pakets: z.output<typeof zCartPakets>;
    readonly quoteId: string | null;
    readonly quoteLapsed?: boolean;
    /** The sale's id where already known (a QR's checkout, a minted cart). */
    readonly saleId?: string | null;
    readonly checkoutId?: string | null;
    readonly lapsed?: boolean;
  },
  ctx: CommandContext,
): Promise<PricedSale> {
  // One line per item: the same item picked twice is one line of both.
  const qtyOf = new Map<string, number>();
  for (const line of input.lines) qtyOf.set(line.itemId, (qtyOf.get(line.itemId) ?? 0) + line.qty);
  const itemIds = [...qtyOf.keys()];
  const opened =
    input.checkoutId == null
      ? undefined
      : (await ctx.query(saleCheckoutQuery, { checkoutId: input.checkoutId })).rows[0];
  const openedOn = opened !== undefined && sameAsOpened(opened, input) ? opened.terms : null;
  if (openedOn !== null && input.lapsed !== true) {
    return pricedAsOpened(openedOn, input, qtyOf, ctx);
  }

  const categoryId =
    input.customerId === null
      ? ctx.tenantId
      : (await ctx.query(customerTermsQuery, { customerIds: [input.customerId] })).rows[0]!
          .categoryId;
  const prices = new Map(
    (await ctx.query(itemPricesQuery, { itemIds })).rows.map((row) => [
      row.itemId,
      row.prices.find((price) => price.categoryId === categoryId)?.price ?? null,
    ]),
  );
  // A quote's prices stand over the list for its items until its last day, or until it is withdrawn
  // or sold once.
  let quoted: readonly Paket[] = [];
  if (input.quoteId !== null) {
    const quote = (await ctx.query(quoteQuery, { quoteId: input.quoteId, now: 0 })).rows[0];
    if (quote === undefined || quote.customerId !== input.customerId) {
      throw invalid('quoteId', 'not a quote of this customer here');
    }
    const thisSale = input.checkoutId ?? input.saleId ?? null;
    if (
      input.quoteLapsed !== true &&
      quote.cancelledAt === null &&
      (quote.saleId === null || quote.saleId === thisSale)
    ) {
      const lent = lentByQuote(quote, input.lines);
      for (const [itemId, unitPrice] of lent.prices) {
        if (prices.has(itemId)) prices.set(itemId, unitPrice);
      }
      quoted = lent.pakets;
    }
  }
  // An item off the list by now keeps the price a paid cart was opened at, so it can be rung up.
  for (const line of openedOn?.prices ?? []) {
    if (prices.get(line.itemId) == null) prices.set(line.itemId, line.unitPrice);
  }
  const { lines, services } = await pricedLines(qtyOf, prices, ctx);
  const gross = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  const { pakets, loose } = await pricePakets(input.pakets, quoted, lines, ctx);
  const net = gross - paketsSaving(pakets);
  const off = input.discount?.amount ?? 0;
  if (off >= net) throw invalid('discount', 'the discount is the whole sale');
  return {
    categoryId,
    lines,
    total: net - off,
    services,
    pakets,
    loose,
    quoteId: input.quoteId,
  };
}

/** The cart's lines at these prices (by item), and which of them are Jasa. */
async function pricedLines(
  qtyOf: ReadonlyMap<string, number>,
  prices: ReadonlyMap<string, number | null>,
  ctx: CommandContext,
): Promise<Pick<PricedSale, 'lines' | 'services'>> {
  const itemIds = [...qtyOf.keys()];
  const items = (await ctx.query(saleItemsQuery, { itemIds })).rows;
  const names = new Map(items.map((row) => [row.id, row.name]));
  const services = new Set(items.filter((row) => row.service).map((row) => row.id));
  const lines = itemIds.map((itemId) => {
    const name = names.get(itemId);
    const unitPrice = prices.get(itemId) ?? null;
    if (name === undefined) throw invalid('lines', `item ${itemId} not found`);
    if (unitPrice === null) throw invalid('lines', `item ${itemId} has no price`);
    const qty = qtyOf.get(itemId)!;
    if (qty > MAX_SALE_QTY) throw invalid('lines', `at most ${String(MAX_SALE_QTY)} a line`);
    return { itemId, name: name.slice(0, MAX_SALE_LINE_NAME), qty, unitPrice };
  });
  return { lines, services };
}

/** A cart its customer already paid for by QR, on the terms it was opened on. */
async function pricedAsOpened(
  terms: OpenedTerms,
  input: { readonly discount: SaleDiscount | null; readonly quoteId: string | null },
  qtyOf: ReadonlyMap<string, number>,
  ctx: CommandContext,
): Promise<PricedSale> {
  const prices = new Map(terms.prices.map((one) => [one.itemId, one.unitPrice]));
  const { lines, services } = await pricedLines(qtyOf, prices, ctx);
  const total =
    lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0) -
    paketsSaving(terms.pakets) -
    (input.discount?.amount ?? 0);
  const { categoryId, pakets } = terms;
  // Opened past its quote's last day, the terms hold none of its prices, but it is still sold here.
  const quoteId = terms.quoteId ?? input.quoteId;
  // What its pakets held is not kept with it.
  const loose = pakets.length > 0 ? [] : lines;
  return { categoryId, lines, total, services, pakets, loose, quoteId };
}

/** The cart's pakets as its quote holds them, else as the list has them now, at the sale's prices. */
async function pricePakets(
  asked: z.output<typeof zCartPakets>,
  quoted: readonly Paket[],
  lines: PricedSale['lines'],
  ctx: CommandContext,
): Promise<Pick<PricedSale, 'pakets' | 'loose'>> {
  if (asked.length === 0) return { pakets: [], loose: lines };
  const listed: readonly Paket[] = withQuoted(
    (await ctx.query(paketsQuery, { withArchived: false })).rows,
    quoted,
  );
  const priceOf = (itemId: string): number | null =>
    lines.find((line) => line.itemId === itemId)?.unitPrice ?? null;
  const pakets = asked.map((one) => {
    const { paketId, count } = one;
    const paket = paketApplied(listed, one, priceOf);
    if (paket === undefined) throw invalid('pakets', `paket ${paketId} not on the list`);
    const saving = paketSaving(paket, priceOf);
    if (saving === null) throw invalid('pakets', `paket ${paketId} costs more than its items`);
    return { paket, count, saving };
  });
  const held = pakets.map(({ paket, count }) => ({ items: paket.items, count }));
  if (!linesHoldPakets(lines, held)) throw invalid('pakets', 'the cart lacks a paket item');
  return {
    pakets: pakets.map(({ paket, count, saving }) => ({
      paketId: paket.id,
      name: paket.name,
      count,
      saving,
    })),
    loose: outsidePakets(lines, held),
  };
}

/** What a cart opened for a QR payment has been paid so far, as this device's ledger holds it. */
async function paidOnCheckout(ctx: CommandContext, checkoutId: string): Promise<number> {
  return (
    (await ctx.query(documentMoneyQuery, { kind: SALES_DOCUMENT_KIND, id: checkoutId })).rows[0]
      ?.paid ?? 0
  );
}

export const recordEmptiedCartInput = cartEmptiedPayload;

/** Keep on record a cart emptied before it was paid. */
export function recordEmptiedCartHandler(
  input: z.output<typeof recordEmptiedCartInput>,
  ctx: CommandContext,
): CommandHandlerResult<Record<string, never>> {
  requireStore(ctx, 'lines');
  return {
    ops: [
      ctx.op({
        type: SALES_OP.cartEmptied,
        entityType: SALES_EMPTIED_CART_ENTITY,
        entityId: ctx.newId(),
        payload: input,
      }),
    ],
    result: {},
  };
}

export const openCheckoutInput = z
  .object({
    /** The cart's id, minted on the device; the sale takes it when it is rung up. */
    checkoutId: zUuid,
    customerId: zUuid.nullable(),
    lines: zSaleLines,
    discount: zSaleDiscount.nullable().default(null),
    pakets: zCartPakets,
    quoteId: zUuid.nullable().default(null),
    quoteLapsed: zQuoteLapsed,
    lapsed: zLapsed,
  })
  .strict();

/**
 * Open the cart for a QR payment at its total now, so the server takes a QR for it; again, under
 * the same number, when the total changed. Nothing leaves stock and nothing is charged yet.
 */
export async function openCheckoutHandler(
  input: z.output<typeof openCheckoutInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ saleNumber: string; total: number }>> {
  requireStore(ctx, 'lines');
  const { total, quoteId } = await priceSale(input, ctx);
  const opened = (await ctx.query(saleCheckoutQuery, { checkoutId: input.checkoutId })).rows[0];
  const lines = input.lines.map((line) => ({ itemId: line.itemId, qty: line.qty }));
  // Opened again only when what another device would ring up from it changed.
  if (
    opened !== undefined &&
    opened.total === total &&
    opened.customerId === input.customerId &&
    canonicalJson(opened.cart) ===
      canonicalJson(checkoutCartOf({ lines, discount: input.discount, quoteId }))
  ) {
    return { ops: [], result: { saleNumber: opened.saleNumber, total } };
  }
  const saleNumber =
    opened?.saleNumber ??
    (await ctx.query(nextSaleNumberQuery, { deviceId: ctx.deviceId })).rows[0]!.saleNumber;
  return {
    ops: [
      ctx.op({
        type: SALES_OP.checkoutOpened,
        entityType: SALES_SALE_ENTITY,
        entityId: input.checkoutId,
        payload: {
          saleNumber,
          total,
          customerId: input.customerId,
          lines,
          discount: input.discount,
          quoteId,
        },
      }),
    ],
    result: { saleNumber, total },
  };
}

/**
 * Ring up a sale: each item at the customer's category price here, its pieces out of stock, the
 * total charged and paid, then the sale settled. A cart paid by QR first is rung up under its own
 * id and number, its QR payments counted. Every op is judged again by its rule.
 */
export function recordSaleHandler(
  input: z.output<typeof recordSaleInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ saleId: string; saleNumber: string; total: number }>> {
  return ringUp(input, ctx, null);
}

/** Pieces brought back from another sale that pay this one ("Tukar barang"). */
interface ExchangeCredit {
  /** The sale they came from, as money names it. */
  readonly from: { readonly kind: string; readonly id: string; readonly label: string };
  /** What they give back at most; the new sale takes no more than it costs. */
  readonly amount: number;
  readonly saleId: string;
  readonly reason: string;
  /** What the new sale takes off itself so its swapped pieces keep their paket. */
  readonly saving: SwapSaving | null;
}

async function ringUp(
  input: z.output<typeof recordSaleInput>,
  ctx: CommandContext,
  exchange: ExchangeCredit | null,
) {
  requireStore(ctx, 'lines');
  const priced = await priceSale(input, ctx);
  const { categoryId, lines, services, quoteId } = priced;
  const carried = exchange?.saving ?? null;
  const pakets =
    exchange === null || carried === null
      ? priced.pakets
      : [...priced.pakets, { paketId: exchange.from.id, count: 1, ...carried }];
  // Rounding is for a sale paid here and now in cash: never one a QR or bon had a share of.
  if (input.rounding !== 0 && (input.checkoutId !== null || input.bon > 0)) {
    throw invalid('rounding', 'only a sale paid all in cash');
  }
  const total = priced.total - (carried?.saving ?? 0) + input.rounding;
  const checkout =
    input.checkoutId === null
      ? undefined
      : (await ctx.query(saleCheckoutQuery, { checkoutId: input.checkoutId })).rows[0];
  if (input.checkoutId !== null && checkout === undefined) {
    throw invalid('checkoutId', 'not opened');
  }
  if (input.checkoutId !== null && input.saleId !== null && input.checkoutId !== input.saleId) {
    throw invalid('saleId', 'not the checkout');
  }
  const before = checkout === undefined ? 0 : await paidOnCheckout(ctx, checkout.id);
  const given = input.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const swapped = Math.min(exchange?.amount ?? 0, Math.max(0, total - before));
  if (total < 0) throw invalid('pakets', 'save more than the goods cost');
  if (before > total) {
    // A QR paid twice, or prices lower now: the cart as it was opened is rung up, and the extra is
    // given back from Kas.
    if (given > 0) throw invalid('payments', 'already paid in full');
    if (!sameAsOpened(checkout!, input)) throw invalid('lines', `at least ${String(before)}`);
  } else if (before + given + swapped + input.bon !== total) {
    throw invalid('payments', `expected ${String(total - before - swapped - input.bon)}`);
  }
  if (input.bon > 0 && input.customerId === null) throw invalid('bon', 'needs a customer');

  const saleNumber =
    checkout?.saleNumber ??
    (await ctx.query(nextSaleNumberQuery, { deviceId: ctx.deviceId })).rows[0]!.saleNumber;
  const saleId = exchange?.saleId ?? checkout?.id ?? input.saleId ?? ctx.newId();
  const sink = { kind: SALE_SINK_KIND, id: saleId, label: saleNumber };
  const document = { kind: SALES_DOCUMENT_KIND, id: saleId, label: saleNumber };
  const saleOp = (type: string, payload: Record<string, unknown>) =>
    ctx.op({ type, entityType: SALES_SALE_ENTITY, entityId: saleId, payload });
  return {
    ops: [
      saleOp(SALES_OP.saleRecorded, {
        saleNumber,
        customerId: input.customerId,
        categoryId,
        lines,
        discount: input.discount,
        total,
        bon: input.bon,
        rounding: input.rounding,
        pakets,
        quoteId,
      }),
      // Jasa leaves no stock.
      ...lines
        .filter((line) => !services.has(line.itemId))
        .map((line) =>
          ctx.op({
            type: INVENTORY_OP.itemSold,
            entityType: INVENTORY_MOVEMENT_ENTITY,
            entityId: ctx.newId(),
            payload: { itemId: line.itemId, qty: line.qty, sink },
          }),
        ),
      chargeOp(ctx, document, total, SYSTEM_ACCOUNT.salesRevenue),
      ...input.payments.map((payment) =>
        paymentOp(ctx, document, {
          account: payment.account,
          amount: payment.amount,
          reference: payment.reference,
          tendered: payment.tendered,
          ...(payment.depositOf === undefined ? {} : { depositOf: payment.depositOf }),
        }),
      ),
      // The goods brought back pay last, so money back on the new sale is its own cash first.
      ...(exchange === null || swapped === 0
        ? []
        : [
            refundOp(ctx, exchange.from, {
              account: SYSTEM_ACCOUNT.exchangedSale,
              amount: swapped,
              reason: exchange.reason,
              reference: null,
              exchangeTo: saleId,
            }),
            paymentOp(ctx, document, {
              account: SYSTEM_ACCOUNT.exchangedSale,
              amount: swapped,
              reference: null,
              tendered: null,
            }),
          ]),
      saleOp(SALES_OP.saleSettled, {}),
    ],
    result: { saleId, saleNumber, total },
  };
}

export const writeQuoteInput = z
  .object({
    /** The cart's own id, minted on the device: a discount approved for it is the quote's. */
    quoteId: zUuidV7,
    customerId: zUuid,
    lines: zSaleLines,
    discount: zSaleDiscount.nullable().default(null),
    pakets: zCartPakets,
    validUntil: zMsEpoch,
    note: z.string().trim().max(MAX_QUOTE_NOTE).nullable().default(null),
  })
  .strict();

/**
 * "Simpan penawaran": the cart priced for its named customer as a sale would be, kept as a quote
 * under this device's next number, its prices held until `validUntil`.
 */
export async function writeQuoteHandler(
  input: z.output<typeof writeQuoteInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ quoteId: string; quoteNumber: string; total: number }>> {
  requireStore(ctx, 'lines');
  const priced = await priceSale({ ...input, quoteId: null }, ctx);
  const quoteNumber = (await ctx.query(nextQuoteNumberQuery, { deviceId: ctx.deviceId })).rows[0]!
    .quoteNumber;
  return {
    ops: [
      ctx.op({
        type: SALES_OP.quoteWritten,
        entityType: SALES_QUOTE_ENTITY,
        entityId: input.quoteId,
        payload: {
          quoteNumber,
          customerId: input.customerId,
          categoryId: priced.categoryId,
          lines: priced.lines,
          discount: input.discount,
          pakets: priced.pakets,
          total: priced.total,
          validUntil: input.validUntil,
          note: input.note === null || input.note === '' ? null : input.note,
        },
      }),
    ],
    result: { quoteId: input.quoteId, quoteNumber, total: priced.total },
  };
}

export const cancelQuoteInput = z
  .object({ quoteId: zUuid })
  .extend(quoteCancelledPayload.shape)
  .strict();

/** "Batalkan penawaran": the quote withdrawn, with why. */
export function cancelQuoteHandler(
  input: z.output<typeof cancelQuoteInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ quoteId: string }>> {
  return Promise.resolve({
    ops: [
      ctx.op({
        type: SALES_OP.quoteCancelled,
        entityType: SALES_QUOTE_ENTITY,
        entityId: input.quoteId,
        payload: { reason: input.reason },
      }),
    ],
    result: { quoteId: input.quoteId },
  });
}

export const takeQuoteDownPaymentInput = z
  .object({ quoteId: zUuid, payments: z.array(zPaymentInput).min(1).max(MAX_DOWN_PAYMENTS) })
  .strict();
export type TakeQuoteDownPaymentInput = z.input<typeof takeQuoteDownPaymentInput>;

/**
 * "Terima DP" on a quote: the money goes to the buyer's deposit ("Titipan"), marked as left for this
 * quote. The sale made from it is then paid from the deposit; withdrawn, it stays their Titipan.
 */
export async function takeQuoteDownPaymentHandler(
  input: z.output<typeof takeQuoteDownPaymentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ entryIds: string[] }>> {
  requireStore(ctx, 'quoteId');
  const quote = (await ctx.query(quoteQuery, { quoteId: input.quoteId, now: 0 })).rows[0];
  if (quote === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: SALES_QUOTE_ENTITY,
      entityId: input.quoteId,
    });
  }
  const document = depositDocument(quote.customerId);
  const payments = input.payments.map((payment) => paymentOp(ctx, document, payment));
  const entryIds = payments.map((op) => op.entityId);
  return {
    ops: [
      ...payments,
      ctx.op({
        type: SALES_OP.quoteDownPaid,
        entityType: SALES_QUOTE_ENTITY,
        entityId: input.quoteId,
        payload: { entryIds },
      }),
    ],
    result: { entryIds },
  };
}

export const addSaleCustomerInput = z
  .object({ name: z.string().trim().min(1).max(200), phone: zPhone.default(null) })
  .strict();

/**
 * A new customer added at the till, into the list Servisan shares. The same name and number
 * already here is that customer again, never a second one.
 */
export async function addSaleCustomerHandler(
  input: z.output<typeof addSaleCustomerInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ customerId: string }>> {
  requireStore(ctx, 'name');
  if (input.phone !== null) {
    const found = (await ctx.query(saleCustomersQuery, { text: input.phone, limit: 20 })).rows.find(
      (row) => recordedAs(row, input),
    );
    if (found !== undefined) return { ops: [], result: { customerId: found.id } };
  }
  const customerId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: REPAIR_OP.customerRegistered,
        entityType: REPAIR_CUSTOMER_ENTITY,
        entityId: customerId,
        payload: { name: input.name, phone: input.phone },
      }),
    ],
    result: { customerId },
  };
}

export const cancelSaleInput = z
  .object({
    saleId: zUuid,
    reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON),
  })
  .strict();

/**
 * "Batalkan penjualan": the whole sale taken back. Its pieces return to stock and its charge comes
 * off, so whatever was paid waits in Kas as money to give back (cash from the drawer, the rest by
 * transfer). The rules judge when (before the drawer's Tutup kas) and who (a refund within limit).
 */
export async function cancelSaleHandler(
  input: z.output<typeof cancelSaleInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ saleId: string }>> {
  requireStore(ctx, 'saleId');
  const sale = (await ctx.query(saleQuery, { saleId: input.saleId })).rows[0];
  if (sale === undefined) throw invalid('saleId', 'not found');
  if (
    !saleAllows(saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }), 'cancel')
  )
    throw invalid('saleId', 'not a standing sale');
  // Everything already came back by returns: nothing is left to cancel.
  if (sale.lines.every((line) => line.returned >= line.qty)) {
    throw invalid('saleId', 'all returned');
  }
  const sink = { kind: SALE_SINK_KIND, id: sale.id, label: sale.saleNumber };
  const document = { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber };
  return {
    ops: [
      ctx.op({
        type: SALES_OP.saleCancelled,
        entityType: SALES_SALE_ENTITY,
        entityId: sale.id,
        payload: { reason: input.reason },
      }),
      // Between the cancel and its pieces, so the cancel's unit finds the charge off.
      ...(sale.left > 0
        ? [reduceChargeOp(ctx, document, sale.left, input.reason, { goodsBack: true })]
        : []),
      // What its returns already brought back stays back; the rest comes now.
      ...sale.lines
        .filter((line) => line.qty > line.returned)
        .map((line) => takeBackOp(ctx, sink, { ...line, qty: line.qty - line.returned })),
    ],
    result: { saleId: sale.id },
  };
}

/**
 * One line of a sale taken back by its cancel or return: a piece back to stock (or Rusak), or a Jasa
 * line, which brings nothing back.
 */
function takeBackOp(
  ctx: CommandContext,
  sink: { readonly kind: typeof SALE_SINK_KIND; readonly id: string; readonly label: string },
  line: {
    readonly itemId: string;
    readonly qty: number;
    readonly service: boolean;
    readonly damaged?: boolean;
    /** Why damaged pieces broke; stock asks it of every piece that lands in Rusak. */
    readonly cause?: RusakCause | null;
  },
) {
  return line.service
    ? ctx.op({
        type: SALES_OP.serviceTakenBack,
        entityType: SALES_SALE_ENTITY,
        entityId: sink.id,
        payload: { itemId: line.itemId, qty: line.qty },
      })
    : ctx.op({
        type: INVENTORY_OP.itemSaleReversed,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: ctx.newId(),
        payload: {
          itemId: line.itemId,
          qty: line.qty,
          sink,
          ...(line.damaged === true
            ? { damaged: true, ...(line.cause == null ? {} : { cause: line.cause }) }
            : {}),
        },
      });
}

export const returnSaleInput = z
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
            /** Why damaged pieces broke; asked with `damaged`, left out otherwise. */
            cause: z.enum(RUSAK_CAUSES).nullable().default(null),
          })
          .strict()
          .refine((line) => !line.damaged || line.cause !== null, {
            message: 'damaged pieces say why they broke',
            path: ['cause'],
          }),
      )
      .min(1)
      .max(MAX_SALE_LINES),
  })
  .strict();

/** The pieces a return or an exchange brings back, checked against the sale, and their worth. */
async function piecesBack(
  input: z.output<typeof returnSaleInput>,
  ctx: CommandContext,
  /** The goods taken instead of them ("Tukar barang"). */
  taken: PricedSale['lines'] = [],
) {
  requireStore(ctx, 'saleId');
  const sale = (await ctx.query(saleQuery, { saleId: input.saleId })).rows[0];
  if (sale === undefined) throw invalid('saleId', 'not found');
  if (
    !saleAllows(saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }), 'return')
  )
    throw invalid('saleId', 'not a standing sale');
  const before = new Map(sale.lines.map((line) => [line.itemId, line.returned]));
  for (const line of input.lines) {
    const sold = sale.lines.find((one) => one.itemId === line.itemId);
    if (sold === undefined || line.qty > sold.qty - sold.returned) {
      throw invalid('lines', 'more than is left to return');
    }
  }
  const { step } = (await ctx.query(cashRoundingQuery, {})).rows[0]!;
  const products =
    taken.length === 0
      ? []
      : (await ctx.query(itemPricesQuery, { itemIds: taken.map((line) => line.itemId) })).rows;
  const productOf = new Map([...sale.lines, ...products].map((one) => [one.itemId, one.productId]));
  const kept = keptPieces(
    sale,
    before,
    input.lines,
    taken,
    (itemId) => productOf.get(itemId) ?? null,
  );
  const amount = returnAmount(sale, before, input.lines, step, sale.returnedAmount, kept);
  return {
    sale,
    amount,
    kept,
    saving: swapSaving(sale, before, input.lines, sale.returnedAmount, kept),
    services: new Set(sale.lines.filter((line) => line.service).map((line) => line.itemId)),
    sink: { kind: SALE_SINK_KIND, id: sale.id, label: sale.saleNumber } as const,
    document: { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber },
  };
}

/**
 * "Retur barang": some of a sale's pieces brought back. Each goes back to stock, or to Rusak when
 * damaged, and its share of the sale comes off, so what was paid for it waits in Kas to be given
 * back (or lowers what is still owed on bon). The rules judge when (the return days, or an owner)
 * and who (a refund within limit).
 */
export async function returnSaleHandler(
  input: z.output<typeof returnSaleInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ returnId: string; amount: number }>> {
  const { sale, amount, services, sink, document } = await piecesBack(input, ctx);
  const returnId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: SALES_OP.saleReturned,
        entityType: SALES_RETURN_ENTITY,
        entityId: returnId,
        payload: {
          saleId: sale.id,
          reason: input.reason,
          // The cause is stock's to keep, on the piece's move into Rusak.
          lines: input.lines.map(({ itemId, qty, damaged }) => ({ itemId, qty, damaged })),
          amount,
        },
      }),
      // Between the return and its pieces, so the return's unit finds its share off.
      ...(amount > 0
        ? [reduceChargeOp(ctx, document, amount, input.reason, { goodsBack: true })]
        : []),
      ...input.lines.map((line) =>
        takeBackOp(ctx, sink, { ...line, service: services.has(line.itemId) }),
      ),
    ],
    result: { returnId, amount },
  };
}

export const exchangeSaleInput = z
  .object({
    /** The pieces brought back, from which sale and why. */
    back: returnSaleInput,
    /** The goods taken instead, with the payments for what they cost beyond the pieces' worth. */
    sale: recordSaleInput,
  })
  .strict();
export type ExchangeSaleInput = z.input<typeof exchangeSaleInput>;

/**
 * "Tukar barang": pieces brought back and other goods sold for them, in one step that stands or
 * falls whole. The pieces' worth lowers what is still owed on bon for them first; what was paid of
 * it pays the new sale. Goods worth less leave the rest on the sale the pieces came from, for whoever may refund.
 */
export async function exchangeSaleHandler(
  input: z.output<typeof exchangeSaleInput>,
  ctx: CommandContext,
): Promise<
  CommandHandlerResult<{ saleId: string; saleNumber: string; total: number; left: number }>
> {
  const priced = await priceSale(input.sale, ctx);
  const {
    sale: from,
    amount,
    kept,
    saving,
    services,
    sink,
    document,
  } = await piecesBack(input.back, ctx, priced.loose);
  if (input.back.lines.some((line) => services.has(line.itemId))) {
    throw invalid('lines', 'a service cannot be handed back');
  }
  const { reason } = input.back;
  const saleId = input.sale.checkoutId ?? input.sale.saleId ?? ctx.newId();
  const money = (await ctx.query(documentMoneyQuery, { kind: SALES_DOCUMENT_KIND, id: from.id }))
    .rows[0]!;
  const { refunds } = returnSplit(amount, Math.max(0, money.balance));
  const sold = await ringUp(input.sale, ctx, {
    from: document,
    amount: refunds,
    saleId,
    reason,
    saving,
  });
  return {
    ops: [
      ctx.op({
        type: SALES_OP.saleExchanged,
        entityType: SALES_RETURN_ENTITY,
        entityId: ctx.newId(),
        payload: {
          saleId: from.id,
          reason,
          lines: input.back.lines.map(({ itemId, qty, damaged }) => ({ itemId, qty, damaged })),
          amount,
          exchangeTo: saleId,
          ...(kept.length > 0 ? { kept } : {}),
          ...(saving === null ? {} : { saving }),
        },
      }),
      ...(amount > 0 ? [exchangeChargeOp(ctx, document, amount, reason, saleId)] : []),
      ...input.back.lines.map((line) =>
        ctx.op({
          type: INVENTORY_OP.itemExchanged,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: ctx.newId(),
          payload: {
            itemId: line.itemId,
            qty: line.qty,
            sink,
            exchangeTo: saleId,
            ...(line.damaged ? { damaged: true, cause: line.cause } : {}),
          },
        }),
      ),
      ...sold.ops,
    ],
    result: { ...sold.result, left: Math.max(0, refunds - sold.result.total) },
  };
}

export const setWarrantiesInput = z
  .object({
    warranties: z
      .array(z.object({ categoryId: zUuid, days: warrantySetPayload.shape.days }).strict())
      .min(1)
      .max(MAX_ITEM_CATEGORIES_PER_SAVE),
  })
  .strict();

/** "Garansi": the categories whose days changed, one op each. */
export function setWarrantiesHandler(
  input: z.output<typeof setWarrantiesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  return Promise.resolve({
    ops: input.warranties.map((one) =>
      ctx.op({
        type: SALES_OP.warrantySet,
        entityType: SALES_WARRANTY_ENTITY,
        entityId: one.categoryId,
        payload: { days: one.days },
      }),
    ),
    result: null,
  });
}

export const setCashRoundingInput = z.object({ step: cashRoundingSetPayload.shape.step }).strict();

/** "Pembulatan tunai": this store's step from now on. */
export function setCashRoundingHandler(
  input: z.output<typeof setCashRoundingInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  requireStore(ctx, 'step');
  return Promise.resolve({
    ops: [
      ctx.op({
        type: SALES_OP.cashRoundingSet,
        entityType: SALES_CASH_ROUNDING_ENTITY,
        entityId: ctx.storeId!,
        payload: { step: input.step },
      }),
    ],
    result: null,
  });
}

export const claimWarrantyInput = z
  .object({
    saleId: zUuid,
    itemId: zUuid,
    qty: z.number().int().min(1).max(MAX_SALE_QTY),
    reason: z.string().trim().min(1).max(MAX_DISCOUNT_REASON),
    /** Why the faulty pieces broke: they land in Rusak, where stock asks it. */
    cause: z.enum(RUSAK_CAUSES),
  })
  .strict();

/**
 * "Klaim garansi": faulty pieces of a sale swapped for the same item. The new pieces leave stock and
 * the faulty ones go to Rusak, one move filed under the claim; no money moves. The rules judge the
 * warranty days and how many pieces the customer still holds.
 */
export async function claimWarrantyHandler(
  input: z.output<typeof claimWarrantyInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ claimId: string }>> {
  requireStore(ctx, 'saleId');
  const sale = (await ctx.query(saleQuery, { saleId: input.saleId })).rows[0];
  if (sale === undefined) throw invalid('saleId', 'not found');
  const line = sale.lines.find((one) => one.itemId === input.itemId);
  if (line?.service === true) throw invalid('itemId', 'Jasa has no warranty swap');
  if (line === undefined || input.qty > line.qty - line.returned) {
    throw invalid('qty', 'more than the customer holds');
  }
  const claimId = ctx.newId();
  const sink = { kind: WARRANTY_SINK_KIND, id: claimId, label: sale.saleNumber };
  return {
    ops: [
      ctx.op({
        type: SALES_OP.warrantyClaimed,
        entityType: SALES_WARRANTY_CLAIM_ENTITY,
        entityId: claimId,
        payload: {
          saleId: input.saleId,
          itemId: input.itemId,
          qty: input.qty,
          reason: input.reason,
        },
      }),
      ctx.op({
        type: INVENTORY_OP.itemWarrantySwapped,
        entityType: INVENTORY_MOVEMENT_ENTITY,
        entityId: ctx.newId(),
        payload: { itemId: input.itemId, qty: input.qty, sink, cause: input.cause },
      }),
    ],
    result: { claimId },
  };
}

export const learnOrderWordsInput = z
  .object({
    customerId: zUuid.nullable(),
    lines: z
      .array(orderWordLearnedPayload.pick({ said: true, itemId: true }))
      .min(1)
      .max(MAX_SALE_LINES),
  })
  .strict();

/**
 * "Isi dari pesan": the buyer's words that a person matched to an item by hand, kept so the same
 * words find that item next time. Words written twice in one order are learned once.
 */
export function learnOrderWordsHandler(
  input: z.output<typeof learnOrderWordsInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  const seen = new Set<string>();
  const lines = input.lines.filter((line) => {
    const key = `${orderWordKey(line.said)}\u0000${line.itemId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return Promise.resolve({
    ops: lines.map((line) =>
      ctx.op({
        type: SALES_OP.orderWordLearned,
        entityType: SALES_ORDER_WORD_ENTITY,
        entityId: ctx.newId(),
        payload: { customerId: input.customerId, said: line.said, itemId: line.itemId },
      }),
    ),
    result: null,
  });
}
