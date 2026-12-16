// "Penawaran": goods priced for a named customer before they buy (product-scope.md, "Pesanan").
// A quote holds its prices until its last day; a sale made from it by then may charge them and its
// discount (sales rules `quoteHeld`). A quote is never edited: a change is a new quote, and the
// old one is withdrawn ("Batalkan penawaran").
//
// - `quotes`: the store's quotes, newest first, each with what became of it.
// - `quote`: one quote with its lines, as the cart takes it to make the sale.
// - `nextQuoteNumber`: the next `P-<device code>-<counter>` for this device.
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zMsEpoch, zUuid } from '@bolusi/schemas';

import { stockHere } from '../inventory/queries.js';
import { serviceItemIds } from '../inventory/service-items.js';
import { deviceCode } from '../shared/device-code.js';
import { userNames } from '../shared/user-names.js';
import { QUOTE_NUMBER_PREFIX, SALES_PERMISSION } from './constants.js';
import { zSalePakets, type SalePaket } from './paket.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

/**
 * What became of a quote: still waiting for the buyer, said yes to from their link, made into a
 * sale, past its last day, or withdrawn.
 */
export type QuoteStatus = 'open' | 'agreed' | 'sold' | 'expired' | 'cancelled';

/** A sale made from it counts first: what the buyer took is what matters. */
export function quoteStatus(
  quote: {
    readonly validUntil: number;
    readonly agreedAt: number | null;
    readonly cancelledAt: number | null;
    readonly saleNumber: string | null;
  },
  now: number,
): QuoteStatus {
  if (quote.saleNumber !== null) return 'sold';
  if (quote.cancelledAt !== null) return 'cancelled';
  if (now > quote.validUntil) return 'expired';
  return quote.agreedAt !== null ? 'agreed' : 'open';
}

/** Its prices may still be charged: not withdrawn and not past its last day. */
export function quoteHolds(
  quote: { readonly validUntil: number; readonly cancelledAt: number | null },
  now: number,
): boolean {
  return quote.cancelledAt === null && now <= quote.validUntil;
}

export interface QuoteRow {
  readonly id: string;
  readonly quoteNumber: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerPhone: string | null;
  /** 'store' written at the counter, 'link' ordered by the buyer from their link. */
  readonly origin: 'store' | 'link';
  readonly total: number;
  /** Pieces across its lines. */
  readonly pieces: number;
  readonly validUntil: number;
  readonly writtenAt: number;
  readonly writtenByName: string | null;
  readonly agreedAt: number | null;
  readonly cancelledAt: number | null;
  /** The first standing sale made from it; null while none. */
  readonly saleId: string | null;
  readonly saleNumber: string | null;
  readonly status: QuoteStatus;
}

export const quotesInput = z
  .object({
    /** The device's clock, for which quotes are past their last day. */
    now: zMsEpoch,
  })
  .strict();

/** How many quotes the list reads: months of a busy Gudang. */
export const QUOTES_LISTED = 500;

interface QuoteHead {
  readonly id: string;
  readonly quoteNumber: string;
  readonly customerId: string;
  readonly origin: string;
  readonly total: number | string;
  readonly validUntil: number | string;
  readonly writtenAt: number | string;
  readonly writtenBy: string;
  readonly agreedAt: number | string | null;
  readonly cancelledAt: number | string | null;
}

/** The first standing sale made from each quote. */
async function salesOf(
  qctx: Qctx,
  quoteIds: readonly string[],
): Promise<Map<string, { readonly id: string; readonly saleNumber: string }>> {
  if (quoteIds.length === 0) return new Map();
  const rows = await qctx.db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'quoteId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('quoteId', 'in', [...quoteIds])
    .where('cancelledAt', 'is', null)
    .orderBy('soldAt')
    .orderBy('id')
    .execute();
  const first = new Map<string, { readonly id: string; readonly saleNumber: string }>();
  for (const row of rows) {
    if (row.quoteId !== null && !first.has(row.quoteId)) {
      first.set(row.quoteId, { id: row.id, saleNumber: row.saleNumber });
    }
  }
  return first;
}

async function quoteRows(
  qctx: Qctx,
  heads: readonly QuoteHead[],
  now: number,
): Promise<QuoteRow[]> {
  if (heads.length === 0) return [];
  const ids = heads.map((head) => head.id);
  const [customers, pieces, sold, people] = await Promise.all([
    qctx.db
      .selectFrom('repairCustomers')
      .select(['id', 'name', 'phone'])
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', [...new Set(heads.map((head) => head.customerId))])
      .execute(),
    qctx.db
      .selectFrom('salesQuoteLines')
      .select(['quoteId', sql<number | string>`SUM(qty)`.as('pieces')])
      .where('tenantId', '=', qctx.tenantId)
      .where('quoteId', 'in', ids)
      .groupBy('quoteId')
      .execute(),
    salesOf(qctx, ids),
    userNames(
      qctx.db,
      heads.map((head) => head.writtenBy),
    ),
  ]);
  const customerOf = new Map(customers.map((row) => [row.id, row]));
  const piecesOf = new Map(pieces.map((row) => [row.quoteId, Number(row.pieces)]));
  return heads.map((head) => {
    const customer = customerOf.get(head.customerId);
    const sale = sold.get(head.id) ?? null;
    const times = {
      validUntil: Number(head.validUntil),
      agreedAt: head.agreedAt === null ? null : Number(head.agreedAt),
      cancelledAt: head.cancelledAt === null ? null : Number(head.cancelledAt),
      saleNumber: sale?.saleNumber ?? null,
    };
    return {
      id: head.id,
      quoteNumber: head.quoteNumber,
      customerId: head.customerId,
      customerName: customer?.name ?? '',
      customerPhone: customer?.phone ?? null,
      origin: head.origin === 'link' ? 'link' : 'store',
      total: Number(head.total),
      pieces: piecesOf.get(head.id) ?? 0,
      writtenAt: Number(head.writtenAt),
      writtenByName: people.get(head.writtenBy) ?? null,
      saleId: sale?.id ?? null,
      ...times,
      status: quoteStatus(times, now),
    };
  });
}

const HEAD_COLUMNS = [
  'id',
  'quoteNumber',
  'customerId',
  'origin',
  'total',
  'validUntil',
  'writtenAt',
  'writtenBy',
  'agreedAt',
  'cancelledAt',
] as const;

async function quotesHandler(
  input: z.output<typeof quotesInput>,
  qctx: Qctx,
): Promise<QueryPage<QuoteRow>> {
  const heads = await qctx.db
    .selectFrom('salesQuotes')
    .select([...HEAD_COLUMNS])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('writtenAt', 'desc')
    .orderBy('id', 'desc')
    .limit(QUOTES_LISTED)
    .execute();
  return { rows: await quoteRows(qctx, heads, input.now), nextCursor: null };
}

export const quotesQuery = {
  name: 'quotes',
  permission: SALES_PERMISSION.read,
  input: quotesInput,
  handler: quotesHandler,
} as const;

export interface QuoteLineRow {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  /** Pieces in stock here now; null for Jasa, which keeps none. */
  readonly onHand: number | null;
}

export interface QuoteDetail extends QuoteRow {
  readonly categoryId: string;
  readonly lines: readonly QuoteLineRow[];
  readonly discount: number;
  readonly discountReason: string | null;
  readonly pakets: readonly SalePaket[];
  readonly note: string | null;
  /** 'pickup' or 'delivery' as the buyer asked; null when not said. */
  readonly delivery: 'pickup' | 'delivery' | null;
  readonly cancelReason: string | null;
}

export const quoteInput = z
  .object({
    quoteId: zUuid.optional(),
    quoteNumber: z.string().min(1).max(30).optional(),
    now: zMsEpoch,
  })
  .strict()
  .refine((input) => (input.quoteId === undefined) !== (input.quoteNumber === undefined), {
    message: 'a quote id or number',
  });

const zStoredPakets = zSalePakets;

/** One quote of this store, by id or by number, with its lines in order. */
async function quoteHandler(
  input: z.output<typeof quoteInput>,
  qctx: Qctx,
): Promise<QueryPage<QuoteDetail>> {
  let query = qctx.db
    .selectFrom('salesQuotes')
    .select([
      ...HEAD_COLUMNS,
      'categoryId',
      'discount',
      'discountReason',
      'paketsJson',
      'note',
      'delivery',
      'cancelReason',
    ])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '');
  query =
    input.quoteId !== undefined
      ? query.where('id', '=', input.quoteId)
      : query.where('quoteNumber', '=', input.quoteNumber!.trim().toUpperCase());
  const head = await query.executeTakeFirst();
  if (head === undefined) return { rows: [], nextCursor: null };
  const [row] = await quoteRows(qctx, [head], input.now);
  const lines = await qctx.db
    .selectFrom('salesQuoteLines')
    .select(['itemId', 'name', 'qty', 'unitPrice'])
    .where('tenantId', '=', qctx.tenantId)
    .where('quoteId', '=', head.id)
    .orderBy('position')
    .execute();
  const itemIds = lines.map((line) => line.itemId);
  const [stock, services] = await Promise.all([
    stockHere(qctx, itemIds),
    serviceItemIds(qctx.db as unknown as Kysely<never>, qctx.tenantId, itemIds),
  ]);
  const pakets = zStoredPakets.safeParse(JSON.parse(head.paketsJson));
  return {
    rows: [
      {
        ...row!,
        categoryId: head.categoryId,
        lines: lines.map((line) => ({
          itemId: line.itemId,
          name: line.name,
          qty: Number(line.qty),
          unitPrice: Number(line.unitPrice),
          onHand: services.has(line.itemId) ? null : (stock.get(line.itemId) ?? 0),
        })),
        discount: Number(head.discount),
        discountReason: head.discountReason,
        pakets: pakets.success ? pakets.data : [],
        note: head.note,
        delivery: head.delivery === 'pickup' || head.delivery === 'delivery' ? head.delivery : null,
        cancelReason: head.cancelReason,
      },
    ],
    nextCursor: null,
  };
}

export const quoteQuery = {
  name: 'quote',
  permission: SALES_PERMISSION.read,
  input: quoteInput,
  handler: quoteHandler,
} as const;

export const nextQuoteNumberInput = z.object({ deviceId: zUuid }).strict();

/** The next `P-<device code>-<counter>` for this device, as sale numbers are minted. */
async function nextQuoteNumberHandler(
  input: z.output<typeof nextQuoteNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly quoteNumber: string }>> {
  const prefix = `${QUOTE_NUMBER_PREFIX}${deviceCode(input.deviceId)}-`;
  const row = await qctx.db
    .selectFrom('salesQuotes')
    .select(
      sql<
        number | null
      >`MAX(CASE WHEN length(quote_number) BETWEEN 10 AND 15 AND substr(quote_number, 7) NOT GLOB '*[^0-9]*' THEN CAST(substr(quote_number, 7) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where(sql<string>`substr(quote_number, 1, 6)`, '=', prefix)
    .executeTakeFirst();
  const highest = Number(row?.counter ?? 0);
  return {
    rows: [{ quoteNumber: `${prefix}${String(highest + 1).padStart(4, '0')}` }],
    nextCursor: null,
  };
}

export const nextQuoteNumberQuery = {
  name: 'nextQuoteNumber',
  permission: SALES_PERMISSION.sell,
  input: nextQuoteNumberInput,
  handler: nextQuoteNumberHandler,
} as const;
