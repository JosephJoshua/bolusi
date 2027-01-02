// The `sales` projection appliers and table manifests. The category list is one entity, the
// business, saved whole: a category left out of a save is archived, never deleted, so a customer's
// history still names it. A customer's category and bon limit are history, one row per change keyed
// by the op, and so is every sell price set, so a sale is judged at the prices of its own time.
// Appliers stay total: the rules refuse what must not be recorded.
import type { Insertable } from 'kysely';

import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import { canonicalJson } from '../shared/canonical-json.js';
import {
  DEFAULT_BON_DAYS,
  SALES_BILLING_ENTITY,
  SALES_CUSTOMER_ENTITY,
  SALES_CUSTOMER_KTP_ENTITY,
  SALES_SALE_ENTITY,
  SALES_RETURN_ENTITY,
  SALES_PRICE_CATEGORIES_ENTITY,
  SALES_PRICES_ENTITY,
  SALES_PRICE_RULE_ENTITY,
  SALES_STORE_PRICES_ENTITY,
  SALES_WARRANTY_CLAIM_ENTITY,
  SALES_ORDER_WORD_ENTITY,
  SALES_WARRANTY_ENTITY,
  SALES_CASH_ROUNDING_ENTITY,
  SALES_OPENING_ANSWER_ENTITY,
  SALES_PAKET_ENTITY,
  SALES_OPENING_BON_ENTITY,
  SALES_QUOTE_ENTITY,
  SALES_ORDER_LINK_ENTITY,
  SALES_EMPTIED_CART_ENTITY,
} from './constants.js';
import type {
  PaymentPromisedPayload,
  PriceCategoriesSetPayload,
  PricesSetPayload,
  PriceRulesSetPayload,
  CheckoutOpenedPayload,
  CheckoutOpenedPayloadV1,
  SaleRecordedPayload,
  SaleExchangedPayload,
  SaleReturnedPayload,
  StorePricesSetPayload,
  OrderWordLearnedPayload,
  WarrantyClaimedPayload,
  WarrantySetPayload,
  CashRoundingSetPayload,
  OpeningAnsweredPayload,
  OpeningBonRecordedPayload,
  QuoteCancelledPayload,
  QuoteDownPaidPayload,
  QuoteWrittenPayload,
  QuoteOrderedPayload,
  OrderLinkSetPayload,
  CustomerKtpRecordedPayload,
  CartEmptiedPayload,
} from './operations.js';
import type { BillingKind } from './billing-due.js';
import { orderWordKey } from './order-words.js';
import type { SalesDatabase, SalesQuotesTable } from './schema.js';

type Applier = ProjectionApplier<SalesDatabase>;

export const salesPriceCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    name: 'text',
    position: 'integer',
    bon_limit: 'integer',
    bon_days: 'integer',
    archived: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_PRICE_CATEGORIES_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const salesCustomerCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    category_id: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesCustomerBonLimitsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    bon_limit: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesCustomerKtpsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    nik: 'text',
    name: 'text',
    photo_json: 'text',
    recorded_by: 'text',
    recorded_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_KTP_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesBillingsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    kind: 'text',
    promised_on: 'integer',
    made_by: 'text',
    made_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_BILLING_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesCustomerKtpMarksTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    marked_by: 'text',
    marked_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesCategoryBonLimitsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    category_id: 'text',
    bon_limit: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id', 'category_id'],
  entityType: SALES_PRICE_CATEGORIES_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const salesPricesTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    item_id: 'text',
    category_id: 'text',
    price: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['tenant_id', 'item_id', 'category_id'],
  entityType: SALES_PRICES_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

export const salesStorePricesTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    store_id: 'text',
    item_id: 'text',
    category_id: 'text',
    price: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['tenant_id', 'store_id', 'item_id', 'category_id'],
  entityType: SALES_STORE_PRICES_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const salesPriceHistoryTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    category_id: 'text',
    price: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id', 'category_id'],
  entityType: SALES_PRICES_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

export const salesStorePriceHistoryTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    item_id: 'text',
    category_id: 'text',
    price: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id', 'item_id', 'category_id'],
  entityType: SALES_STORE_PRICES_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const salesSalesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    sale_number: 'text',
    customer_id: 'text',
    category_id: 'text',
    total: 'integer',
    discount: 'integer',
    bon: 'integer',
    rounding: 'integer',
    discount_reason: 'text',
    pieces: 'integer',
    sold_by: 'text',
    sold_at: 'integer',
    settled_by: 'text',
    settled_at: 'integer',
    order_id: 'text',
    cashier_id: 'text',
  },
  primaryKey: ['id'],
  entityType: SALES_SALE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesSaleLinesTable: ProjectionTableManifest = {
  columns: {
    sale_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    position: 'integer',
    item_id: 'text',
    name: 'text',
    qty: 'integer',
    unit_price: 'integer',
  },
  primaryKey: ['sale_id', 'item_id'],
  entityType: SALES_SALE_ENTITY,
  entityIdColumn: 'sale_id',
  projectionVersion: 1,
};

export const salesSalePaketsTable: ProjectionTableManifest = {
  columns: {
    sale_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    position: 'integer',
    paket_id: 'text',
    name: 'text',
    count: 'integer',
    saving: 'integer',
  },
  primaryKey: ['sale_id', 'position'],
  entityType: SALES_SALE_ENTITY,
  entityIdColumn: 'sale_id',
  projectionVersion: 1,
};

export const salesOpeningBonsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    amount: 'integer',
    due_on: 'integer',
    note: 'text',
    recorded_by: 'text',
    recorded_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
    void_reason: 'text',
  },
  primaryKey: ['id'],
  entityType: SALES_OPENING_BON_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesOpeningAnswersTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    none: 'integer',
    answered_by: 'text',
    answered_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_OPENING_ANSWER_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const salesPaketVersionsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    paket_id: 'text',
    name: 'text',
    items: 'text',
    price: 'integer',
    archived: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_PAKET_ENTITY,
  entityIdColumn: 'paket_id',
  projectionVersion: 1,
};

export const salesReturnsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    sale_id: 'text',
    amount: 'integer',
    reason: 'text',
    returned_by: 'text',
    returned_at: 'integer',
    exchange_sale_id: 'text',
    kept: 'text',
    swapSaving: 'text',
  },
  primaryKey: ['id'],
  entityType: SALES_RETURN_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesReturnLinesTable: ProjectionTableManifest = {
  columns: {
    return_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    sale_id: 'text',
    item_id: 'text',
    qty: 'integer',
    damaged: 'integer',
  },
  primaryKey: ['return_id', 'item_id'],
  entityType: SALES_RETURN_ENTITY,
  entityIdColumn: 'return_id',
  projectionVersion: 1,
};

export const salesPriceRulesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    item_category_id: 'text',
    category_id: 'text',
    percent: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id', 'category_id'],
  entityType: SALES_PRICE_RULE_ENTITY,
  entityIdColumn: 'item_category_id',
  projectionVersion: 1,
};

export const salesWarrantiesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    category_id: 'text',
    days: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_WARRANTY_ENTITY,
  entityIdColumn: 'category_id',
  projectionVersion: 1,
};

export const salesCashRoundingTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    step: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CASH_ROUNDING_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const salesWarrantyClaimsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    sale_id: 'text',
    item_id: 'text',
    qty: 'integer',
    reason: 'text',
    claimed_by: 'text',
    claimed_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_WARRANTY_CLAIM_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesOrderWordsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    customer_id: 'text',
    said: 'text',
    item_id: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_ORDER_WORD_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesCheckoutsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    sale_number: 'text',
    total: 'integer',
    customer_id: 'text',
    cart_json: 'text',
    opened_by: 'text',
    opened_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_SALE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 2,
};

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

/** Customer and store price ops are store-scoped, so the store is always stamped. */
function storeOf(op: ProjectionOperation): string {
  return op.storeId ?? '';
}

export const priceCategoriesSetApplier: Applier = async (db, op) => {
  const { umum, others } = payloadOf<PriceCategoriesSetPayload>(op);
  const existing = new Set(
    (
      await db
        .selectFrom('salesPriceCategories')
        .select('id')
        .where('tenantId', '=', op.tenantId)
        .execute()
    ).map((row) => row.id),
  );
  // Umum carries the business's id and leads the list; the rest follow in the order given.
  const listed = [{ ...umum, id: op.tenantId }, ...others];
  for (const [position, category] of listed.entries()) {
    const columns = {
      name: category.name,
      position,
      bonLimit: category.bonLimit,
      bonDays: category.bonDays ?? DEFAULT_BON_DAYS,
      archived: 0,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    };
    await db
      .insertInto('salesCategoryBonLimits')
      .values({
        id: op.id,
        tenantId: op.tenantId,
        categoryId: category.id,
        bonLimit: category.bonLimit,
        setBy: op.userId,
        setAt: op.timestamp,
      })
      .execute();
    if (existing.has(category.id)) {
      await db
        .updateTable('salesPriceCategories')
        .set(columns)
        .where('id', '=', category.id)
        .where('tenantId', '=', op.tenantId)
        .execute();
    } else {
      await db
        .insertInto('salesPriceCategories')
        .values({ id: category.id, tenantId: op.tenantId, ...columns })
        .execute();
    }
  }
  const kept = new Set(listed.map((category) => category.id));
  const dropped = [...existing].filter((id) => !kept.has(id));
  if (dropped.length > 0) {
    await db
      .updateTable('salesPriceCategories')
      .set({ archived: 1, updatedBy: op.userId, updatedAt: op.timestamp })
      .where('tenantId', '=', op.tenantId)
      .where('id', 'in', dropped)
      .where('archived', '=', 0)
      .execute();
  }
};

export const customerCategorySetApplier: Applier = async (db, op) => {
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  await db
    .insertInto('salesCustomerCategories')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      categoryId,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const customerBonLimitSetApplier: Applier = async (db, op) => {
  const { bonLimit } = payloadOf<{ bonLimit: number | null }>(op);
  await db
    .insertInto('salesCustomerBonLimits')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      bonLimit,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const customerKtpRecordedApplier: Applier = async (db, op) => {
  const { nik, name, photo } = payloadOf<CustomerKtpRecordedPayload>(op);
  await db
    .insertInto('salesCustomerKtps')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      nik,
      name,
      photoJson: canonicalJson(photo),
      recordedBy: op.userId,
      recordedAt: op.timestamp,
    })
    .execute();
};

export const customerKtpMarkedApplier: Applier = async (db, op) => {
  await db
    .insertInto('salesCustomerKtpMarks')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      markedBy: op.userId,
      markedAt: op.timestamp,
    })
    .execute();
};

const billing =
  (kind: BillingKind, promisedOn: (op: ProjectionOperation) => number | null): Applier =>
  async (db, op) => {
    await db
      .insertInto('salesBillings')
      .values({
        id: op.id,
        tenantId: op.tenantId,
        storeId: storeOf(op),
        customerId: op.entityId,
        kind,
        promisedOn: promisedOn(op),
        madeBy: op.userId,
        madeAt: op.timestamp,
      })
      .execute();
  };

export const billSentApplier = billing('sent', () => null);
export const paymentPromisedApplier = billing(
  'promised',
  (op) => payloadOf<PaymentPromisedPayload>(op).promisedOn,
);

/**
 * The item's prices on the business's list: each one listed is set, or cleared when null, from the
 * op's time on. The price now is the latest in the history, whatever order the ops fold in.
 */
export const pricesSetApplier: Applier = async (db, op) => {
  const { prices } = payloadOf<PricesSetPayload>(op);
  for (const { categoryId, price } of prices) {
    await db
      .insertInto('salesPriceHistory')
      .values({
        id: op.id,
        tenantId: op.tenantId,
        itemId: op.entityId,
        categoryId,
        price,
        setBy: op.userId,
        setAt: op.timestamp,
      })
      .execute();
    const latest = await db
      .selectFrom('salesPriceHistory')
      .select(['price', 'setBy', 'setAt'])
      .where('tenantId', '=', op.tenantId)
      .where('itemId', '=', op.entityId)
      .where('categoryId', '=', categoryId)
      .orderBy('setAt', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    await db
      .deleteFrom('salesPrices')
      .where('tenantId', '=', op.tenantId)
      .where('itemId', '=', op.entityId)
      .where('categoryId', '=', categoryId)
      .execute();
    if (latest.price === null) continue;
    await db
      .insertInto('salesPrices')
      .values({
        tenantId: op.tenantId,
        itemId: op.entityId,
        categoryId,
        price: Number(latest.price),
        setBy: latest.setBy,
        setAt: Number(latest.setAt),
      })
      .execute();
  }
};

/** What each price category listed buys this item category's goods at, from the op's time on. */
export const priceRulesSetApplier: Applier = async (db, op) => {
  const { rules } = payloadOf<PriceRulesSetPayload>(op);
  await db
    .insertInto('salesPriceRules')
    .values(
      rules.map(({ categoryId, percent }) => ({
        id: op.id,
        tenantId: op.tenantId,
        itemCategoryId: op.entityId,
        categoryId,
        percent,
        setBy: op.userId,
        setAt: op.timestamp,
      })),
    )
    .execute();
};

/**
 * This store's own prices: each one listed is set, or back to the list's when null, from the op's
 * time on. The price now is the latest in the history, as for the list.
 */
export const storePricesSetApplier: Applier = async (db, op) => {
  const { prices } = payloadOf<StorePricesSetPayload>(op);
  const storeId = storeOf(op);
  // The rows live under the entity a re-fold clears; an op for another store's entity has none.
  if (op.entityId !== storeId) return;
  for (const { itemId, categoryId, price } of prices) {
    await db
      .insertInto('salesStorePriceHistory')
      .values({
        id: op.id,
        tenantId: op.tenantId,
        storeId,
        itemId,
        categoryId,
        price,
        setBy: op.userId,
        setAt: op.timestamp,
      })
      .execute();
    const latest = await db
      .selectFrom('salesStorePriceHistory')
      .select(['price', 'setBy', 'setAt'])
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', storeId)
      .where('itemId', '=', itemId)
      .where('categoryId', '=', categoryId)
      .orderBy('setAt', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    await db
      .deleteFrom('salesStorePrices')
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', storeId)
      .where('itemId', '=', itemId)
      .where('categoryId', '=', categoryId)
      .execute();
    if (latest.price === null) continue;
    await db
      .insertInto('salesStorePrices')
      .values({
        tenantId: op.tenantId,
        storeId,
        itemId,
        categoryId,
        price: Number(latest.price),
        setBy: latest.setBy,
        setAt: Number(latest.setAt),
      })
      .execute();
  }
};

/**
 * A cart opened for a QR payment, or opened again as it changed: one row a cart, its number kept,
 * its customer, goods and discount as last opened (none from an app before they were kept).
 */
/** What a checkout keeps of its cart; a quote only when it came from one, as carts before quotes. */
export function checkoutCartOf(cart: {
  readonly lines: CheckoutOpenedPayload['lines'];
  readonly discount: CheckoutOpenedPayload['discount'];
  readonly quoteId?: string | null | undefined;
}): Omit<typeof cart, 'quoteId'> & { readonly quoteId?: string } {
  return {
    lines: cart.lines,
    discount: cart.discount,
    ...(cart.quoteId == null ? {} : { quoteId: cart.quoteId }),
  };
}

export const checkoutOpenedApplier: Applier = async (db, op) => {
  const payload = payloadOf<CheckoutOpenedPayload | CheckoutOpenedPayloadV1>(op);
  const cart =
    'lines' in payload
      ? {
          customerId: payload.customerId,
          cartJson: canonicalJson(checkoutCartOf(payload)),
        }
      : { customerId: null, cartJson: null };
  await db
    .insertInto('salesCheckouts')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      saleNumber: payload.saleNumber,
      total: payload.total,
      ...cart,
      openedBy: op.userId,
      openedAt: op.timestamp,
    })
    .onConflict((oc) =>
      oc.column('id').doUpdateSet({
        total: payload.total,
        ...cart,
        openedAt: op.timestamp,
      }),
    )
    .execute();
};

/** A sale as it was rung up: its head and each item at the price it sold for. */
export const saleRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<SaleRecordedPayload>(op);
  const storeId = storeOf(op);
  await db
    .insertInto('salesSales')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId,
      saleNumber: payload.saleNumber,
      customerId: payload.customerId,
      categoryId: payload.categoryId,
      total: payload.total,
      discount: payload.discount?.amount ?? 0,
      bon: payload.bon ?? 0,
      // An op from before rounding carries none.
      rounding: payload.rounding ?? 0,
      discountReason: payload.discount?.reason ?? null,
      pieces: payload.lines.reduce((sum, line) => sum + line.qty, 0),
      // An op from before orders carries neither.
      soldBy: payload.servedBy ?? op.userId,
      soldAt: op.timestamp,
      settledBy: null,
      settledAt: null,
      // An op from before quotes carries none.
      quoteId: payload.quoteId ?? null,
      orderId: payload.orderId ?? null,
      cashierId: payload.servedBy == null || payload.servedBy === op.userId ? null : op.userId,
    })
    .execute();
  await db
    .insertInto('salesSaleLines')
    .values(
      payload.lines.map((line, position) => ({
        saleId: op.entityId,
        tenantId: op.tenantId,
        storeId,
        position,
        itemId: line.itemId,
        name: line.name,
        qty: line.qty,
        unitPrice: line.unitPrice,
      })),
    )
    .execute();
  // An op from before pakets carries none.
  const pakets = payload.pakets ?? [];
  if (pakets.length > 0) {
    await db
      .insertInto('salesSalePakets')
      .values(
        pakets.map((paket, position) => ({
          saleId: op.entityId,
          tenantId: op.tenantId,
          storeId,
          position,
          paketId: paket.paketId,
          name: paket.name,
          count: paket.count,
          saving: paket.saving,
        })),
      )
      .execute();
  }
};

/**
 * The sale is paid in full. It is stamped after the sale it names (core `commandTimestamp`), so it
 * always folds onto the sale's row.
 */
export const saleSettledApplier: Applier = async (db, op) => {
  await db
    .updateTable('salesSales')
    .set({ settledBy: op.userId, settledAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/**
 * "Retur barang" and "Tukar barang": who took which pieces back, when, why and for how much, and
 * the sale of the goods taken instead when they were swapped.
 */
export const saleReturnedApplier: Applier = async (db, op) => {
  const payload = op.payload as unknown as SaleReturnedPayload &
    Partial<Pick<SaleExchangedPayload, 'exchangeTo' | 'kept' | 'saving'>>;
  const store = storeOf(op);
  await db
    .insertInto('salesReturns')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: store,
      saleId: payload.saleId,
      amount: payload.amount,
      reason: payload.reason,
      returnedBy: op.userId,
      returnedAt: op.timestamp,
      exchangeSaleId: payload.exchangeTo ?? null,
      kept: payload.kept === undefined ? null : canonicalJson(payload.kept),
      swapSaving: payload.saving === undefined ? null : canonicalJson(payload.saving),
    })
    .execute();
  await db
    .insertInto('salesReturnLines')
    .values(
      payload.lines.map((line) => ({
        returnId: op.entityId,
        tenantId: op.tenantId,
        storeId: store,
        saleId: payload.saleId,
        itemId: line.itemId,
        qty: line.qty,
        damaged: line.damaged ? 1 : 0,
      })),
    )
    .execute();
};

/** A Jasa line taken back moves nothing: its share comes off the sale in Kas, its return lines say which. */
export const serviceTakenBackApplier: Applier = () => Promise.resolve();

export const saleCancelledApplier: Applier = async (db, op) => {
  const { reason } = op.payload as { reason: string };
  await db
    .updateTable('salesSales')
    .set({ cancelledBy: op.userId, cancelledAt: op.timestamp, cancelReason: reason })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/**
 * A category's warranty days, the latest set winning however late an op folds in: 0 is none, kept
 * as a row so an older op folded after it cannot bring an earlier warranty back.
 */
export const warrantySetApplier: Applier = async (db, op) => {
  const { days } = payloadOf<WarrantySetPayload>(op);
  await db
    .insertInto('salesWarranties')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      categoryId: op.entityId,
      days: days ?? 0,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

/** "Pembulatan tunai": a store's step from now on, kept beside the earlier ones. */
export const cashRoundingSetApplier: Applier = async (db, op) => {
  const { step } = payloadOf<CashRoundingSetPayload>(op);
  await db
    .insertInto('salesCashRounding')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      step,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

/** "Klaim garansi": which piece of which sale was swapped, by whom and why. */
/** "Isi dari pesan": one more match of a buyer's words, kept beside the earlier ones. */
export const orderWordLearnedApplier: Applier = async (db, op) => {
  const payload = payloadOf<OrderWordLearnedPayload>(op);
  await db
    .insertInto('salesOrderWords')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      customerId: payload.customerId,
      said: orderWordKey(payload.said),
      itemId: payload.itemId,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const warrantyClaimedApplier: Applier = async (db, op) => {
  const payload = payloadOf<WarrantyClaimedPayload>(op);
  await db
    .insertInto('salesWarrantyClaims')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      saleId: payload.saleId,
      itemId: payload.itemId,
      qty: payload.qty,
      reason: payload.reason,
      claimedBy: op.userId,
      claimedAt: op.timestamp,
    })
    .execute();
};

export const openingBonRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<OpeningBonRecordedPayload>(op);
  await db
    .insertInto('salesOpeningBons')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: payload.customerId,
      amount: payload.amount,
      dueOn: payload.dueOn,
      note: payload.note,
      recordedBy: op.userId,
      recordedAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .execute();
};

export const openingBonVoidedApplier: Applier = async (db, op) => {
  const { reason } = payloadOf<{ reason: string }>(op);
  await db
    .updateTable('salesOpeningBons')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: reason })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/** Every answer is kept, so who said it stays known; the latest one stands. */
export const openingAnsweredApplier: Applier = async (db, op) => {
  const { none } = payloadOf<OpeningAnsweredPayload>(op);
  await db
    .insertInto('salesOpeningAnswers')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.entityId,
      none: none ? 1 : 0,
      answeredBy: op.userId,
      answeredAt: op.timestamp,
    })
    .execute();
};

export const salesQuotesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    quote_number: 'text',
    customer_id: 'text',
    category_id: 'text',
    origin: 'text',
    total: 'integer',
    discount: 'integer',
    discount_reason: 'text',
    pakets_json: 'text',
    valid_until: 'integer',
    note: 'text',
    delivery: 'text',
    written_by: 'text',
    written_at: 'integer',
    agreed_at: 'integer',
    cancelled_by: 'text',
    cancelled_at: 'integer',
    cancel_reason: 'text',
  },
  primaryKey: ['id'],
  entityType: SALES_QUOTE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const salesQuoteLinesTable: ProjectionTableManifest = {
  columns: {
    quote_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    position: 'integer',
    item_id: 'text',
    name: 'text',
    qty: 'integer',
    unit_price: 'integer',
  },
  primaryKey: ['quote_id', 'position'],
  entityType: SALES_QUOTE_ENTITY,
  entityIdColumn: 'quote_id',
  projectionVersion: 1,
};

export const salesQuoteDownPaymentsTable: ProjectionTableManifest = {
  columns: {
    entry_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    quote_id: 'text',
  },
  primaryKey: ['entry_id'],
  entityType: SALES_QUOTE_ENTITY,
  entityIdColumn: 'quote_id',
  projectionVersion: 1,
};

export const salesOrderLinksTable: ProjectionTableManifest = {
  columns: {
    customer_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    code: 'text',
    nonce: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['customer_id', 'store_id'],
  entityType: SALES_ORDER_LINK_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

/** A quote written: its head and its lines in order. */
export const quoteWrittenApplier: Applier = async (db, op) => {
  const payload = payloadOf<QuoteWrittenPayload>(op);
  await putQuote(db, op, {
    head: {
      quoteNumber: payload.quoteNumber,
      customerId: payload.customerId,
      categoryId: payload.categoryId,
      total: payload.total,
      discount: payload.discount?.amount ?? 0,
      discountReason: payload.discount?.reason ?? null,
      paketsJson: canonicalJson(payload.pakets),
      validUntil: payload.validUntil,
      note: payload.note,
      origin: 'store',
      delivery: null,
    },
    lines: payload.lines,
  });
};

/** A reseller's order from their link: a quote with nothing off, how they get it, and their note. */
export const quoteOrderedApplier: Applier = async (db, op) => {
  const payload = payloadOf<QuoteOrderedPayload>(op);
  await putQuote(db, op, {
    head: {
      quoteNumber: payload.quoteNumber,
      customerId: payload.customerId,
      categoryId: payload.categoryId,
      total: payload.total,
      discount: 0,
      discountReason: null,
      paketsJson: canonicalJson([]),
      validUntil: payload.validUntil,
      note: payload.note,
      origin: 'link',
      delivery: payload.delivery,
    },
    lines: payload.lines,
  });
};

/** A quote's head and its lines in order, as its op wrote them. */
async function putQuote(
  db: Parameters<Applier>[0],
  op: Parameters<Applier>[1],
  quote: {
    readonly head: Omit<
      Insertable<SalesQuotesTable>,
      | 'id'
      | 'tenantId'
      | 'storeId'
      | 'writtenBy'
      | 'writtenAt'
      | 'agreedAt'
      | 'cancelledBy'
      | 'cancelledAt'
      | 'cancelReason'
    >;
    readonly lines: readonly {
      readonly itemId: string;
      readonly name: string;
      readonly qty: number;
      readonly unitPrice: number;
    }[];
  },
): Promise<void> {
  const storeId = storeOf(op);
  const existing = await db
    .selectFrom('salesQuotes')
    .select('id')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (existing === undefined) {
    await db
      .insertInto('salesQuotes')
      .values({
        id: op.entityId,
        tenantId: op.tenantId,
        storeId,
        ...quote.head,
        writtenBy: op.userId,
        writtenAt: op.timestamp,
        agreedAt: null,
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
      })
      .execute();
  } else {
    // Applied again: what later ops recorded on it (agreed, withdrawn) stays.
    await db
      .updateTable('salesQuotes')
      .set(quote.head)
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .execute();
    await db
      .deleteFrom('salesQuoteLines')
      .where('quoteId', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .execute();
  }
  await db
    .insertInto('salesQuoteLines')
    .values(
      quote.lines.map((line, position) => ({
        quoteId: op.entityId,
        tenantId: op.tenantId,
        storeId,
        position,
        itemId: line.itemId,
        name: line.name,
        qty: line.qty,
        unitPrice: line.unitPrice,
      })),
    )
    .execute();
}

/** "Setuju" from the buyer's link. */
export const quoteAgreedApplier: Applier = async (db, op) => {
  await db
    .updateTable('salesQuotes')
    .set({ agreedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/** "Link pesanan" made, replaced or turned off: the customer's one link in this store. */
export const orderLinkSetApplier: Applier = async (db, op) => {
  const { nonce, code } = payloadOf<OrderLinkSetPayload>(op);
  const storeId = storeOf(op);
  await db
    .deleteFrom('salesOrderLinks')
    .where('customerId', '=', op.entityId)
    .where('storeId', '=', storeId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  await db
    .insertInto('salesOrderLinks')
    .values({
      customerId: op.entityId,
      tenantId: op.tenantId,
      storeId,
      code,
      nonce,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const quoteCancelledApplier: Applier = async (db, op) => {
  const { reason } = payloadOf<QuoteCancelledPayload>(op);
  await db
    .updateTable('salesQuotes')
    .set({ cancelledBy: op.userId, cancelledAt: op.timestamp, cancelReason: reason })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/** "Terima DP": which of the buyer's deposit payments were left for this quote. */
export const quoteDownPaidApplier: Applier = async (db, op) => {
  const { entryIds } = payloadOf<QuoteDownPaidPayload>(op);
  await db
    .insertInto('salesQuoteDownPayments')
    .values(
      entryIds.map((entryId) => ({
        entryId,
        tenantId: op.tenantId,
        storeId: storeOf(op),
        quoteId: op.entityId,
      })),
    )
    .onConflict((oc) => oc.column('entryId').doNothing())
    .execute();
};

export const salesEmptiedCartsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    lines: 'text',
    total: 'integer',
    emptied_by: 'text',
    emptied_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_EMPTIED_CART_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/**
 * A cart emptied before it was paid, with what its items came to before any paket or discount; null
 * when one had no price.
 */
export const cartEmptiedApplier: Applier = async (db, op) => {
  const { lines } = payloadOf<CartEmptiedPayload>(op);
  await db
    .insertInto('salesEmptiedCarts')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      lines: canonicalJson(lines),
      total: lines.reduce<number | null>(
        (sum, line) =>
          sum === null || line.unitPrice === null ? null : sum + line.qty * line.unitPrice,
        0,
      ),
      emptiedBy: op.userId,
      emptiedAt: op.timestamp,
    })
    .execute();
};
