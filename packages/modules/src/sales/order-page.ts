// A reseller's order page, as the server reads and writes it for their link (order-link.ts):
//
// - `readOrderPage`: the store's goods this customer can order, at their category's prices now,
//   Tersedia or Habis (never how many), and their penawaran: the store's waiting for "Setuju",
//   their own orders waiting for the store, and what came of either in the last days.
// - `linkOrderWrite`: "Kirim pesanan" checked against the records now and made into the payload of
//   a `sales.quote_ordered` op the server signs for them, or why not.
// - `quoteAgreeWrite`: whether "Setuju" on a quote may be recorded for this link.
//
// Prices, stock and offering are judged here again, whatever the page showed: the page is a
// stranger's browser. The op's own rule then judges the write as any other quote.
import { sql, type Kysely } from 'kysely';

import type { QueryContext } from '@bolusi/core';
import {
  type OrderRefusal,
  type OrderQuoteStep,
  type PublicOrderPage,
  type PublicOrderRequest,
} from '@bolusi/schemas';

import { stockAllHere, stockHere } from '../inventory/queries.js';
import { serviceItemIds } from '../inventory/service-items.js';
import type { RepairDatabase } from '../repair/schema.js';
import { deviceCode, deviceCounter } from '../shared/device-code.js';
import { sameCustomerSql } from '../shared/same-customer.js';
import { DAY_MS, LINK_ORDER_DAYS, QUOTE_NUMBER_PREFIX } from './constants.js';
import type { QuoteOrderedPayload } from './operations.js';
import { loadPrices, sellPrice } from './pricing.js';
import { quoteStatus } from './machine.js';
import { customerCategoryAt } from './bon-limit.js';
import type { SalesDatabase } from './schema.js';

type Db = Kysely<SalesDatabase & Pick<RepairDatabase, 'repairStorePrintSettings'>>;

/** Whose page it is: what the link's code resolved to. */
export interface OrderPageLink {
  readonly tenantId: string;
  readonly storeId: string;
  readonly customerId: string;
}

/** How long a penawaran that became a sale, or was withdrawn or ran out, stays on the page. */
export const ORDER_PAGE_DONE_DAYS = 7;

/** The most penawaran the page lists. */
const QUOTES_SHOWN = 30;

function readContext(db: Db, link: OrderPageLink): QueryContext<SalesDatabase> {
  return {
    db: db as unknown as QueryContext<SalesDatabase>['db'],
    tenantId: link.tenantId,
    storeId: link.storeId,
    userId: '',
    hasPermission: () => false,
    paidElsewhere: () => Promise.resolve(null),
    limitOf: () => 0,
    rolesHeld: () => [],
  };
}

/** The customer of the link, or null once they are gone from the store. */
/** The link's customer while the store keeps this record: one joined into another has no page of its own. */
async function customerOf(
  db: Db,
  link: OrderPageLink,
): Promise<{ readonly name: string } | undefined> {
  return db
    .selectFrom('repairCustomers')
    .select('name')
    .where('id', '=', link.customerId)
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .where('joinedInto', 'is', null)
    .executeTakeFirst();
}

/** Goods this customer may order here: listed, not Jasa, with a price for them. */
async function offered(
  db: Db,
  link: OrderPageLink,
  itemIds: readonly string[],
  now: number,
): Promise<{
  readonly categoryId: string;
  readonly items: ReadonlyMap<
    string,
    { readonly name: string; readonly group: string | null; readonly price: number }
  >;
}> {
  const categoryId = await customerCategoryAt(db as never, link, link.customerId, now);
  if (itemIds.length === 0) return { categoryId, items: new Map() };
  const [rows, jasa, prices] = await Promise.all([
    db
      .selectFrom('inventoryItems as i')
      .leftJoin('inventoryCategories as c', 'c.id', 'i.categoryId')
      .select(['i.id', 'i.name', 'c.name as group'])
      .where('i.tenantId', '=', link.tenantId)
      .where('i.id', 'in', [...itemIds])
      .where('i.archived', '=', 0)
      .execute(),
    serviceItemIds(db, link.tenantId, itemIds),
    loadPrices(db as never, link, itemIds),
  ]);
  const items = new Map<
    string,
    { readonly name: string; readonly group: string | null; readonly price: number }
  >();
  for (const row of rows) {
    if (jasa.has(row.id)) continue;
    const price = sellPrice(prices, row.id, categoryId, link.tenantId);
    if (price === null || price <= 0) continue;
    items.set(row.id, { name: row.name, group: row.group ?? null, price });
  }
  return { categoryId, items };
}

/** The customer's page, or null when the link's customer is no longer in the store. */
export async function readOrderPage(
  db: Db,
  link: OrderPageLink,
  storeName: string,
  now: number,
): Promise<PublicOrderPage | null> {
  const customer = await customerOf(db, link);
  if (customer === undefined) return null;
  // Only goods this store ever held: the business's whole list would bury them in "Habis".
  const stock = await stockAllHere(readContext(db, link));
  const [{ items }, settings, quotes] = await Promise.all([
    offered(db, link, [...stock.keys()], now),
    db
      .selectFrom('repairStorePrintSettings')
      .select(['name', 'address', 'phone'])
      .where('storeId', '=', link.storeId)
      .executeTakeFirst(),
    pageQuotes(db, link, now),
  ]);
  return {
    store: {
      name: settings?.name ?? storeName,
      address: settings?.address ?? '',
      phone: settings?.phone ?? '',
    },
    customerName: customer.name,
    items: [...items]
      .map(([id, item]) => ({ id, ...item, available: (stock.get(id) ?? 0) > 0 }))
      .sort(
        (a, b) =>
          (a.group ?? '￿').localeCompare(b.group ?? '￿', 'id') ||
          a.name.localeCompare(b.name, 'id'),
      ),
    quotes,
  };
}

async function pageQuotes(
  db: Db,
  link: OrderPageLink,
  now: number,
): Promise<PublicOrderPage['quotes']> {
  const since = now - ORDER_PAGE_DONE_DAYS * DAY_MS;
  const heads = await db
    .selectFrom('salesQuotes')
    .select([
      'id',
      'quoteNumber',
      'origin',
      'writtenAt',
      'validUntil',
      'total',
      'discount',
      'delivery',
      'note',
      'agreedAt',
      'cancelledAt',
    ])
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    // A quote written under a record joined into theirs since is theirs too.
    .where(sameCustomerSql('customerId', sql.val(link.customerId)))
    .where('validUntil', '>=', since)
    .orderBy('writtenAt', 'desc')
    .orderBy('id', 'desc')
    .limit(QUOTES_SHOWN)
    .execute();
  if (heads.length === 0) return [];
  const ids = heads.map((head) => head.id);
  const [lines, sales] = await Promise.all([
    db
      .selectFrom('salesQuoteLines')
      .select(['quoteId', 'name', 'qty', 'unitPrice'])
      .where('tenantId', '=', link.tenantId)
      .where('quoteId', 'in', ids)
      .orderBy('quoteId')
      .orderBy('position')
      .execute(),
    db
      .selectFrom('salesSales')
      .select(['quoteId', 'soldAt'])
      .where('tenantId', '=', link.tenantId)
      .where('storeId', '=', link.storeId)
      .where('quoteId', 'in', ids)
      .where('cancelledAt', 'is', null)
      .execute(),
  ]);
  const soldAt = new Map<string, number>();
  for (const sale of sales) {
    if (sale.quoteId === null) continue;
    const at = Number(sale.soldAt);
    soldAt.set(sale.quoteId, Math.min(at, soldAt.get(sale.quoteId) ?? at));
  }
  const out: PublicOrderPage['quotes'][number][] = [];
  for (const head of heads) {
    const sold = soldAt.get(head.id);
    const cancelledAt = head.cancelledAt === null ? null : Number(head.cancelledAt);
    const validUntil = Number(head.validUntil);
    const fromLink = head.origin === 'link';
    const status = quoteStatus(
      {
        validUntil,
        agreedAt: head.agreedAt === null ? null : Number(head.agreedAt),
        cancelledAt,
        saleNumber: sold === undefined ? null : head.id,
      },
      now,
    );
    // A sale or a cancel the buyer saw before this visit is not shown again.
    if (status === 'sold' && sold !== undefined && sold < since) continue;
    if (status === 'cancelled' && cancelledAt !== null && cancelledAt < since) continue;
    const step: OrderQuoteStep =
      status === 'sold'
        ? 'done'
        : status === 'cancelled' || status === 'expired'
          ? 'cancelled'
          : fromLink
            ? 'sent'
            : status === 'agreed'
              ? 'agreed'
              : 'needsYou';
    out.push({
      id: head.id,
      number: head.quoteNumber,
      fromLink,
      step,
      writtenAt: Number(head.writtenAt),
      validUntil,
      total: Number(head.total),
      discount: Number(head.discount),
      delivery: head.delivery === 'pickup' || head.delivery === 'delivery' ? head.delivery : null,
      note: head.note,
      lines: lines
        .filter((line) => line.quoteId === head.id)
        .map((line) => ({
          name: line.name,
          qty: Number(line.qty),
          unitPrice: Number(line.unitPrice),
        })),
    });
  }
  return out;
}

export type LinkOrderWrite =
  | { readonly kind: 'write'; readonly payload: QuoteOrderedPayload }
  | { readonly kind: 'missing' }
  | { readonly kind: 'refused'; readonly reason: OrderRefusal };

/**
 * "Kirim pesanan" as the server records it for the reseller: their goods at their prices now, under
 * the next number of the server's own device (`deviceId`), held `LINK_ORDER_DAYS` for the store.
 */
export async function linkOrderWrite(
  db: Db,
  link: OrderPageLink,
  request: PublicOrderRequest,
  at: { readonly now: number; readonly deviceId: string },
): Promise<LinkOrderWrite> {
  if ((await customerOf(db, link)) === undefined) return { kind: 'missing' };
  const itemIds = request.lines.map((line) => line.itemId);
  const { categoryId, items } = await offered(db, link, itemIds, at.now);
  if (itemIds.some((id) => !items.has(id))) return { kind: 'refused', reason: 'notOffered' };
  const stock = await stockHere(readContext(db, link), itemIds);
  if (itemIds.some((id) => (stock.get(id) ?? 0) <= 0)) {
    return { kind: 'refused', reason: 'soldOut' };
  }
  const lines = request.lines.map((line) => {
    const item = items.get(line.itemId)!;
    return { itemId: line.itemId, name: item.name, qty: line.qty, unitPrice: item.price };
  });
  const total = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (total !== request.total) return { kind: 'refused', reason: 'pricesChanged' };
  const note = request.note?.trim() ?? '';
  return {
    kind: 'write',
    payload: {
      quoteNumber: await nextServerQuoteNumber(db, link, at.deviceId),
      customerId: link.customerId,
      categoryId,
      lines,
      total,
      validUntil: at.now + LINK_ORDER_DAYS * DAY_MS,
      delivery: request.delivery,
      note: note === '' ? null : note,
    },
  };
}

/** The next `P-<code>-<counter>` of the server's own device in this store. */
async function nextServerQuoteNumber(
  db: Db,
  link: OrderPageLink,
  deviceId: string,
): Promise<string> {
  const prefix = `${QUOTE_NUMBER_PREFIX}${deviceCode(deviceId)}-`;
  const rows = await db
    .selectFrom('salesQuotes')
    .select('quoteNumber')
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .where('quoteNumber', 'like', `${prefix}%`)
    .execute();
  let highest = 0;
  for (const row of rows) {
    highest = Math.max(
      highest,
      deviceCounter(row.quoteNumber.slice(QUOTE_NUMBER_PREFIX.length)) ?? 0,
    );
  }
  return `${prefix}${String(highest + 1).padStart(4, '0')}`;
}

/** "Setuju" may be asked only on a quote of this link's customer in its store. */
export async function quoteOfLink(db: Db, link: OrderPageLink, quoteId: string): Promise<boolean> {
  if ((await customerOf(db, link)) === undefined) return false;
  const quote = await db
    .selectFrom('salesQuotes')
    .select('id')
    .where('id', '=', quoteId)
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .where(sameCustomerSql('customerId', sql.val(link.customerId)))
    .executeTakeFirst();
  return quote !== undefined;
}

/** The number of the order this link already recorded under `quoteId`, or null when it has not. */
export async function linkOrderNumber(
  db: Db,
  link: OrderPageLink,
  quoteId: string,
): Promise<string | null> {
  const quote = await db
    .selectFrom('salesQuotes')
    .select('quoteNumber')
    .where('id', '=', quoteId)
    .where('tenantId', '=', link.tenantId)
    .where('storeId', '=', link.storeId)
    .where('customerId', '=', link.customerId)
    .where('origin', '=', 'link')
    .executeTakeFirst();
  return quote?.quoteNumber ?? null;
}
