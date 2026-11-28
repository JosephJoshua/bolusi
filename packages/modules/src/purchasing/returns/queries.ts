// The supplier return queries: this store's returns with what is still with the supplier, one
// return in full, and the next return number. What is still out is read from the settlements on
// every read (state.ts); nothing on a return is rewritten. Parts and counts are read by whoever buys
// for the store; credit amounts only with "Tagihan supplier" (`returnCredits`).
import { sql, type ExpressionBuilder } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';

import { deviceCode } from '../../shared/device-code.js';
import { userNames } from '../../shared/user-names.js';
import { PURCHASING_PERMISSION, type ReturnOutcome } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { loadReturnState, type ReturnLineState } from './state.js';

type Qctx = QueryContext<PurchasingDatabase>;

export interface ReturnRow {
  readonly id: string;
  readonly returnNumber: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly orderId: string | null;
  readonly orderNumber: string | null;
  readonly reason: string;
  readonly sentAt: number;
  /** Pieces sent back. */
  readonly sent: number;
  /** Pieces still with the supplier, waiting on an outcome. */
  readonly open: number;
}

export interface ReturnSettlementRow {
  readonly id: string;
  readonly outcome: ReturnOutcome;
  readonly at: number;
  readonly userName: string | null;
  readonly note: string | null;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
  }[];
}

export interface ReturnDetailRow extends ReturnRow {
  readonly sentBy: string;
  readonly sentByName: string | null;
  readonly lines: readonly ReturnLineState[];
  /** Newest first. */
  readonly settlements: readonly ReturnSettlementRow[];
}

function storeReturns(qctx: Qctx) {
  return qctx.db
    .selectFrom('purchasingReturns as r')
    .innerJoin('purchasingSuppliers as s', 's.id', 'r.supplierId')
    .leftJoin('purchasingOrders as o', 'o.id', 'r.orderId')
    .select((eb) => [
      'r.id',
      'r.returnNumber',
      'r.supplierId',
      's.name as supplierName',
      'r.orderId',
      'o.orderNumber',
      'r.reason',
      'r.sentBy',
      'r.sentAt',
      sentOf(eb).as('sent'),
      settledOf(eb).as('settled'),
    ])
    .where('r.tenantId', '=', qctx.tenantId)
    .where('r.storeId', '=', qctx.storeId);
}

type ReturnsBuilder = ExpressionBuilder<
  PurchasingDatabase & { r: PurchasingDatabase['purchasingReturns'] },
  'r'
>;

/** Pieces a return sent back. */
function sentOf(eb: ReturnsBuilder) {
  return eb
    .selectFrom('purchasingReturnLines as l')
    .select((sub) => sub.fn.coalesce(sub.fn.sum<number | string>('l.qty'), sub.lit(0)).as('n'))
    .whereRef('l.returnId', '=', 'r.id');
}

/** Pieces of a return with an outcome. */
function settledOf(eb: ReturnsBuilder) {
  return eb
    .selectFrom('purchasingReturnSettlementLines as sl')
    .innerJoin('purchasingReturnSettlements as st', 'st.id', 'sl.settlementId')
    .select((sub) => sub.fn.coalesce(sub.fn.sum<number | string>('sl.qty'), sub.lit(0)).as('n'))
    .whereRef('st.returnId', '=', 'r.id');
}

type RawReturn = Awaited<ReturnType<ReturnType<typeof storeReturns>['execute']>>[number];

function toRow(raw: RawReturn): ReturnRow {
  const sent = Number(raw.sent);
  return {
    id: raw.id,
    returnNumber: raw.returnNumber,
    supplierId: raw.supplierId,
    supplierName: raw.supplierName,
    orderId: raw.orderId,
    orderNumber: raw.orderNumber,
    reason: raw.reason,
    sentAt: Number(raw.sentAt),
    sent,
    open: Math.max(0, sent - Number(raw.settled)),
  };
}

// ── listReturns ────────────────────────────────────────────────────────────────────────────────

export const RETURN_FILTERS = ['open', 'all'] as const;
export type ReturnFilter = (typeof RETURN_FILTERS)[number];

export const listReturnsInput = z
  .object({
    filter: z.enum(RETURN_FILTERS).default('open'),
    /** Only one supplier's returns. */
    supplierId: z.string().min(1).nullable().default(null),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type ListReturnsInput = z.input<typeof listReturnsInput>;

/** Returns newest first; `open` keeps those with parts still with the supplier. */
export async function listReturnsHandler(
  input: z.output<typeof listReturnsInput>,
  qctx: Qctx,
): Promise<QueryPage<ReturnRow>> {
  let query = storeReturns(qctx);
  if (input.supplierId !== null) query = query.where('r.supplierId', '=', input.supplierId);
  if (input.filter === 'open') {
    query = query.where((eb) => eb(sentOf(eb), '>', settledOf(eb)));
  }
  // One past the page says whether another follows.
  const raws = await query
    .orderBy('r.sentAt', 'desc')
    .orderBy('r.id', 'desc')
    .limit(input.limit + 1)
    .offset(input.offset)
    .execute();
  const more = raws.length > input.limit;
  return {
    rows: raws.slice(0, input.limit).map(toRow),
    nextCursor: more ? String(input.offset + input.limit) : null,
  };
}

export const listReturnsQuery = {
  name: 'listReturns',
  permission: PURCHASING_PERMISSION.buy,
  input: listReturnsInput,
  handler: listReturnsHandler,
} as const;

// ── getReturn ──────────────────────────────────────────────────────────────────────────────────

export const getReturnInput = z.object({ returnId: z.string().min(1) }).strict();
export type GetReturnInput = z.input<typeof getReturnInput>;

export async function getReturnHandler(
  input: z.output<typeof getReturnInput>,
  qctx: Qctx,
): Promise<QueryPage<ReturnDetailRow>> {
  const raw = await storeReturns(qctx).where('r.id', '=', input.returnId).executeTakeFirst();
  const state =
    raw === undefined ? undefined : await loadReturnState(qctx.db, qctx.tenantId, raw.id);
  if (raw === undefined || state === undefined) return { rows: [], nextCursor: null };
  const settlements = await qctx.db
    .selectFrom('purchasingReturnSettlements')
    .select(['id', 'outcome', 'note', 'userId', 'at'])
    .where('tenantId', '=', qctx.tenantId)
    .where('returnId', '=', raw.id)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const settledLines =
    settlements.length === 0
      ? []
      : await qctx.db
          .selectFrom('purchasingReturnSettlementLines')
          .select(['settlementId', 'itemId', 'qty'])
          .where('tenantId', '=', qctx.tenantId)
          .where(
            'settlementId',
            'in',
            settlements.map((settlement) => settlement.id),
          )
          .execute();
  const names = await userNames(qctx.db, [raw.sentBy, ...settlements.map((s) => s.userId)]);
  const itemName = new Map(state.lines.map((line) => [line.itemId, line.name]));
  return {
    rows: [
      {
        ...toRow(raw),
        sentBy: raw.sentBy,
        sentByName: names.get(raw.sentBy) ?? null,
        lines: state.lines,
        settlements: settlements.map((settlement) => ({
          id: settlement.id,
          outcome: settlement.outcome as ReturnOutcome,
          at: Number(settlement.at),
          userName: names.get(settlement.userId) ?? null,
          note: settlement.note,
          lines: settledLines
            .filter((line) => line.settlementId === settlement.id)
            .map((line) => ({
              itemId: line.itemId,
              name: itemName.get(line.itemId) ?? '',
              qty: Number(line.qty),
            })),
        })),
      },
    ],
    nextCursor: null,
  };
}

export const getReturnQuery = {
  name: 'getReturn',
  permission: PURCHASING_PERMISSION.buy,
  input: getReturnInput,
  handler: getReturnHandler,
} as const;

// ── returnCredits ──────────────────────────────────────────────────────────────────────────────

export interface ReturnCreditRow {
  /** The settlement it closed parts with (a credit shares its id). */
  readonly id: string;
  readonly amount: number;
  readonly billId: string | null;
  readonly billNumber: string | null;
  readonly reference: string | null;
}

/** The credit notes recorded for a return: amounts, so only with "Tagihan supplier". */
export async function returnCreditsHandler(
  input: z.output<typeof getReturnInput>,
  qctx: Qctx,
): Promise<QueryPage<ReturnCreditRow>> {
  const rows = await qctx.db
    .selectFrom('purchasingCredits as c')
    .leftJoin('purchasingBills as b', 'b.id', 'c.billId')
    .select(['c.id', 'c.amount', 'c.billId', 'b.billNumber', 'c.reference'])
    .where('c.tenantId', '=', qctx.tenantId)
    .where('c.storeId', '=', qctx.storeId)
    .where('c.returnId', '=', input.returnId)
    .orderBy('c.createdAt', 'desc')
    .execute();
  return {
    rows: rows.map((row) => ({ ...row, amount: Number(row.amount) })),
    nextCursor: null,
  };
}

export const returnCreditsQuery = {
  name: 'returnCredits',
  permission: PURCHASING_PERMISSION.bills,
  input: getReturnInput,
  handler: returnCreditsHandler,
} as const;

// ── nextReturnNumber ───────────────────────────────────────────────────────────────────────────

export const nextReturnNumberInput = z.object({ deviceId: z.string().min(1) }).strict();

/** The next `RT-<device code>-<counter>` for this device, as bill numbers are minted. */
export async function nextReturnNumberHandler(
  input: z.output<typeof nextReturnNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly returnNumber: string }>> {
  const prefix = `RT-${deviceCode(input.deviceId)}-`;
  const row = await qctx.db
    .selectFrom('purchasingReturns')
    .select(
      sql<
        number | null
      >`MAX(CASE WHEN length(return_number) BETWEEN 11 AND 16 AND substr(return_number, 8) NOT GLOB '*[^0-9]*' THEN CAST(substr(return_number, 8) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where(sql<string>`substr(return_number, 1, 7)`, '=', prefix)
    .executeTakeFirst();
  const highest = Number(row?.counter ?? 0);
  return {
    rows: [{ returnNumber: `${prefix}${String(highest + 1).padStart(4, '0')}` }],
    nextCursor: null,
  };
}

export const nextReturnNumberQuery = {
  name: 'nextReturnNumber',
  permission: PURCHASING_PERMISSION.buy,
  input: nextReturnNumberInput,
  handler: nextReturnNumberHandler,
} as const;
