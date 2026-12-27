// The `sales` rules, run on the device before saving and on the server before accepting a push
// (product-scope.md, "POS: selling goods").
//
// - The category list is the business's, saved whole: names are distinct, and a category is listed
//   once. Umum always leads it.
// - A customer's category and bon limit are set only for a customer of this store.
// - Reseller, Grosir and any bon need the customer's phone number, so the store can reach whoever
//   buys cheaper or owes it money.
// - Only a category still on the list can be given; Umum is given as null.
// - Sell prices are set for items on the business's list, and only for categories on the
//   category list (Umum by the business's id). A store's own prices are only its own.
// - A sale is rung up at its customer's category (Umum when anonymous), each item at exactly that
//   category's price here: prices are never typed. A sale made offline before a price or the
//   customer's category changed still stands, judged as it was when it was made. Its number is the
//   device's own, used once. It is settled only once charged its total and paid in full.
// - Stock leaves for a sale only as the sale lists it, by whoever sold it.
// - A cart paid by QR is opened first, under the sale number it will carry: the QR takes no more
//   than its total, no goods come off it below what was paid, and the sale rung up for it keeps
//   that number. Once a payment its provider confirmed came in, it is rung up on the terms it was
//   opened on: a price, a paket, the customer's category or a quote's last day may have changed
//   since. Paid in part, only to the end of the next store day; then it is at the list again. A QR
//   paid twice, or prices lower by then, leave more paid than the cart: the extra is money to give
//   back. How much may stay on bon is always judged as it is now.
// - A discount takes an amount off the whole sale, with a reason. It is the seller's within their
//   price drop limit, else an approved request for that sale ("Minta persetujuan").
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';
import { defineRefusals, knownFrom, normalizeText, type OpRule } from '@bolusi/core';

import {
  quoteStatus,
  quoteStepRefusal,
  saleStage,
  saleStepRefusal,
  type QuoteStatus,
  type SaleStep,
} from './machine.js';
import { INVENTORY_OP } from '../inventory/constants.js';
import type { StockSourceTarget } from '../inventory/stock-source.js';
import { DEPOSIT_DOCUMENT_KIND, MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import {
  documentBalance,
  documentTotal,
  exchangeEntries,
  isDrawerAccount,
  takenOffDocument,
} from '../money/rules.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { salesMoneyDocument, swapsOf } from './money-document.js';
import type { MoneyDatabase } from '../money/schema.js';
import { approvedPermitInputs } from '../approvals/permits.js';
import { otherSalesOfQuote } from './quote-sold-twice.js';
import { requireDeviceNumber, requireNumberUnused } from '../shared/device-number.js';
import { customerPhone } from '../shared/same-customer.js';
import {
  SALE_NUMBER_PREFIX,
  SALES_APPROVAL_KIND,
  SALES_DOCUMENT_KIND,
  RETURN_DAYS,
  SALES_OP,
  SALES_PERMISSION,
  SALES_RETURN_ENTITY,
  SALES_SALE_ENTITY,
  SALES_WARRANTY_CLAIM_ENTITY,
  SALES_OPENING_BON_ENTITY,
  OPENING_BON_DOCUMENT_KIND,
  QUOTE_NUMBER_PREFIX,
  MAX_QUOTE_DAYS,
  DAY_MS,
  SALES_QUOTE_ENTITY,
} from './constants.js';
import { takenOffList } from '../inventory/rules.js';
import { serviceItemIds } from '../inventory/service-items.js';
import { customersSharingPhone } from './deposit-document.js';
import { returnAmount, sameProduct, swapSaving, withinReturnDays, zSwapSaving } from './returns.js';
import { returnDaysFrom, saleStandings, stillBilled } from './sale-ledger.js';
import { pricesSince, sellPrice } from './pricing.js';
import {
  openedTerms,
  quoteTerms,
  sameAsOpened,
  termsHeld,
  termsHoldAt,
  type OpenedCart,
} from './checkout-opened.js';

import type {
  CheckoutOpenedPayload,
  PriceCategoriesSetPayload,
  PricesSetPayload,
  PriceRulesSetPayload,
  SaleRecordedPayload,
  SaleExchangedPayload,
  SaleReturnedPayload,
  StorePricesSetPayload,
  WarrantyClaimedPayload,
  OrderWordLearnedPayload,
  OpeningBonRecordedPayload,
  QuoteWrittenPayload,
  QuoteOrderedPayload,
  QuoteDownPaidPayload,
  OrderLinkSetPayload,
  CustomerKtpRecordedPayload,
} from './operations.js';
import { orderCodeFor } from './order-link.js';
import type { SalesDatabase } from './schema.js';
import { categoriesSince, customerBonLimit, termRecords } from './bon-limit.js';
import { isNik } from './ktp.js';
import { warrantyDaysAt } from './warranty-days.js';
import { cashRoundingSince, roundingAllowed } from './cash-rounding.js';
import {
  linesHoldPakets,
  outsidePakets,
  paketItemsProblem,
  paketSaving,
  paketVersionsSince,
  paketsSaving,
  lentByQuote,
  salePaketsWithItems,
  type Paket,
  type PaketSetPayload,
  type SalePaket,
} from './paket.js';

type Rule = OpRule<SalesDatabase>;
type Db = Parameters<Rule>[1]['db'];

/** Every reason a sales change is refused, each with copy at `sales.refusal.<reason>`. */
export const SALES_REFUSALS = defineRefusals('sales', [
  'otherBusiness',
  'sameName',
  'listedTwice',
  'customerNotFound',
  'categoryNotFound',
  'needsPhone',
  'itemNotFound',
  'otherStore',
  'saleRecordedTwice',
  'saleNumberNotThisDevice',
  'saleNumberUsed',
  'wrongCategory',
  'itemArchived',
  'noPrice',
  'wrongPrice',
  'wrongTotal',
  'wrongRounding',
  'wrongPaket',
  'saleNotFound',
  'alreadySettled',
  'notCharged',
  'notPaid',
  'notOnSale',
  'notSold',
  'belowPaid',
  'discountOverLimit',
  'bonNeedsCustomer',
  'bonOverLimit',
  'notSettled',
  'alreadyCancelled',
  'drawerClosed',
  'cancelOverLimit',
  'notCancelled',
  'returnRecordedTwice',
  'notReturnable',
  'pastReturnDays',
  'wrongReturnAmount',
  'returnOverLimit',
  'itemCategoryNotFound',
  'claimRecordedTwice',
  'notClaimable',
  'noWarranty',
  'pastWarranty',
  'notThisClaim',
  'notTakenBack',
  'notSold',
  'staleCategories',
  'openingBonTwice',
  'openingBonNotFound',
  'openingBonPaid',
  'quoteWrittenTwice',
  'quoteNumberNotThisDevice',
  'quoteNumberUsed',
  'quoteNotFound',
  'quoteCancelled',
  'wrongValidUntil',
  'onlyByServer',
  'orderLinkOff',
  'wrongLinkCode',
  'quoteNotAgreeable',
  'quoteClosed',
  'downPaymentNotTheirs',
  'wrongNik',
  'ktpNotKept',
] as const);
const { refuse } = SALES_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

export const priceCategoriesSetRule: Rule = async (op, { db }) => {
  if (op.entityId !== op.tenantId) {
    throw refuse('otherBusiness', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this business' },
    });
  }
  // A v1 list (before `basis`) is no longer accepted from a push (minPushVersion 2).
  const { umum, others, basis } = payloadOf<
    Omit<PriceCategoriesSetPayload, 'basis'> & Partial<Pick<PriceCategoriesSetPayload, 'basis'>>
  >(op);
  checkCategoryList(op.tenantId, umum, others);
  if (basis !== undefined && basis !== (await priceCategoriesBasis(db, op.tenantId))) {
    throw staleCategories();
  }
};

/** The list was saved again since the one this save was made from was read. */
export const staleCategories = () =>
  refuse('staleCategories', {
    code: 'INVALID_TRANSITION',
    details: { field: 'basis', issue: 'the list was saved again since this one was read' },
  });

/** Each category is on the list once, under a name of its own; Umum carries the business's id. */
export function checkCategoryList(
  tenantId: string,
  umum: { readonly name: string },
  others: readonly { readonly id?: string | undefined; readonly name: string }[],
): void {
  const ids = others.flatMap((category) => category.id ?? []);
  if (new Set(ids).size !== ids.length || ids.includes(tenantId)) {
    throw refuse('listedTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'others', issue: 'a category is listed twice' },
    });
  }
  const names = [umum, ...others].map((category) => normalizeText(category.name));
  if (new Set(names).size !== names.length) {
    throw refuse('sameName', {
      code: 'VALIDATION_FAILED',
      details: { field: 'others', issue: 'two categories share a name' },
    });
  }
}

/** When the category list was last saved (Umum's row, listed in every save); null if never. */
export async function priceCategoriesBasis(db: Db, tenantId: string): Promise<number | null> {
  const umum = await db
    .selectFrom('salesPriceCategories')
    .select('updatedAt')
    .where('id', '=', tenantId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  return umum === undefined ? null : Number(umum.updatedAt);
}

interface StoreCustomer {
  readonly id: string;
}

async function requireCustomer(
  db: Db,
  op: SignedOperation,
  customerId: string = op.entityId,
): Promise<StoreCustomer> {
  const customer = await db
    .selectFrom('repairCustomers')
    .select('id')
    .where('id', '=', customerId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (customer !== undefined) return customer;
  throw refuse('customerNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { field: 'entityId', issue: 'not a customer of this store' },
  });
}

/** The store can call them, on the number of any record of theirs. */
async function requirePhone(
  db: Db,
  op: SignedOperation,
  customer: StoreCustomer,
  field: string,
): Promise<void> {
  if ((await customerPhone(db, op.storeId ?? '', customer.id)) !== null) return;
  throw refuse('needsPhone', {
    code: 'VALIDATION_FAILED',
    details: { field, issue: 'the customer has no phone number' },
  });
}

export const customerCategorySetRule: Rule = async (op, { db }) => {
  const customer = await requireCustomer(db, op);
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  if (categoryId === null) return;
  const category = await db
    .selectFrom('salesPriceCategories')
    .select('id')
    .where('id', '=', categoryId)
    .where('tenantId', '=', op.tenantId)
    .where('archived', '=', 0)
    .executeTakeFirst();
  // Umum is given as null, never by its id.
  if (category === undefined || categoryId === op.tenantId) {
    throw refuse('categoryNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'categoryId', issue: 'not on the category list' },
    });
  }
  await requirePhone(db, op, customer, 'categoryId');
};

export const customerBonLimitSetRule: Rule = async (op, { db }) => {
  const customer = await requireCustomer(db, op);
  const { bonLimit } = payloadOf<{ bonLimit: number | null }>(op);
  if (bonLimit !== null && bonLimit > 0) await requirePhone(db, op, customer, 'bonLimit');
};

/** A KTP is kept for a customer of this store, with a number a KTP can carry. */
export const customerKtpRecordedRule: Rule = async (op, { db }) => {
  await requireCustomer(db, op);
  if (!isNik(payloadOf<CustomerKtpRecordedPayload>(op).nik)) {
    throw refuse('wrongNik', {
      code: 'VALIDATION_FAILED',
      details: { field: 'nik', issue: 'not a NIK' },
    });
  }
};

/**
 * "KTP tersimpan" stands only on a KTP the same person kept, so the counter is not told of one that
 * is not there. A store device does not keep KTPs, so it leaves this to the server.
 */
export const customerKtpMarkedRule: Rule = async (op, { db, readHere }) => {
  await requireCustomer(db, op);
  if (readHere?.(SALES_PERMISSION.readKtp) === false) return;
  const kept = await db
    .selectFrom('salesCustomerKtps')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('customerId', '=', op.entityId)
    .where('recordedBy', '=', op.userId)
    .where('recordedAt', '<=', op.timestamp)
    .limit(1)
    .executeTakeFirst();
  if (kept === undefined) throw refuse('ktpNotKept');
};

/**
 * A bon from before Bolusi: once per customer while it stands, so an import run twice adds nothing,
 * even on two devices that each saved the customer (one number is one customer), and only for a
 * customer the store can reach, as any bon.
 */
export const openingBonRecordedRule: Rule = async (op, { db }) => {
  const { customerId } = payloadOf<OpeningBonRecordedPayload>(op);
  const customer = await requireCustomer(db, op, customerId);
  await requirePhone(db, op, customer, 'customerId');
  const same = await customersSharingPhone(db as unknown as Kysely<never>, {
    tenantId: op.tenantId,
    storeId: op.storeId ?? '',
    customerId,
  });
  const standing = await db
    .selectFrom('salesOpeningBons')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where((eb) =>
      eb.or([
        eb('id', '=', op.entityId),
        eb.and([
          eb('storeId', '=', op.storeId ?? ''),
          eb('customerId', 'in', same.length === 0 ? [customerId] : same),
          eb('voidedAt', 'is', null),
        ]),
      ]),
    )
    .executeTakeFirst();
  if (standing !== undefined) {
    throw refuse('openingBonTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'customerId', issue: 'already has a bon from before Bolusi' },
    });
  }
};

/**
 * Cancelled only while all of it is still owed: once the customer paid some, the money stands, and a
 * wrong amount is set right with a payment or a price drop like any bon.
 */
export const openingBonVoidedRule: Rule = async (op, { db }) => {
  const bon = await db
    .selectFrom('salesOpeningBons')
    .select(['amount', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (bon === undefined || bon.voidedAt !== null) {
    throw refuse('openingBonNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: SALES_OPENING_BON_ENTITY, entityId: op.entityId },
    });
  }
  const money = db as unknown as Parameters<typeof documentBalance>[0];
  const document = { kind: OPENING_BON_DOCUMENT_KIND, id: op.entityId };
  const owed = await documentBalance(money, op.storeId ?? '', document);
  if (owed !== Number(bon.amount)) {
    throw refuse('openingBonPaid', {
      details: { entityType: SALES_OPENING_BON_ENTITY, entityId: op.entityId },
    });
  }
};

interface PriceRow {
  readonly categoryId: string;
  readonly price: number | null;
}

/**
 * Every category priced is on the list; Umum is the business's id and always is. Clearing a price
 * only needs the category to have existed, so a price left on one taken off the list can go.
 */
async function requireCategories(
  db: Db,
  op: SignedOperation,
  rows: readonly PriceRow[],
): Promise<void> {
  const ids = (setting: boolean): string[] => [
    ...new Set(
      rows
        .filter((row) => (row.price !== null) === setting)
        .map((row) => row.categoryId)
        .filter((id) => id !== op.tenantId),
    ),
  ];
  for (const setting of [true, false]) {
    const asked = ids(setting);
    if (asked.length === 0) continue;
    let query = db
      .selectFrom('salesPriceCategories')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('id', 'in', asked);
    if (setting) query = query.where('archived', '=', 0);
    if ((await query.execute()).length === asked.length) continue;
    throw refuse('categoryNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'prices', issue: 'a category is not on the list' },
    });
  }
}

/**
 * Every item priced is on the business's list and still sold. Clearing a price only needs the item
 * to exist, so an item taken off the list can lose its prices.
 */
async function requireItems(
  db: Db,
  op: SignedOperation,
  rows: readonly { readonly itemId: string; readonly price: number | null }[],
): Promise<void> {
  for (const setting of [true, false]) {
    const asked = [
      ...new Set(rows.filter((row) => (row.price !== null) === setting).map((row) => row.itemId)),
    ];
    if (asked.length === 0) continue;
    // A price belongs to an item, or to a product whose options share it (an option may override).
    let query = db
      .selectFrom('inventoryItems')
      .select(['id', 'productId'])
      .where('tenantId', '=', op.tenantId)
      .where((eb) => eb.or([eb('id', 'in', asked), eb('productId', 'in', asked)]));
    if (setting) query = query.where('archived', '=', 0);
    const found = new Set<string>();
    for (const row of await query.execute()) {
      found.add(row.id);
      if (row.productId !== null) found.add(row.productId);
    }
    if (asked.every((id) => found.has(id))) continue;
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { field: 'prices', issue: 'an item is not on the list' },
    });
  }
}

export const pricesSetRule: Rule = async (op, { db }) => {
  const { prices } = payloadOf<PricesSetPayload>(op);
  await requireItems(
    db,
    op,
    prices.map((row) => ({ itemId: op.entityId, price: row.price })),
  );
  await requireCategories(db, op, prices);
};

export const storePricesSetRule: Rule = async (op, { db }) => {
  if (op.entityId !== op.storeId) {
    throw refuse('otherStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this store' },
    });
  }
  const { prices } = payloadOf<StorePricesSetPayload>(op);
  await requireItems(db, op, prices);
  await requireCategories(db, op, prices);
};

/** A rule is on an item category of this business (or its goods in none), for a category under Umum. */
export const priceRulesSetRule: Rule = async (op, { db }) => {
  if (op.entityId !== op.tenantId) await requireItemCategory(db, op);
  const { rules } = payloadOf<PriceRulesSetPayload>(op);
  // Umum is what the others are taken off.
  if (rules.some((rule) => rule.categoryId === op.tenantId)) {
    throw refuse('categoryNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'rules', issue: 'Umum has no rule' },
    });
  }
  await requireCategories(
    db,
    op,
    rules.map((rule) => ({ categoryId: rule.categoryId, price: rule.percent })),
  );
};

/** "Pembulatan tunai" is each store's own: set at that store. */
export const ownStoreRule: Rule = (op) => {
  if (op.entityId !== op.storeId) {
    throw refuse('otherStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this store' },
    });
  }
  return Promise.resolve();
};

// ── sales ──────────────────────────────────────────────────────────────────────────────────────

/** The changes that decide what a sale costs and who may owe on it. */
const SALE_TERMS = [
  SALES_OP.priceCategoriesSet,
  SALES_OP.customerCategorySet,
  SALES_OP.customerBonLimitSet,
  SALES_OP.pricesSet,
  SALES_OP.storePricesSet,
  SALES_OP.priceRulesSet,
  SALES_OP.cashRoundingSet,
  SALES_OP.paketSet,
  SALES_OP.quoteCancelled,
  INVENTORY_OP.itemEdited,
] as const;

/** From when on the selling phone may have gone by older terms for this sale or quote. */
async function soldFrom(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  sale: {
    readonly customerId: string | null;
    readonly quoteId?: string | null | undefined;
    readonly lines: readonly { readonly itemId: string }[];
    readonly pakets?: readonly { readonly paketId: string }[] | undefined;
  },
): Promise<number> {
  const itemIds = sale.lines.map((line) => line.itemId);
  // Priced by the item, its product (options share a price) or its category's rule.
  const items = await ctx.db
    .selectFrom('inventoryItems')
    .select(['productId', 'categoryId'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', itemIds)
    .execute();
  const records = [
    op.tenantId,
    op.storeId,
    ...(sale.customerId === null ? [] : await termRecords(ctx.db, op, ctx, sale.customerId)),
    sale.quoteId,
    ...itemIds,
    ...items.flatMap((item) => [item.productId, item.categoryId]),
    ...(sale.pakets ?? []).map((one) => one.paketId),
  ];
  return knownFrom(op, ctx, SALE_TERMS, [...new Set(records.filter((record) => record != null))]);
}

function requireCategoryIn(categories: readonly string[], categoryId: string): void {
  if (categories.includes(categoryId)) return;
  throw refuse('wrongCategory', {
    code: 'VALIDATION_FAILED',
    details: { field: 'categoryId', issue: `expected ${String(categories[0])}` },
  });
}

/**
 * Whether a sale or a quote already has this id. One id is one of the two, never both: a discount is
 * approved for an id (`requireDiscountAllowed`), so it is given once.
 */
async function idTaken(db: Db, op: SignedOperation): Promise<boolean> {
  for (const table of ['salesSales', 'salesQuotes'] as const) {
    const row = await db
      .selectFrom(table)
      .select('id')
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirst();
    if (row !== undefined) return true;
  }
  return false;
}

async function requireNotRecorded(db: Db, op: SignedOperation): Promise<void> {
  if (await idTaken(db, op)) {
    throw refuse('saleRecordedTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'already recorded' },
    });
  }
}

/** The cart opened for a QR payment under this id, if there is one. */
async function checkoutOf(db: Db, op: SignedOperation) {
  const checkout = await db
    .selectFrom('salesCheckouts')
    .select(['storeId', 'saleNumber', 'total', 'customerId', 'cartJson', 'openedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (checkout !== undefined && checkout.storeId !== op.storeId) {
    throw refuse('otherStore', {
      details: { entityType: SALES_SALE_ENTITY, entityId: op.entityId },
    });
  }
  return checkout;
}

function numberUsed() {
  return refuse('saleNumberUsed', {
    code: 'VALIDATION_FAILED',
    details: { field: 'saleNumber', issue: 'already used' },
  });
}

/**
 * A cart opened for a QR payment: a number this device minted and has not used, kept when the cart
 * is opened again, and a total no lower than what was already paid for it.
 */
export const checkoutOpenedRule: Rule = async (op, { db }) => {
  const payload = payloadOf<CheckoutOpenedPayload>(op);
  await requireNotRecorded(db, op);
  const checkout = await checkoutOf(db, op);
  if (checkout !== undefined) {
    if (checkout.saleNumber !== payload.saleNumber) throw numberUsed();
  } else {
    await requireDeviceNumber(db, op, {
      number: payload.saleNumber,
      prefix: SALE_NUMBER_PREFIX,
      table: 'sales_checkouts',
      column: 'sale_number',
      notThisDevice: () =>
        refuse('saleNumberNotThisDevice', {
          code: 'VALIDATION_FAILED',
          details: { field: 'saleNumber', issue: 'not minted by this device' },
        }),
      used: numberUsed,
    });
    const sold = await db
      .selectFrom('salesSales')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('saleNumber', '=', payload.saleNumber)
      .executeTakeFirst();
    if (sold !== undefined) throw numberUsed();
  }
  // Nothing is charged before the sale is rung up: what was paid is what the balance is below 0.
  const money = db as unknown as Parameters<typeof documentBalance>[0];
  const paid = -(await documentBalance(money, op.storeId ?? '', {
    kind: SALES_DOCUMENT_KIND,
    id: op.entityId,
  }));
  if (payload.total < paid) {
    throw refuse('belowPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'total', issue: `at least ${String(paid)}` },
    });
  }
};

export const saleRecordedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<SaleRecordedPayload>(op);
  await requireNotRecorded(db, op);
  // A cart paid by QR first is rung up under the number it was opened with, by any device of the
  // store (the one that opened it may have lost the cart): the number was its device's when opened.
  const checkout = await checkoutOf(db, op);
  if (checkout !== undefined) {
    if (checkout.saleNumber !== payload.saleNumber) throw numberUsed();
    const sold = await db
      .selectFrom('salesSales')
      .select('id')
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('saleNumber', '=', payload.saleNumber)
      .executeTakeFirst();
    if (sold !== undefined) throw numberUsed();
  } else {
    await requireDeviceNumber(db, op, {
      number: payload.saleNumber,
      prefix: SALE_NUMBER_PREFIX,
      table: 'sales_sales',
      column: 'sale_number',
      notThisDevice: () =>
        refuse('saleNumberNotThisDevice', {
          code: 'VALIDATION_FAILED',
          details: { field: 'saleNumber', issue: 'not minted by this device' },
        }),
      used: () =>
        refuse('saleNumberUsed', {
          code: 'VALIDATION_FAILED',
          details: { field: 'saleNumber', issue: 'already used' },
        }),
    });
    // Nor the number of a cart this device opened for a QR, which could then never be rung up.
    await requireNumberUnused(db, op, {
      number: payload.saleNumber,
      table: 'sales_checkouts',
      column: 'sale_number',
      type: SALES_OP.checkoutOpened,
      used: numberUsed,
    });
  }

  const knownSince = await soldFrom(op, ctx, payload);
  // A cart its customer paid for by QR is rung up as it was opened: its terms are judged from then.
  const same = checkout !== undefined && sameCart(checkout, payload);
  const paidCart = same ? await paidCartTerms(db, op, checkout) : null;
  const openedAt =
    paidCart?.holds === true && Number(checkout?.total) === payload.total
      ? paidCart.openedAt
      : null;
  const since = Math.min(knownSince, openedAt ?? knownSince);
  // The customer's category as it stood when the sale was made; anonymous buys at Umum.
  let categories: readonly string[] = [op.tenantId];
  if (payload.customerId !== null) {
    await requireCustomer(db, { ...op, entityId: payload.customerId });
    categories = await categoriesSince(db, op, ctx, payload.customerId, since);
  }
  requireCategoryIn(categories, payload.categoryId);

  // A quote it was made from lends its prices while it holds ("Penawaran").
  const quote =
    payload.quoteId == null
      ? null
      : await quoteHeld(ctx, op, payload.quoteId, payload, since, openedAt);
  await requireListedLines(
    ctx,
    op,
    payload.lines,
    payload.categoryId,
    since,
    quote?.prices ?? null,
    paidCart,
  );
  // An op from before pakets carries none.
  const pakets = payload.pakets ?? [];
  await requirePaketsHeld(
    db,
    op,
    payload.lines,
    await requireSwapSaving(db, op, pakets),
    since,
    quote?.pakets,
  );
  const beforeRounding =
    payload.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0) -
    paketsSaving(pakets) -
    (payload.discount?.amount ?? 0);
  // An op from before rounding carries none. Rounded only to a step the store had then, and only
  // a sale paid in cash at the counter: neither a bon nor a QR cart is rounded.
  const rounding = payload.rounding ?? 0;
  if (rounding !== 0 && (payload.bon > 0 || checkout !== undefined)) {
    throw refuse('wrongRounding', {
      code: 'VALIDATION_FAILED',
      details: { field: 'rounding', issue: 'only a sale paid in cash is rounded' },
    });
  }
  if (
    rounding !== 0 &&
    !(await cashRoundingSince(db, op.tenantId, op.storeId ?? '', since, op.timestamp)).some(
      (step) => roundingAllowed(beforeRounding, rounding, step),
    )
  ) {
    throw refuse('wrongRounding', {
      code: 'VALIDATION_FAILED',
      details: { field: 'rounding', issue: `not to this store's step` },
    });
  }
  const total = beforeRounding + rounding;
  if (total !== payload.total) {
    throw refuse('wrongTotal', {
      code: 'VALIDATION_FAILED',
      details: { field: 'total', issue: `expected ${String(total)}` },
    });
  }
  // An op from before discounts carries none at all. Weighed against the cart before its cash
  // rounding, as the discount was asked for.
  if (
    payload.discount != null &&
    !quoteDiscountHeld(quote, payload.discount.amount, beforeRounding + payload.discount.amount)
  ) {
    await requireDiscountAllowed(
      op,
      ctx,
      payload.discount.amount,
      beforeRounding + payload.discount.amount,
    );
  }
  if (payload.bon > 0) await requireBonAllowed(op, ctx, payload.customerId, payload.bon);
  // A QR paid twice (one cancelled but still paid), or prices lowered since, leave more paid than
  // the cart, kept as money to give back. Taking goods off it after paying is refused.
  if (checkout !== undefined && !same) {
    const paid = -(await documentBalance(
      db as unknown as Parameters<typeof documentBalance>[0],
      op.storeId ?? '',
      { kind: SALES_DOCUMENT_KIND, id: op.entityId },
    ));
    if (total < paid) {
      throw refuse('belowPaid', {
        code: 'VALIDATION_FAILED',
        details: { field: 'total', issue: `at least ${String(paid)}` },
      });
    }
  }
};

type Checkout = NonNullable<Awaited<ReturnType<typeof checkoutOf>>>;

/** Whether a sale is the very cart that was opened: its goods, its customer and its discount. */
function sameCart(
  checkout: Checkout,
  sale: Pick<SaleRecordedPayload, 'customerId' | 'lines' | 'discount'>,
): boolean {
  if (checkout.cartJson === null) return false;
  const cart = JSON.parse(checkout.cartJson) as OpenedCart;
  const asked = { customerId: sale.customerId, lines: sale.lines, discount: sale.discount ?? null };
  return sameAsOpened({ customerId: checkout.customerId, cart }, asked);
}

/** A cart a provider confirmed a payment for, as the rules judge it. */
interface PaidCart {
  readonly openedAt: number;
  /** Whether that payment still holds the terms it was opened on. */
  readonly holds: boolean;
  /**
   * What its items cost when it was opened. Once its terms lapsed they count only for an item the
   * list has no price for any more, so a cart already paid for can always be rung up.
   */
  readonly prices: ReadonlyMap<string, number>;
}

/** Null when no payment its provider confirmed stands on it: it is then judged as any cart. */
async function paidCartTerms(
  db: Db,
  op: SignedOperation,
  checkout: Checkout,
): Promise<PaidCart | null> {
  const storeId = op.storeId ?? '';
  const cart = {
    id: op.entityId,
    customerId: checkout.customerId,
    cart: JSON.parse(checkout.cartJson ?? 'null') as OpenedCart | null,
    total: Number(checkout.total),
    openedAt: Number(checkout.openedAt),
  };
  const held = await termsHeld(db, storeId, cart);
  if (held === null) return null;
  const terms = await openedTerms(
    db as unknown as Kysely<SalesDatabase>,
    { tenantId: op.tenantId, storeId },
    cart,
  );
  return {
    openedAt: cart.openedAt,
    holds: termsHoldAt(held, op.timestamp),
    prices: new Map((terms?.prices ?? []).map((one) => [one.itemId, one.unitPrice])),
  };
}

/**
 * Every item on the business's list (one taken off it after the op still sold), each at its
 * category's price here as it stood when the op was made: a price changed since does not refuse
 * it, and an op stamped earlier only finds the prices of that time. A phone offline since it last
 * synced may still use any price that stood since then, as it had not heard of the change (Joseph
 * 2026-12-10). `held` adds the prices a quote holds for its items.
 */
async function requireListedLines(
  ctx: Pick<Parameters<Rule>[1], 'db' | 'unheard'>,
  op: SignedOperation,
  lines: readonly { readonly itemId: string; readonly unitPrice: number }[],
  categoryId: string,
  since: number,
  held: ReadonlyMap<string, number> | null,
  /** The cart as it was opened, for one paid by QR: an item taken off the list since still sells. */
  paidCart: PaidCart | null = null,
): Promise<void> {
  const { db } = ctx;
  const itemIds = lines.map((line) => line.itemId);
  const items = new Map(
    (
      await db
        .selectFrom('inventoryItems')
        .select(['id', 'archived', 'updatedAt'])
        .where('tenantId', '=', op.tenantId)
        .where('id', 'in', itemIds)
        .execute()
    ).map((row) => [row.id, row]),
  );
  for (const itemId of itemIds) {
    const item = items.get(itemId);
    if (item === undefined) {
      throw refuse('itemNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { field: 'lines', entityId: itemId },
      });
    }
    if (await takenOffList(ctx, { ...op, timestamp: paidCart?.openedAt ?? op.timestamp }, item)) {
      throw refuse('itemArchived', { details: { field: 'lines', entityId: itemId } });
    }
  }
  const readings = await pricesSince(
    db,
    { tenantId: op.tenantId, storeId: op.storeId },
    itemIds,
    since,
    op.timestamp,
  );
  for (const line of lines) {
    const known = readings.flatMap(
      (prices) => sellPrice(prices, line.itemId, categoryId, op.tenantId) ?? [],
    );
    const quoted = held?.get(line.itemId);
    if (quoted !== undefined) known.push(quoted);
    const opened = paidCart?.prices.get(line.itemId);
    if (known.length === 0 && opened !== undefined) known.push(opened);
    if (known.length === 0) {
      throw refuse('noPrice', { details: { field: 'lines', entityId: line.itemId } });
    }
    if (!known.includes(line.unitPrice)) {
      throw refuse('wrongPrice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', entityId: line.itemId, issue: `expected ${String(known[0])}` },
      });
    }
  }
}

/** What a quote still lends a sale made from it: its prices, its pakets and its discount. */
interface QuoteHeld {
  readonly prices: ReadonlyMap<string, number>;
  readonly pakets: readonly Paket[];
  readonly discount: number;
  /** Its lines less pakets: the cart its discount was weighed against. */
  readonly gross: number;
}

/**
 * The quote a sale names, of this store and this customer. It lends its prices only while it holds:
 * made by its last day, and before it was withdrawn (as the phone knew, since it last synced).
 * Null once it no longer holds: the sale is then judged at the list.
 */
async function quoteHeld(
  { db, unheard }: Pick<Parameters<Rule>[1], 'db' | 'unheard'>,
  op: SignedOperation,
  quoteId: string,
  { customerId, lines }: Pick<SaleRecordedPayload, 'customerId' | 'lines'>,
  since: number,
  /** When the cart was opened, for one paid by QR: the quote held then. */
  openedAt: number | null,
): Promise<QuoteHeld | null> {
  const quote = await db
    .selectFrom('salesQuotes')
    .select([
      'customerId',
      'total',
      'discount',
      'validUntil',
      'cancelledAt',
      'writtenAt',
      'paketsJson',
    ])
    .where('id', '=', quoteId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (quote === undefined || quote.customerId !== customerId) {
    throw refuse('quoteNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { field: 'quoteId', entityId: quoteId },
    });
  }
  if ((openedAt ?? op.timestamp) > Number(quote.validUntil)) return null;
  if (quote.cancelledAt !== null && since >= Number(quote.cancelledAt)) return null;
  // One sale per quote: a second would take its prices, and any discount, twice. A cart its customer
  // paid by QR stands over a sale made after it was opened; and any sale stands over those its phone
  // had not heard of, as its goods have gone, and is flagged (quote-sold-twice.ts).
  const sold = await otherSalesOfQuote(db, {
    tenantId: op.tenantId,
    quoteId,
    saleId: op.entityId,
  });
  const before = sold.filter((sale) => openedAt === null || Number(sale.soldAt) < openedAt);
  if (before.length > 0) {
    const missed = await unheard?.(before.map((sale) => sale.id));
    if (before.some((sale) => missed?.has(sale.id) !== true)) return null;
  }
  const terms = await quoteTerms(
    db as unknown as Kysely<SalesDatabase>,
    op.tenantId,
    quoteId,
    quote,
  );
  const discount = Number(quote.discount);
  return {
    ...lentByQuote(terms, lines),
    discount,
    gross: Number(quote.total) + discount,
  };
}

/**
 * A quote's discount carries to its sale: no more than it was, on a cart no smaller than it was
 * weighed against (fewer goods would make the same discount a larger share).
 */
function quoteDiscountHeld(quote: QuoteHeld | null, amount: number, gross: number): boolean {
  return quote !== null && amount <= quote.discount && gross >= quote.gross;
}

/**
 * "Penawaran": written once, under a number its device minted, for a customer of this store, each
 * item at their category's price as a sale would be, its pakets and total right, any discount the
 * writer's own or approved for it, and held for a while: after now, at most 90 days.
 */
export const quoteWrittenRule: Rule = async (op, ctx) => {
  const payload = payloadOf<QuoteWrittenPayload>(op);
  const since = await soldFrom(op, ctx, payload);
  await requireQuoteHead(op, ctx, payload, since);
  await requirePaketsHeld(ctx.db, op, payload.lines, payload.pakets, since);
  const net =
    payload.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0) -
    paketsSaving(payload.pakets);
  requireQuoteTotal(payload.total, net - (payload.discount?.amount ?? 0));
  if (payload.discount !== null) {
    await requireDiscountAllowed(op, ctx, payload.discount.amount, net);
  }
};

/**
 * A reseller's order from their link: written only by the server, for a customer whose link is on,
 * at their category's prices then and nothing off.
 */
export const quoteOrderedRule: Rule = async (op, ctx) => {
  if (ctx.bySystem !== true) {
    throw refuse('onlyByServer', {
      code: 'PERMISSION_DENIED',
      details: { field: 'type', issue: 'written only by the server' },
    });
  }
  const payload = payloadOf<QuoteOrderedPayload>(op);
  const link = await ctx.db
    .selectFrom('salesOrderLinks')
    .select('code')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('customerId', '=', payload.customerId)
    .executeTakeFirst();
  if (link?.code == null) {
    throw refuse('orderLinkOff', {
      code: 'VALIDATION_FAILED',
      details: { field: 'customerId', issue: 'no order link on' },
    });
  }
  await requireQuoteHead(op, ctx, payload, op.timestamp);
  requireQuoteTotal(
    payload.total,
    payload.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0),
  );
};

/** What a store's quote and a link order both hold to: their number, buyer, prices and last day. */
async function requireQuoteHead(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  payload: Pick<
    QuoteWrittenPayload,
    'quoteNumber' | 'customerId' | 'categoryId' | 'lines' | 'validUntil'
  >,
  since: number,
): Promise<void> {
  const { db } = ctx;
  if (await idTaken(db, op)) {
    throw refuse('quoteWrittenTwice', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'already written' },
    });
  }
  await requireDeviceNumber(db, op, {
    number: payload.quoteNumber,
    prefix: QUOTE_NUMBER_PREFIX,
    table: 'sales_quotes',
    column: 'quote_number',
    notThisDevice: () =>
      refuse('quoteNumberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'quoteNumber', issue: 'not minted by this device' },
      }),
    used: () =>
      refuse('quoteNumberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'quoteNumber', issue: 'already used' },
      }),
  });
  await requireCustomer(db, op, payload.customerId);
  // A promise, not goods that left: at the customer's category then, whatever the phone had heard.
  requireCategoryIn(
    await categoriesSince(db, op, ctx, payload.customerId, op.timestamp),
    payload.categoryId,
  );
  await requireListedLines(ctx, op, payload.lines, payload.categoryId, since, null);
  if (
    payload.validUntil <= op.timestamp ||
    payload.validUntil > op.timestamp + MAX_QUOTE_DAYS * DAY_MS
  ) {
    throw refuse('wrongValidUntil', {
      code: 'VALIDATION_FAILED',
      details: { field: 'validUntil', issue: `within ${String(MAX_QUOTE_DAYS)} days` },
    });
  }
}

function requireQuoteTotal(total: number, expected: number): void {
  if (total === expected) return;
  throw refuse('wrongTotal', {
    code: 'VALIDATION_FAILED',
    details: { field: 'total', issue: `expected ${String(expected)}` },
  });
}

/**
 * "Setuju" from the buyer's link: written only by the server, for a store's quote still waiting for
 * them (not withdrawn, not sold, not past its last day, not agreed already).
 */
export const quoteAgreedRule: Rule = async (op, ctx) => {
  if (ctx.bySystem !== true) {
    throw refuse('onlyByServer', {
      code: 'PERMISSION_DENIED',
      details: { field: 'type', issue: 'written only by the server' },
    });
  }
  const quote = await ctx.db
    .selectFrom('salesQuotes')
    .select(['origin', 'validUntil', 'agreedAt', 'cancelledAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (quote === undefined) {
    throw refuse('quoteNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: SALES_QUOTE_ENTITY, entityId: op.entityId },
    });
  }
  const refusal = quoteStepRefusal('agree', {
    status: await quoteStatusAt(ctx.db, op, quote),
    origin: quote.origin === 'link' ? 'link' : 'store',
  });
  if (refusal !== null) {
    throw refuse(refusal, {
      code: 'INVALID_TRANSITION',
      details: { field: 'entityId', issue: 'not waiting for the buyer' },
    });
  }
};

/** A quote's status as the server knows it when `op` was made (`quoteStatus`). */
async function quoteStatusAt(
  db: Db,
  op: SignedOperation,
  quote: {
    readonly validUntil: number | string;
    readonly agreedAt: number | string | null;
    readonly cancelledAt: number | string | null;
  },
): Promise<QuoteStatus> {
  const sold = await db
    .selectFrom('salesSales')
    .select('saleNumber')
    .where('tenantId', '=', op.tenantId)
    .where('quoteId', '=', op.entityId)
    .where('cancelledAt', 'is', null)
    .executeTakeFirst();
  return quoteStatus(
    {
      validUntil: Number(quote.validUntil),
      agreedAt: quote.agreedAt === null ? null : Number(quote.agreedAt),
      cancelledAt: quote.cancelledAt === null ? null : Number(quote.cancelledAt),
      saleNumber: sold?.saleNumber ?? null,
    },
    op.timestamp,
  );
}

/**
 * "Link pesanan": for a customer of this store with a phone, the store can reach them about the
 * order. A code is the hash of its nonce and where the link lives, so a code copied from another
 * link cannot be recorded here.
 */
export const orderLinkSetRule: Rule = async (op, ctx) => {
  const customer = await requireCustomer(ctx.db, op);
  const { nonce, code } = payloadOf<OrderLinkSetPayload>(op);
  if (nonce === null || code === null) return;
  await requirePhone(ctx.db, op, customer, 'entityId');
  const expected = orderCodeFor(
    { tenantId: op.tenantId, storeId: op.storeId ?? '', customerId: op.entityId },
    nonce,
    ctx.sha256,
  );
  if (code !== expected) {
    throw refuse('wrongLinkCode', {
      code: 'VALIDATION_FAILED',
      details: { field: 'code', issue: 'not the code of this nonce here' },
    });
  }
};

/** "Batalkan penawaran": a quote of this store still waiting for the buyer or agreed to. */
export const quoteCancelledRule: Rule = async (op, { db }) => {
  const quote = await db
    .selectFrom('salesQuotes')
    .select(['origin', 'validUntil', 'agreedAt', 'cancelledAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (quote === undefined) {
    throw refuse('quoteNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: SALES_QUOTE_ENTITY, entityId: op.entityId },
    });
  }
  const refusal = quoteStepRefusal('cancel', {
    status: await quoteStatusAt(db, op, quote),
    origin: quote.origin === 'link' ? 'link' : 'store',
  });
  if (refusal !== null) {
    throw refuse(refusal, {
      code: refusal === 'quoteCancelled' ? 'VALIDATION_FAILED' : 'INVALID_TRANSITION',
      details: { field: 'entityId', issue: 'no longer open' },
    });
  }
};

/**
 * "Terima DP": payments standing on the deposit of the quote's own buyer, each left for one quote.
 * A quote sold or withdrawn on another device meanwhile takes it too: the money is the buyer's
 * Titipan either way, and it is in the drawer.
 */
export const quoteDownPaidRule: Rule = async (op, { db }) => {
  const { entryIds } = payloadOf<QuoteDownPaidPayload>(op);
  const quote = await db
    .selectFrom('salesQuotes')
    .select('customerId')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (quote === undefined) {
    throw refuse('quoteNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: SALES_QUOTE_ENTITY, entityId: op.entityId },
    });
  }
  const paid = await (db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select('id')
    .where('id', 'in', entryIds)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .where('documentId', '=', quote.customerId)
    .execute();
  const taken = await db
    .selectFrom('salesQuoteDownPayments')
    .select('entryId')
    .where('entryId', 'in', entryIds)
    .where('tenantId', '=', op.tenantId)
    .execute();
  if (new Set(paid.map((row) => row.id)).size !== entryIds.length || taken.length > 0) {
    throw refuse('downPaymentNotTheirs', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entryIds', issue: 'not payments on the buyer deposit, each named once' },
    });
  }
};

/**
 * The pakets of a sale without the saving a swap into it carries ("Tukar barang"), which must be as
 * the swap says it: its own rule worked it out (`requireReturnable`).
 */
async function requireSwapSaving(
  db: Db,
  op: Parameters<Rule>[0],
  pakets: readonly SalePaket[],
): Promise<readonly SalePaket[]> {
  if (pakets.length === 0) return pakets;
  const swap = await db
    .selectFrom('salesReturns')
    .select(['saleId', 'swapSaving'])
    .where('exchangeSaleId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('swapSaving', 'is not', null)
    .executeTakeFirst();
  if (swap === undefined) return pakets;
  const { name, saving } = zSwapSaving.parse(JSON.parse(swap.swapSaving!));
  const carried = pakets.find((one) => one.paketId === swap.saleId);
  if (
    carried !== undefined &&
    (carried.count !== 1 || carried.name !== name || carried.saving !== saving)
  ) {
    throw refuse('wrongPaket', {
      code: 'VALIDATION_FAILED',
      details: { field: 'pakets', issue: 'not the saving its swap carries' },
    });
  }
  return pakets.filter((one) => one !== carried);
}

/**
 * "Paket": each one the sale names stood on the list when it was made, under that name, its items
 * are in the sale as many times as it was applied, and it saved what its items came to at the
 * sale's prices less its price then. One a quote holds (`quoted`) is as it was quoted.
 */
async function requirePaketsHeld(
  db: Db,
  op: Parameters<Rule>[0],
  lines: readonly { readonly itemId: string; readonly qty: number; readonly unitPrice: number }[],
  pakets: readonly SalePaket[],
  since: number,
  quoted: readonly Paket[] = [],
): Promise<void> {
  if (pakets.length === 0) return;
  const wrong = (issue: string): never => {
    throw refuse('wrongPaket', { code: 'VALIDATION_FAILED', details: { field: 'pakets', issue } });
  };
  // Any version standing since the phone last synced, as it knew it.
  const versions = await paketVersionsSince(
    db as unknown as Kysely<SalesDatabase>,
    op.tenantId,
    pakets.map((one) => one.paketId),
    since,
    op.timestamp,
  );
  const priceOf = (itemId: string): number | null =>
    lines.find((line) => line.itemId === itemId)?.unitPrice ?? null;
  const held = pakets.map((one) => {
    const standing = [
      ...quoted.filter((paket) => paket.id === one.paketId),
      ...(versions.get(one.paketId) ?? []).filter((paket) => !paket.archived),
    ];
    if (standing.length === 0) return wrong(`${one.paketId} not on the list`);
    const fits = standing.find(
      (paket) =>
        paket.name === one.name &&
        one.count <= (paket.max ?? one.count) &&
        paketSaving(paket, priceOf) === one.saving &&
        linesHoldPakets(lines, [{ items: paket.items, count: one.count }]),
    );
    if (fits === undefined) return wrong(`${one.paketId} is not as it stood`);
    return { items: fits.items, count: one.count };
  });
  if (!linesHoldPakets(lines, held)) wrong('the sale lacks a paket item');
}

/**
 * A paket's items are on the business's list and none is taken off it; taking the paket itself off
 * the list is always allowed, even once one of its items is.
 */
export const paketSetRule: Rule = async (op, { db }) => {
  const { items, archived } = op.payload as unknown as PaketSetPayload;
  if (archived) return;
  const problem = await paketItemsProblem(db, op.tenantId, items);
  if (problem !== null) {
    throw refuse('wrongPaket', {
      code: 'VALIDATION_FAILED',
      details: { field: 'items', issue: problem },
    });
  }
};

/**
 * Bon is for a named customer with a phone number, up to their bon limit as the phone knew it
 * (`customerBonLimit`): their own limit, else their category's. What they already owe is not judged here: two
 * phones may each sell within the limit offline, so a customer over it is counted on read and shown
 * in Perlu dicek instead of refusing a sale whose goods have already gone.
 */
async function requireBonAllowed(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  customerId: string | null,
  bon: number,
): Promise<void> {
  if (customerId === null) {
    throw refuse('bonNeedsCustomer', {
      code: 'VALIDATION_FAILED',
      details: { field: 'bon', issue: 'bon needs a named customer' },
    });
  }
  await requirePhone(ctx.db, op, await requireCustomer(ctx.db, op, customerId), 'bon');
  const limit = await customerBonLimit(op, ctx, ctx.db, customerId);
  if (bon > limit) {
    throw refuse('bonOverLimit', {
      code: 'VALIDATION_FAILED',
      details: { field: 'bon', issue: `at most ${String(limit)}` },
    });
  }
}

/**
 * A discount is the seller's own within their price drop limit (owners have none), or an
 * approver's: a request for this very sale, approved for at least as much, and weighed against a cart
 * no bigger than the one rung up (goods taken off after the approval would make the same discount a
 * larger share). Whoever asked: a colleague on the next shift finishes the same cart.
 */
async function requireDiscountAllowed(
  op: SignedOperation,
  ctx: Pick<Parameters<Rule>[1], 'db' | 'withinLimit'>,
  amount: number,
  gross: number,
): Promise<void> {
  if (await ctx.withinLimit(op.userId, SALES_PERMISSION.discount, amount)) return;
  const permits = (await approvedPermitInputs(ctx.db as unknown as Kysely<never>, {
    tenantId: op.tenantId,
    storeId: op.storeId ?? '',
    kind: SALES_APPROVAL_KIND.discount,
    targetId: op.entityId,
    requestedBy: null,
  })) as readonly { readonly discount?: number; readonly total?: number }[];
  if (
    permits.some(
      (permit) => (permit.discount ?? 0) >= amount && (permit.total ?? Infinity) <= gross,
    )
  ) {
    return;
  }
  throw refuse('discountOverLimit', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: SALES_PERMISSION.discount, issue: `above the limit for ${amount}` },
    message: `user ${op.userId} may not discount ${amount}`,
  });
}

interface SaleRow {
  readonly saleNumber: string;
  readonly total: number;
  readonly soldBy: string;
  readonly soldAt: number;
  readonly settledAt: number | null;
  readonly cancelledAt: number | null;
  readonly bon: number;
}

async function requireSale(db: Db, op: SignedOperation, saleId: string): Promise<SaleRow> {
  const sale = await db
    .selectFrom('salesSales')
    .select(['saleNumber', 'total', 'soldBy', 'soldAt', 'settledAt', 'cancelledAt', 'bon'])
    .where('id', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (sale !== undefined) {
    return {
      saleNumber: sale.saleNumber,
      total: Number(sale.total),
      soldBy: sale.soldBy,
      soldAt: Number(sale.soldAt),
      settledAt: sale.settledAt === null ? null : Number(sale.settledAt),
      cancelledAt: sale.cancelledAt === null ? null : Number(sale.cancelledAt),
      bon: Number(sale.bon),
    };
  }
  throw refuse('saleNotFound', {
    code: 'ENTITY_NOT_FOUND',
    details: { entityType: SALES_SALE_ENTITY, entityId: saleId },
  });
}

/** Refuses `step` when the sale's stage does not allow it (machine.ts). */
function requireSaleStep(sale: SaleRow, step: SaleStep, saleId: string): void {
  const refusal = saleStepRefusal(
    saleStage({ settled: sale.settledAt !== null, cancelled: sale.cancelledAt !== null }),
    step,
  );
  if (refusal === null) return;
  throw refuse(refusal, {
    code: 'VALIDATION_FAILED',
    details: { entityType: SALES_SALE_ENTITY, entityId: saleId },
  });
}

/**
 * Settled once charged its total and paid in full. The charge and payments are the ops just before
 * this one (`recordSaleHandler`), each judged on its own: one refused leaves a balance, so this is
 * refused too, and the sale shows as not paid.
 */
export const saleSettledRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const sale = await requireSale(db, op, op.entityId);
  requireSaleStep(sale, 'settle', op.entityId);
  const money = db as unknown as Parameters<typeof documentTotal>[0];
  const document = { kind: SALES_DOCUMENT_KIND, id: op.entityId };
  const store = op.storeId ?? '';
  const charged =
    (await documentTotal(money, store, document, 'charge_recorded')) -
    (await documentTotal(money, store, document, 'charge_reduced'));
  if (charged < sale.total) {
    throw refuse('notCharged', {
      code: 'VALIDATION_FAILED',
      details: { field: 'charge', issue: `expected ${String(sale.total)}` },
    });
  }
  // What was left on bon stays owing; anything more is not paid.
  if ((await documentBalance(money, store, document)) > sale.bon) {
    throw refuse('notPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'payments', issue: 'the sale is not paid in full' },
    });
  }
  await requireSwapWithinLimit(op, ctx, sale.bon);
  // A rounded sale was paid all in cash at the counter, whatever goods brought back paid of it: no
  // rounding on a transfer, QRIS or EDC.
  const rounded = await db
    .selectFrom('salesSales')
    .select('rounding')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (Number(rounded?.rounding ?? 0) !== 0) {
    const accounts = await (db as unknown as Kysely<MoneyDatabase>)
      .selectFrom('moneyEntries')
      .select('account')
      .distinct()
      .where('storeId', '=', store)
      .where('kind', '=', 'payment_received')
      .where('documentKind', '=', document.kind)
      .where('documentId', '=', document.id)
      .execute();
    for (const { account } of accounts) {
      if (account === SYSTEM_ACCOUNT.exchangedSale) continue;
      if (account === null || !(await isDrawerAccount(money, op, account))) {
        throw refuse('wrongRounding', {
          code: 'VALIDATION_FAILED',
          details: { field: 'rounding', issue: 'only a sale paid in cash is rounded' },
        });
      }
    }
  }
};

/**
 * "Tukar barang" for goods worth less leaves the rest off the old sale's bill, whether it was paid
 * or still owed on bon: that is a refund, decided by an owner or a Manajer within their limit, which
 * counts everything taken off along the swaps, so one swap is not cut into many small ones.
 */
async function requireSwapWithinLimit(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  bon: number,
): Promise<void> {
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  const [swap] = await swapsOf(ctx.db as unknown as Kysely<SalesDatabase>, scope, {
    to: op.entityId,
  });
  if (swap === undefined) return;
  const money = ctx.db as unknown as Parameters<typeof documentTotal>[0];
  const from = { kind: SALES_DOCUMENT_KIND, id: swap.from };
  if (bon > 0) {
    // What the pieces were worth pays the new sale before any of it goes on bon: left on the old
    // one, it would read as an overpayment the counter may hand out of the drawer.
    const moved = await exchangeEntries(money, scope.storeId, 'refund_paid', op.entityId);
    const credit =
      -(await documentBalance(money, scope.storeId, from)) -
      (await unheardCredit(ctx, scope.storeId, swap.from));
    if (Math.min(swap.worth - moved, credit) > 0) {
      throw refuse('notPaid', {
        code: 'VALIDATION_FAILED',
        details: { field: 'bon', issue: 'the goods brought back pay before bon' },
      });
    }
  }
  if (swap.rest === 0) return;
  const off = await takenOffDocument(
    money,
    { [SALES_DOCUMENT_KIND]: salesMoneyDocument },
    { ...scope, at: op.timestamp },
    from,
    {},
  );
  const weighed = Math.max(swap.rest, off);
  if (await ctx.withinLimit(op.userId, MONEY_PERMISSION.refund, weighed)) return;
  throw refuse('returnOverLimit', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: MONEY_PERMISSION.refund, issue: `above the limit for ${weighed}` },
  });
}

/** What other phones took in for a sale or took off it that this op's phone had not heard of. */
async function unheardCredit(
  ctx: Pick<Parameters<Rule>[1], 'db' | 'unheard'>,
  storeId: string,
  saleId: string,
): Promise<number> {
  if (ctx.unheard === undefined) return 0;
  const entries = await (ctx.db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select(['id', 'amount'])
    .where('storeId', '=', storeId)
    .where('documentKind', '=', SALES_DOCUMENT_KIND)
    .where('documentId', '=', saleId)
    .where('kind', 'in', ['payment_received', 'charge_reduced'])
    .where('voidedBy', 'is', null)
    .execute();
  const unheard = await ctx.unheard(entries.map((entry) => entry.id));
  return entries.reduce((sum, { id, amount }) => sum + (unheard.has(id) ? Number(amount) : 0), 0);
}

/**
 * A sale's unit stands whole only when each of its lines left stock under it, in full: so no piece
 * is sold without its sale, charge and payment, and no sale is rung up with its goods still on the
 * shelf (Joseph 2026-12-10). Jasa lines keep no stock, so they are left out. Its charge and
 * payments are judged by the settle's own rule.
 */
export async function saleSoldWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  const sales = db as Kysely<SalesDatabase>;
  const lines = await sales
    .selectFrom('salesSaleLines')
    .select((eb) => ['itemId', eb.fn.sum<number | string>('qty').as('qty')])
    .where('saleId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .groupBy('itemId')
    .execute();
  const moved = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select((eb) => ['itemId', eb.fn.sum<number | string>('qty').as('qty')])
    .where('tenantId', '=', op.tenantId)
    .where('useId', '=', op.entityId)
    .where('kind', '=', 'sold')
    .where('place', '=', 'stock')
    .where('qty', '<', 0)
    .groupBy('itemId')
    .execute();
  const services = await serviceItemIds(
    db,
    op.tenantId,
    lines.map((line) => line.itemId),
  );
  const out = new Map(moved.map((row) => [row.itemId, -Number(row.qty)]));
  const wanted = new Map(
    lines
      .filter((line) => !services.has(line.itemId))
      .map((line) => [line.itemId, Number(line.qty)]),
  );
  const off = [...new Set([...wanted.keys(), ...out.keys()])].find(
    (itemId) => (wanted.get(itemId) ?? 0) !== (out.get(itemId) ?? 0),
  );
  if (off !== undefined) {
    throw refuse('notSold', {
      code: 'VALIDATION_FAILED',
      details: { field: 'lines', issue: `item ${off} did not leave stock as sold` },
    });
  }
}

/**
 * A cancel's or a return's unit stands whole only when the sale's goods and charge agree with what
 * it says came back: each piece returned is back (in Rusak when damaged), a cancel brings back the
 * rest into stock, and their share is off the charge (a cancel's whole charge). So no goods come
 * back without a return or cancel saying so, and none is cancelled with its goods still out.
 */
async function goodsBackWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
  saleId: string,
): Promise<void> {
  const sales = db as Kysely<SalesDatabase>;
  const sale = await requireSale(sales as unknown as Db, op, saleId);
  const sold = await sales
    .selectFrom('salesSaleLines')
    .select(['itemId', 'qty'])
    .where('saleId', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  const returned = await sales
    .selectFrom('salesReturnLines')
    .select((eb) => ['itemId', 'damaged', eb.fn.sum<number | string>('qty').as('qty')])
    .where('saleId', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .groupBy(['itemId', 'damaged'])
    .execute();
  // Jasa left no stock, so nothing of it comes back.
  const services = await serviceItemIds(
    db,
    op.tenantId,
    sold.map((line) => line.itemId),
  );
  const expected = new Map<string, number>();
  const add = (key: string, qty: number) => {
    if (!services.has(key.split(':')[0]!)) expected.set(key, (expected.get(key) ?? 0) + qty);
  };
  for (const line of returned) {
    add(`${line.itemId}:${Number(line.damaged) === 1 ? 'rusak' : 'stock'}`, Number(line.qty));
  }
  if (sale.cancelledAt !== null) {
    for (const line of sold) {
      const back = returned
        .filter((one) => one.itemId === line.itemId)
        .reduce((sum, one) => sum + Number(one.qty), 0);
      add(`${line.itemId}:stock`, Number(line.qty) - back);
    }
  }
  const moved = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select((eb) => ['itemId', 'place', eb.fn.sum<number | string>('qty').as('qty')])
    .where('tenantId', '=', op.tenantId)
    .where('useId', '=', saleId)
    .where('kind', '=', 'sold')
    .where('qty', '>', 0)
    .groupBy(['itemId', 'place'])
    .execute();
  const actual = new Map(moved.map((row) => [`${row.itemId}:${row.place}`, Number(row.qty)]));
  const off = [...new Set([...expected.keys(), ...actual.keys()])].find(
    (key) => (expected.get(key) ?? 0) !== (actual.get(key) ?? 0),
  );
  const money = db as Parameters<typeof documentTotal>[0];
  const document = { kind: SALES_DOCUMENT_KIND, id: saleId };
  const store = op.storeId ?? '';
  const charged = await documentTotal(money, store, document, 'charge_recorded');
  const reduced = await documentTotal(money, store, document, 'charge_reduced');
  const owedOff =
    sale.cancelledAt !== null
      ? charged
      : (await returnedFrom(sales as unknown as Db, op, saleId)).amount;
  if (off !== undefined || reduced < owedOff) {
    throw refuse('notTakenBack', {
      code: 'VALIDATION_FAILED',
      details: {
        entityType: SALES_SALE_ENTITY,
        entityId: saleId,
        issue:
          off !== undefined
            ? `${off}: ${String(actual.get(off) ?? 0)} back of ${String(expected.get(off) ?? 0)}`
            : `Rp ${String(owedOff - reduced)} still charged`,
      },
    });
  }
}

/** The cancel's unit: its sale taken back whole. */
export function saleCancelWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  return goodsBackWhole(op, db, op.entityId);
}

/** A return's unit: its pieces back where it says, and their share off the sale. */
export function saleReturnWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  return goodsBackWhole(op, db, (op.payload as { readonly saleId: string }).saleId);
}

/**
 * An exchange's unit: its pieces back and off the sale they came from, the new sale rung up in the
 * same step, and every rupiah of value that left the one paid into the other.
 */
export async function saleExchangeWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  const { saleId, exchangeTo } = op.payload as SaleExchangedPayload;
  await goodsBackWhole(op, db, saleId);
  await requireKeptBySwap(op, db);
  const sale = await requireSale(db as Kysely<SalesDatabase> as unknown as Db, op, exchangeTo);
  const store = op.storeId ?? '';
  const money = db as Parameters<typeof documentTotal>[0];
  const moved = await exchangeEntries(money, store, 'refund_paid', exchangeTo);
  const paid = await (db as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('amount'), eb.lit(0)).as('paid'))
    .where('storeId', '=', store)
    .where('kind', '=', 'payment_received')
    .where('account', '=', SYSTEM_ACCOUNT.exchangedSale)
    .where('documentKind', '=', SALES_DOCUMENT_KIND)
    .where('documentId', '=', exchangeTo)
    .executeTakeFirst();
  if (sale.settledAt === null || moved !== Number(paid?.paid ?? 0)) {
    throw refuse('notPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'payments', issue: 'the exchange did not pay the new sale' },
    });
  }
}

/**
 * Pieces an exchange says keep their paket really came back, and as many of the same product were
 * taken for them on the new sale at the price they had.
 */
async function requireKeptBySwap(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  const { saleId, exchangeTo, lines, kept } = op.payload as SaleExchangedPayload;
  if (kept === undefined) return;
  const sold = await (db as Kysely<SalesDatabase>)
    .selectFrom('salesSaleLines')
    .select(['saleId', 'itemId', 'qty', 'unitPrice'])
    .where('saleId', 'in', [saleId, exchangeTo])
    .where('tenantId', '=', op.tenantId)
    .execute();
  const products = new Map(
    (
      await (db as Kysely<InventoryDatabase>)
        .selectFrom('inventoryItems')
        .select(['id', 'productId'])
        .where('tenantId', '=', op.tenantId)
        .where(
          'id',
          'in',
          kept.flatMap((one) => [one.itemId, one.by]),
        )
        .execute()
    ).map((row) => [row.id, row.productId]),
  );
  const qtyOf = (side: 'itemId' | 'by', itemId: string): number =>
    kept.reduce((sum, one) => sum + (one[side] === itemId ? one.qty : 0), 0);
  // Goods that make up a paket of their own save there, not in the one they replace a piece of.
  const sale = await requireSale(db as Kysely<SalesDatabase> as unknown as Db, op, exchangeTo);
  const taken = sold
    .filter((line) => line.saleId === exchangeTo)
    .map((line) => ({
      itemId: line.itemId,
      qty: Number(line.qty),
      unitPrice: Number(line.unitPrice),
    }));
  const free = outsidePakets(
    taken,
    await salePaketsWithItems(db, op.tenantId, exchangeTo, sale.soldAt, taken),
  );
  const wrong = kept.find(({ itemId, by }) => {
    const back = lines.find((line) => line.itemId === itemId);
    const instead = free.find((line) => line.itemId === by);
    return (
      back === undefined ||
      instead === undefined ||
      qtyOf('itemId', itemId) > back.qty ||
      qtyOf('by', by) > instead.qty ||
      Number(sold.find((line) => line.saleId === saleId && line.itemId === itemId)?.unitPrice) !==
        instead.unitPrice ||
      !sameProduct(itemId, by, (id) => products.get(id) ?? null)
    );
  });
  if (wrong !== undefined) {
    throw refuse('wrongReturnAmount', {
      code: 'VALIDATION_FAILED',
      details: { field: 'kept', issue: 'not the same product at its price' },
    });
  }
}

/** A warranty claim's unit: the claimed pieces moved from stock into Rusak under it. */
export async function warrantyClaimWhole(
  op: SignedOperation,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
): Promise<void> {
  const payload = op.payload as WarrantyClaimedPayload;
  const moved = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<number | string>('qty').as('qty'))
    .where('tenantId', '=', op.tenantId)
    .where('useId', '=', op.entityId)
    .where('itemId', '=', payload.itemId)
    .where('kind', '=', 'sold')
    .where('place', '=', 'rusak')
    .executeTakeFirst();
  const swapped = Number(moved?.qty ?? 0);
  if (swapped !== payload.qty) {
    throw refuse('notThisClaim', {
      code: 'VALIDATION_FAILED',
      details: {
        entityType: SALES_WARRANTY_CLAIM_ENTITY,
        entityId: op.entityId,
        issue: `${String(swapped)} swapped of ${String(payload.qty)}`,
      },
    });
  }
}

/**
 * "Batalkan penjualan": a settled sale, not cancelled yet, taken back before any drawer it was paid
 * into is counted again (Tutup kas); a sale paid without cash waits on the store's next count.
 * Giving its money back is a refund: an owner, or a Manajer within their refund limit.
 */
export const saleCancelledRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const sale = await requireSale(db, op, op.entityId);
  requireSaleStep(sale, 'cancel', op.entityId);
  const money = db as unknown as Kysely<MoneyDatabase>;
  const store = op.storeId ?? '';
  const accounts = await money
    .selectFrom('moneyEntries')
    .select('account')
    .distinct()
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', store)
    .where('kind', '=', 'payment_received')
    .where('documentKind', '=', SALES_DOCUMENT_KIND)
    .where('documentId', '=', op.entityId)
    .where('voidedAt', 'is', null)
    .execute();
  const drawers: string[] = [];
  for (const { account } of accounts) {
    if (account !== null && (await isDrawerAccount(money as never, op, account))) {
      drawers.push(account);
    }
  }
  let counts = money
    .selectFrom('moneyEntries')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', store)
    .where('kind', '=', 'cash_counted')
    .where('createdAt', '>', sale.soldAt);
  if (drawers.length > 0) counts = counts.where('drawer', 'in', drawers);
  if ((await counts.executeTakeFirst()) !== undefined) {
    throw refuse('drawerClosed', {
      code: 'VALIDATION_FAILED',
      details: { entityType: SALES_SALE_ENTITY, entityId: op.entityId },
    });
  }
  const left = await stillBilled(db, store, op.entityId);
  if (!(await ctx.withinLimit(op.userId, MONEY_PERMISSION.refund, left))) {
    throw refuse('cancelOverLimit', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.refund, issue: `above the limit for ${left}` },
    });
  }
};

/** What has come back from a sale so far: pieces by item, and what came off the sale for them. */
export async function returnedFrom(
  db: Db,
  op: Pick<SignedOperation, 'tenantId'>,
  saleId: string,
): Promise<{ readonly pieces: ReadonlyMap<string, number>; readonly amount: number }> {
  const lines = await db
    .selectFrom('salesReturnLines')
    .select((eb) => ['itemId', eb.fn.sum<number | string>('qty').as('qty')])
    .where('saleId', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .groupBy('itemId')
    .execute();
  const amount = await db
    .selectFrom('salesReturns')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('amount'), eb.lit(0)).as('amount'))
    .where('saleId', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirstOrThrow();
  return {
    pieces: new Map(lines.map((line) => [line.itemId, Number(line.qty)])),
    amount: Number(amount.amount),
  };
}

/**
 * Pieces brought back, whether for money or for other goods: of a settled, standing sale, no more
 * of an item than it sold less what already came back, within the return days unless an owner takes
 * them, for exactly their share of what is still billed, which it returns: as the phone knew the
 * sale, since the goods are already over the counter (money then flags what it took too much off).
 * Goods that replaced others keep the return days those were bought with.
 */
async function requireReturnable(op: SignedOperation, ctx: Parameters<Rule>[1]): Promise<number> {
  const { db } = ctx;
  const payload = payloadOf<SaleReturnedPayload>(op);
  const twice = await db
    .selectFrom('salesReturns')
    .select('id')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (twice !== undefined) {
    throw refuse('returnRecordedTwice', {
      code: 'VALIDATION_FAILED',
      details: { entityType: SALES_RETURN_ENTITY, entityId: op.entityId },
    });
  }
  const sale = await requireSale(db, op, payload.saleId);
  requireSaleStep(sale, 'return', payload.saleId);
  const lines = (
    await db
      .selectFrom('salesSaleLines')
      .select(['itemId', 'qty', 'unitPrice'])
      .where('saleId', '=', payload.saleId)
      .where('tenantId', '=', op.tenantId)
      .execute()
  ).map((line) => ({
    itemId: line.itemId,
    qty: Number(line.qty),
    unitPrice: Number(line.unitPrice),
  }));
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  const standings = await saleStandings(db, ctx, scope, payload.saleId);
  const before = standings[0]!;
  const seen = new Set<string>();
  for (const line of payload.lines) {
    const sold = lines.find((one) => one.itemId === line.itemId);
    if (
      sold === undefined ||
      seen.has(line.itemId) ||
      (before.pieces.get(line.itemId) ?? 0) + line.qty > sold.qty
    ) {
      throw refuse('notReturnable', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', entityId: line.itemId },
      });
    }
    seen.add(line.itemId);
  }
  const daysFrom = await returnDaysFrom(db, scope, { id: payload.saleId, soldAt: sale.soldAt });
  if (
    !withinReturnDays(daysFrom, op.timestamp, RETURN_DAYS) &&
    !(await ctx.holdsPermission(op.userId, SALES_PERMISSION.returnLate))
  ) {
    throw refuse('pastReturnDays', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: SALES_PERMISSION.returnLate },
    });
  }
  // Its money rounded to a step the store had since the phone last synced.
  const steps = await cashRoundingSince(
    db,
    op.tenantId,
    op.storeId ?? '',
    await knownFrom(op, ctx, [SALES_OP.cashRoundingSet], [op.storeId ?? '']),
    op.timestamp,
  );
  const pakets = await salePaketsWithItems(db, op.tenantId, payload.saleId, sale.soldAt, lines);
  const kept = (op.payload as Partial<SaleExchangedPayload>).kept ?? [];
  const saving = (op.payload as Partial<SaleExchangedPayload>).saving ?? null;
  const worths: { readonly amount: number; readonly held: boolean }[] = [];
  for (const { left, pieces, amount: refunded, swaps } of standings) {
    const now = { total: sale.total, left, lines, pakets, swaps };
    const carried = swapSaving(now, pieces, payload.lines, refunded, kept);
    const held = carried?.saving === saving?.saving && carried?.name === saving?.name;
    for (const step of steps) {
      worths.push({ amount: returnAmount(now, pieces, payload.lines, step, refunded, kept), held });
    }
  }
  if (!worths.some((one) => one.held && one.amount === payload.amount)) {
    const { amount, held } = worths[0]!;
    throw refuse('wrongReturnAmount', {
      code: 'VALIDATION_FAILED',
      details: {
        field: held ? 'amount' : 'saving',
        issue: `expected ${held ? String(amount) : 'the saving its swap carries'}`,
      },
    });
  }
  return payload.amount;
}

/** "Retur barang": pieces back for money, by an owner or a Manajer within their refund limit. */
export const saleReturnedRule: Rule = async (op, ctx) => {
  const amount = await requireReturnable(op, ctx);
  if (!(await ctx.withinLimit(op.userId, MONEY_PERMISSION.refund, amount))) {
    throw refuse('returnOverLimit', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: MONEY_PERMISSION.refund, issue: `above the limit for ${amount}` },
    });
  }
};

/**
 * "Tukar barang": pieces back for other goods, by whoever sells. Their value only pays the new sale
 * (money rules.ts `exchangedFrom`), and handing any of it out as money is a refund. Jasa cannot be
 * handed back, so it is never swapped.
 */
export const saleExchangedRule: Rule = async (op, ctx) => {
  await requireReturnable(op, ctx);
  const { db } = ctx;
  const { exchangeTo, lines } = payloadOf<SaleExchangedPayload>(op);
  const services = await serviceItemIds(
    db,
    op.tenantId,
    lines.map((line) => line.itemId),
  );
  if (services.size > 0) {
    throw refuse('notReturnable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'lines', entityId: [...services][0]! },
    });
  }
  // One exchange a new sale, and never one already rung up.
  const [sale, exchange] = await Promise.all([
    db
      .selectFrom('salesSales')
      .select('id')
      .where('id', '=', exchangeTo)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirst(),
    db
      .selectFrom('salesReturns')
      .select('id')
      .where('exchangeSaleId', '=', exchangeTo)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirst(),
  ]);
  if (sale !== undefined || exchange !== undefined) {
    throw refuse('returnRecordedTwice', {
      code: 'VALIDATION_FAILED',
      details: { entityType: SALES_RETURN_ENTITY, entityId: op.entityId },
    });
  }
};

/**
 * Stock leaves for a sale as the sale lists it: this item, in this quantity, sold by the same
 * person. Wired into inventory's outside sinks at the composition root.
 */
export const saleStockSink: StockSourceTarget = {
  async check(input) {
    const db = input.db as Kysely<SalesDatabase>;
    const sale = await requireSale(db, input.op, input.sourceId);
    const line = await db
      .selectFrom('salesSaleLines')
      .select('qty')
      .where('saleId', '=', input.sourceId)
      .where('tenantId', '=', input.op.tenantId)
      .where('itemId', '=', input.itemId)
      .executeTakeFirst();
    if (line === undefined || Number(line.qty) !== input.qty || sale.soldBy !== input.op.userId) {
      throw refuse('notOnSale', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', entityId: input.itemId },
      });
    }
    return { label: sale.saleNumber };
  },
  /**
   * Pieces come back from a sale that was cancelled (all of its line) or returned (what its returns
   * list): never more than that, counting the pieces already back.
   */
  async checkBack(input) {
    const db = input.db as Kysely<SalesDatabase>;
    const sale = await requireSale(db, input.op, input.sourceId);
    const line = await db
      .selectFrom('salesSaleLines')
      .select('qty')
      .where('saleId', '=', input.sourceId)
      .where('tenantId', '=', input.op.tenantId)
      .where('itemId', '=', input.itemId)
      .executeTakeFirst();
    if (line === undefined) {
      throw refuse('notOnSale', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', entityId: input.itemId },
      });
    }
    const allowed =
      sale.cancelledAt !== null
        ? Number(line.qty)
        : ((await returnedFrom(db, input.op, input.sourceId)).pieces.get(input.itemId) ?? 0);
    if (allowed === 0) {
      throw refuse('notCancelled', {
        code: 'VALIDATION_FAILED',
        details: { entityType: SALES_SALE_ENTITY, entityId: input.sourceId },
      });
    }
    const back = await (db as unknown as Kysely<InventoryDatabase>)
      .selectFrom('inventoryMovements')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('qty'), eb.lit(0)).as('qty'))
      .where('tenantId', '=', input.op.tenantId)
      .where('useId', '=', input.sourceId)
      .where('itemId', '=', input.itemId)
      .where('kind', '=', 'sold')
      .where('qty', '>', 0)
      .executeTakeFirstOrThrow();
    if (Number(back.qty) + input.qty > allowed) {
      throw refuse('notOnSale', {
        code: 'VALIDATION_FAILED',
        details: { field: 'qty', entityId: input.itemId },
      });
    }
    return { label: sale.saleNumber };
  },
};

/**
 * A Jasa line taken back stands in its cancel's or return's unit: a service on the sale, no more of
 * it than the cancel (all of it) or the returns so far take back.
 */
export const serviceTakenBackRule: Rule = async (op, { db }) => {
  const { itemId, qty } = op.payload as { readonly itemId: string; readonly qty: number };
  const sale = await requireSale(db, op, op.entityId);
  const line = await db
    .selectFrom('salesSaleLines')
    .select('qty')
    .where('saleId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('itemId', '=', itemId)
    .executeTakeFirst();
  const allowed =
    line === undefined || !(await serviceItemIds(db, op.tenantId, [itemId])).has(itemId)
      ? 0
      : sale.cancelledAt !== null
        ? Number(line.qty)
        : ((await returnedFrom(db, op, op.entityId)).pieces.get(itemId) ?? 0);
  if (qty > allowed) {
    throw refuse('notOnSale', {
      code: 'VALIDATION_FAILED',
      details: { field: 'qty', entityId: itemId },
    });
  }
};

/** The op's entity is an item category of this business. */
async function requireItemCategory(db: Db, op: SignedOperation): Promise<void> {
  const category = await db
    .selectFrom('inventoryCategories')
    .select('id')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (category === undefined) {
    throw refuse('itemCategoryNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { field: 'categoryId', entityId: op.entityId },
    });
  }
}

/** A warranty is set on an item category of this business. */
export const warrantySetRule: Rule = (op, { db }) => requireItemCategory(db, op);

/** A buyer's words are learned only for an item of the business. */
export const orderWordLearnedRule: Rule = async (op, ctx) => {
  const { itemId } = op.payload as OrderWordLearnedPayload;
  const item = await ctx.db
    .selectFrom('inventoryItems')
    .select('id')
    .where('id', '=', itemId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (item === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { field: 'itemId', entityId: itemId },
    });
  }
};

/** Pieces of one item a sale's customer still holds: sold, less what came back. */
async function heldPieces(db: Db, op: SignedOperation, saleId: string, itemId: string) {
  const line = await db
    .selectFrom('salesSaleLines')
    .select('qty')
    .where('saleId', '=', saleId)
    .where('tenantId', '=', op.tenantId)
    .where('itemId', '=', itemId)
    .executeTakeFirst();
  if (line === undefined) return 0;
  const returned = (await returnedFrom(db, op, saleId)).pieces.get(itemId) ?? 0;
  return Number(line.qty) - returned;
}

/**
 * The warranty days of the item's category in force when it sold: 0 when it has none (no
 * category, or none set then).
 */
async function warrantyDaysOf(
  db: Db,
  tenantId: string,
  itemId: string,
  soldAt: number,
): Promise<number> {
  const item = await db
    .selectFrom('inventoryItems')
    .select('categoryId')
    .where('id', '=', itemId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  if (item?.categoryId == null) return 0;
  return (await warrantyDaysAt(db, tenantId, [item.categoryId], soldAt)).get(item.categoryId) ?? 0;
}

/**
 * "Klaim garansi": a settled sale, not cancelled, of this store; no more pieces than the customer
 * still holds; and within the warranty of the item's category, counted from the sale.
 */
export const warrantyClaimedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const payload = payloadOf<WarrantyClaimedPayload>(op);
  const twice = await db
    .selectFrom('salesWarrantyClaims')
    .select('id')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (twice !== undefined) {
    throw refuse('claimRecordedTwice', {
      code: 'VALIDATION_FAILED',
      details: { entityType: SALES_WARRANTY_CLAIM_ENTITY, entityId: op.entityId },
    });
  }
  const sale = await requireSale(db, op, payload.saleId);
  requireSaleStep(sale, 'claimWarranty', payload.saleId);
  if (payload.qty > (await heldPieces(db, op, payload.saleId, payload.itemId))) {
    throw refuse('notClaimable', {
      code: 'VALIDATION_FAILED',
      details: { field: 'qty', entityId: payload.itemId },
    });
  }
  const days = await warrantyDaysOf(db, op.tenantId, payload.itemId, Number(sale.soldAt));
  if (days === 0) {
    throw refuse('noWarranty', {
      code: 'VALIDATION_FAILED',
      details: { field: 'itemId', entityId: payload.itemId },
    });
  }
  if (!withinReturnDays(sale.soldAt, op.timestamp, days)) {
    throw refuse('pastWarranty', {
      code: 'VALIDATION_FAILED',
      details: { field: 'itemId', issue: `${days} days` },
    });
  }
};

/**
 * A warranty swap's stock move, filed under its claim (stock to Rusak), for exactly what the claim
 * says, by whoever made it. Wired into inventory's outside sinks at the composition root.
 */
async function claimLabel(input: Parameters<StockSourceTarget['check']>[0]): Promise<string> {
  const db = input.db as Kysely<SalesDatabase>;
  const claim = await db
    .selectFrom('salesWarrantyClaims')
    .innerJoin('salesSales', (join) =>
      join
        .onRef('salesSales.id', '=', 'salesWarrantyClaims.saleId')
        .onRef('salesSales.tenantId', '=', 'salesWarrantyClaims.tenantId'),
    )
    .select([
      'salesWarrantyClaims.itemId',
      'salesWarrantyClaims.qty',
      'salesWarrantyClaims.claimedBy',
      'salesSales.saleNumber',
    ])
    .where('salesWarrantyClaims.id', '=', input.sourceId)
    .where('salesWarrantyClaims.tenantId', '=', input.op.tenantId)
    .where('salesWarrantyClaims.storeId', '=', input.op.storeId ?? '')
    .executeTakeFirst();
  if (
    claim === undefined ||
    claim.itemId !== input.itemId ||
    Number(claim.qty) !== input.qty ||
    claim.claimedBy !== input.op.userId
  ) {
    throw refuse('notThisClaim', {
      code: 'VALIDATION_FAILED',
      details: { entityType: SALES_WARRANTY_CLAIM_ENTITY, entityId: input.sourceId },
    });
  }
  return claim.saleNumber;
}

export const warrantyStockSink: StockSourceTarget = {
  async check(input) {
    return { label: await claimLabel(input) };
  },
};
