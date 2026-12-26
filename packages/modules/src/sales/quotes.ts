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
import type { MoneyDatabase } from '../money/schema.js';
import { deviceCode } from '../shared/device-code.js';
import { highestRefusedCounter } from '../shared/refused-numbers.js';
import { customerRecords, underKept } from '../shared/same-customer.js';
import { userNames } from '../shared/user-names.js';
import { QUOTE_NUMBER_PREFIX, SALES_OP, SALES_PERMISSION } from './constants.js';
import { paketsWithItems, zSalePakets, type SalePaketWithItems } from './paket.js';
import { depositsOf } from './queries.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

import { quoteStatus, type QuoteStatus } from './machine.js';

export { quoteStatus, type QuoteStatus };

/** Its prices may still be charged: not withdrawn and not past its last day. */
export function quoteHolds(
  quote: { readonly validUntil: number; readonly cancelledAt: number | null },
  now: number,
): boolean {
  return quote.cancelledAt === null && now <= quote.validUntil;
}

/** "Sisa pembayaran": what is still to pay on it once its DP is counted, which may be more than it. */
export function quoteLeft(quote: { readonly total: number; readonly downPaid: number }): number {
  return Math.max(0, quote.total - quote.downPaid);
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
  /**
   * The DP waiting on it: what the buyer paid ahead for it and still has as Titipan, their older
   * quotes counted first. 0 once it is
   * sold or withdrawn, when what is left is plain Titipan.
   */
  readonly downPaid: number;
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

/**
 * What of a buyer's Titipan (`left`) stands on each of their open quotes as its DP: at most what was
 * paid on it, the oldest first, so no rupiah stands on two.
 */
export function shareDownPaid(
  paid: readonly { readonly quoteId: string; readonly paid: number }[],
  left: number,
): Map<string, number> {
  const shares = new Map<string, number>();
  let rest = left;
  for (const quote of paid) {
    const share = Math.min(quote.paid, rest);
    shares.set(quote.quoteId, share);
    rest -= share;
  }
  return shares;
}

/**
 * The DP standing on each quote not sold or withdrawn: its payments not cancelled in Kas since, out
 * of what its buyer still has as Titipan, under all their records (it may have paid for something
 * else, and is shared with their other open quotes: `shareDownPaid`).
 */
async function downPaidOn(
  qctx: Qctx,
  heads: readonly QuoteHead[],
): Promise<ReadonlyMap<string, number>> {
  if (heads.length === 0) return new Map();
  const storeId = qctx.storeId ?? '';
  const records = await customerRecords(qctx.db, storeId);
  const buyers = [...new Set(heads.flatMap((head) => records.all(head.customerId)))];
  const paid = await (qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>)
    .selectFrom('salesQuoteDownPayments as dp')
    .innerJoin('moneyEntries as e', 'e.id', 'dp.entryId')
    .innerJoin('salesQuotes as q', 'q.id', 'dp.quoteId')
    .select(['dp.quoteId', 'q.customerId', sql<number | string>`SUM(e.amount)`.as('paid')])
    .where('dp.tenantId', '=', qctx.tenantId)
    .where('q.storeId', '=', storeId)
    .where('q.customerId', 'in', buyers)
    .where('q.cancelledAt', 'is', null)
    .where('e.voidedAt', 'is', null)
    .groupBy(['dp.quoteId', 'q.customerId', 'q.writtenAt'])
    .orderBy('q.writtenAt')
    .orderBy('dp.quoteId')
    .execute();
  if (paid.length === 0) return new Map();
  const sold = await salesOf(
    qctx,
    paid.map((row) => row.quoteId),
  );
  const left = underKept(await depositsOf(qctx, storeId, buyers), records);
  const open = paid
    .filter((row) => !sold.has(row.quoteId))
    .map((row) => ({ ...row, buyer: records.kept(row.customerId), paid: Number(row.paid) }));
  return new Map(
    [...new Set(open.map((row) => row.buyer))].flatMap((buyer) => [
      ...shareDownPaid(
        open.filter((row) => row.buyer === buyer),
        left.get(buyer) ?? 0,
      ),
    ]),
  );
}

async function quoteRows(
  qctx: Qctx,
  heads: readonly QuoteHead[],
  now: number,
): Promise<QuoteRow[]> {
  if (heads.length === 0) return [];
  const ids = heads.map((head) => head.id);
  const [customers, pieces, sold, downPaid, people] = await Promise.all([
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
    downPaidOn(qctx, heads),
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
      downPaid: downPaid.get(head.id) ?? 0,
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
  /** Its pakets as they stood when it was written, whose prices a sale from it keeps. */
  readonly pakets: readonly SalePaketWithItems[];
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
        pakets: await paketsWithItems(
          qctx.db,
          qctx.tenantId,
          pakets.success ? pakets.data : [],
          Number(head.writtenAt),
          lines.map((line) => ({ itemId: line.itemId, unitPrice: Number(line.unitPrice) })),
        ),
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
  const refused = await highestRefusedCounter(
    qctx.db,
    [SALES_OP.quoteWritten],
    'quoteNumber',
    prefix,
  );
  const highest = Math.max(Number(row?.counter ?? 0), refused);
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
