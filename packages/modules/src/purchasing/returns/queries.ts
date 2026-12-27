// The supplier return queries: this store's returns with what is still with the supplier, one
// return in full, and the next return number. What is still out is read from the settlements on
// every read (state.ts); nothing on a return is rewritten. Parts and counts are read by whoever buys
// for the store; credit amounts only with "Tagihan supplier" (`returnCredits`).
import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { z } from 'zod';

import {
  shopSynonyms,
  tableInputShape,
  tablePage,
  type QueryContext,
  type QueryPage,
  type TablePage,
} from '@bolusi/core';

import { deviceCode } from '../../shared/device-code.js';
import { isReversible } from '../../inventory/rules.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import { userNames } from '../../shared/user-names.js';
import {
  bringsStock,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  type ReturnOutcome,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { highestRefusedCounter } from '../../shared/refused-numbers.js';
import { answerStock, loadReturnState, type ReturnLineState } from './state.js';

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
  /** Recorded by mistake: everything it sent is back where it was kept. */
  readonly cancelled: boolean;
}

export interface ReturnSettlementRow {
  readonly id: string;
  readonly outcome: ReturnOutcome;
  readonly at: number;
  readonly userName: string | null;
  readonly note: string | null;
  readonly lines: readonly ReturnAnswerLine[];
  /**
   * What it brought in is all still here, so it can be undone. Never true for a credited one or a
   * cancelled return.
   */
  readonly reversible: boolean;
}

export interface ReturnAnswerLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
}

/** An answer an owner undid, kept in the return's history. */
export interface UndoneAnswerRow extends Omit<ReturnSettlementRow, 'reversible'> {
  readonly undoneAt: number;
  readonly undoneByName: string | null;
  readonly reason: string;
}

export interface ReturnDetailRow extends ReturnRow {
  readonly sentBy: string;
  readonly sentByName: string | null;
  readonly lines: readonly ReturnLineState[];
  /** Newest first. */
  readonly settlements: readonly ReturnSettlementRow[];
  /** Newest first. */
  readonly undone: readonly UndoneAnswerRow[];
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
      cancelledOf(eb).as('cancelled'),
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

/** The outcomes cancelling a return: one when it was, else none. */
function cancelledOf(eb: ReturnsBuilder) {
  return eb
    .selectFrom('purchasingReturnSettlements as ct')
    .select((sub) => sub.fn.countAll<number | string>().as('n'))
    .whereRef('ct.returnId', '=', 'r.id')
    .where('ct.outcome', '=', 'cancelled');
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
    cancelled: Number(raw.cancelled) > 0,
  };
}

// ── listReturns ────────────────────────────────────────────────────────────────────────────────

export const RETURN_FILTERS = ['open', 'all'] as const;

/** The columns a returns table sorts by. */
export const RETURN_COLUMNS = ['supplier', 'return', 'open'] as const;
export type ReturnColumn = (typeof RETURN_COLUMNS)[number];

export const listReturnsInput = z
  .object({
    filter: z.enum(RETURN_FILTERS).default('open'),
    /** Any of these suppliers. */
    supplierIds: z.array(z.string().min(1)).max(100).default([]),
    /** Sent on or after / before these times. */
    sentFrom: z.number().int().nullable().default(null),
    sentBefore: z.number().int().nullable().default(null),
    ...tableInputShape(RETURN_COLUMNS),
    limit: z.number().int().min(1).max(500).default(100),
  })
  .strict();

/** How a returns table searches and sorts: by supplier and reason, its own and the order's numbers. */
export const RETURN_TABLE = {
  id: (row: ReturnRow) => row.id,
  document: (row: ReturnRow) => ({
    text: [row.supplierName, row.reason],
    codes: [row.returnNumber, row.orderNumber],
  }),
  value: (row: ReturnRow, column: ReturnColumn) =>
    column === 'supplier' ? row.supplierName : column === 'return' ? row.sentAt : row.open,
};

/**
 * Returns newest first; `open` keeps those with parts still with the supplier. Every return the
 * facets keep is searched and sorted before the page is cut.
 */
export async function listReturnsHandler(
  input: z.output<typeof listReturnsInput>,
  qctx: Qctx,
): Promise<TablePage<ReturnRow>> {
  let query = storeReturns(qctx);
  if (input.supplierIds.length > 0) query = query.where('r.supplierId', 'in', input.supplierIds);
  if (input.sentFrom !== null) query = query.where('r.sentAt', '>=', input.sentFrom);
  if (input.sentBefore !== null) query = query.where('r.sentAt', '<', input.sentBefore);
  if (input.filter === 'open') {
    query = query.where((eb) => eb(sentOf(eb), '>', settledOf(eb)));
  }
  const raws = await query.orderBy('r.sentAt', 'desc').orderBy('r.id', 'desc').execute();
  return tablePage(raws.map(toRow), input, RETURN_TABLE, await shopSynonyms(qctx));
}

export const listReturnsQuery = {
  name: 'listReturns',
  permission: PURCHASING_PERMISSION.buy,
  input: listReturnsInput,
  handler: listReturnsHandler,
} as const;

// ── getReturn ──────────────────────────────────────────────────────────────────────────────────

export const getReturnInput = z.object({ returnId: z.string().min(1) }).strict();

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
  const undone = await qctx.db
    .selectFrom('purchasingReturnUndone')
    .select(['id', 'outcome', 'note', 'settledBy', 'settledAt', 'undoneBy', 'undoneAt', 'reason'])
    .where('tenantId', '=', qctx.tenantId)
    .where('returnId', '=', raw.id)
    .orderBy('undoneAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const answers = [...settlements, ...undone].map((answer) => answer.id);
  const settledLines =
    answers.length === 0
      ? []
      : await qctx.db
          .selectFrom('purchasingReturnSettlementLines')
          .select(['settlementId', 'itemId', 'qty'])
          .where('tenantId', '=', qctx.tenantId)
          .where('settlementId', 'in', answers)
          .execute();
  const names = await userNames(qctx.db, [
    raw.sentBy,
    ...settlements.map((s) => s.userId),
    ...undone.flatMap((s) => [s.settledBy, s.undoneBy]),
  ]);
  const itemName = new Map(state.lines.map((line) => [line.itemId, line.name]));
  const linesOf = (answerId: string): readonly ReturnAnswerLine[] =>
    settledLines
      .filter((line) => line.settlementId === answerId)
      .map((line) => ({
        itemId: line.itemId,
        name: itemName.get(line.itemId) ?? '',
        qty: Number(line.qty),
      }));
  return {
    rows: [
      {
        ...toRow(raw),
        sentBy: raw.sentBy,
        sentByName: names.get(raw.sentBy) ?? null,
        lines: state.lines,
        settlements: await Promise.all(
          settlements.map(async (settlement) => {
            const outcome = settlement.outcome as ReturnOutcome;
            const lines = linesOf(settlement.id);
            return {
              id: settlement.id,
              outcome,
              at: Number(settlement.at),
              userName: names.get(settlement.userId) ?? null,
              note: settlement.note,
              lines,
              reversible:
                outcome === 'unbilled' ||
                (bringsStock(outcome) &&
                  outcome !== 'cancelled' &&
                  (await isReversible(
                    qctx.db as unknown as Kysely<InventoryDatabase>,
                    {
                      tenantId: qctx.tenantId,
                      storeId: qctx.storeId ?? '',
                      sourceId: settlement.id,
                    },
                    answerStock(outcome, lines, state.lines),
                  ))),
            };
          }),
        ),
        undone: undone.map((answer) => ({
          id: answer.id,
          outcome: answer.outcome as ReturnOutcome,
          at: Number(answer.settledAt),
          userName: names.get(answer.settledBy) ?? null,
          note: answer.note,
          lines: linesOf(answer.id),
          undoneAt: Number(answer.undoneAt),
          undoneByName: names.get(answer.undoneBy) ?? null,
          reason: answer.reason,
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

// ── answeredReturn ─────────────────────────────────────────────────────────────────────────────

export const answeredReturnInput = z.object({ answerId: z.string().min(1) }).strict();

/** The return a supplier's answer belongs to, standing or undone since: an item's history names the answer. */
export async function answeredReturnHandler(
  input: z.output<typeof answeredReturnInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly returnId: string }>> {
  for (const table of ['purchasingReturnSettlements', 'purchasingReturnUndone'] as const) {
    const row = await qctx.db
      .selectFrom(table)
      .innerJoin('purchasingReturns as r', 'r.id', `${table}.returnId`)
      .select('r.id as returnId')
      .where(`${table}.id`, '=', input.answerId)
      .where('r.tenantId', '=', qctx.tenantId)
      .where('r.storeId', '=', qctx.storeId)
      .executeTakeFirst();
    if (row !== undefined) return { rows: [row], nextCursor: null };
  }
  return { rows: [], nextCursor: null };
}

export const answeredReturnQuery = {
  name: 'answeredReturn',
  permission: PURCHASING_PERMISSION.buy,
  input: answeredReturnInput,
  handler: answeredReturnHandler,
} as const;

// ── returnCredits ──────────────────────────────────────────────────────────────────────────────

export interface ReturnCreditRow {
  /** The settlement it closed parts with (a credit shares its id). */
  readonly id: string;
  readonly amount: number;
  readonly billId: string | null;
  readonly billNumber: string | null;
  readonly reference: string | null;
  /** When an owner voided it; null while it stands. */
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
  readonly voidedByName: string | null;
  /** Who recorded it and when, kept in the history once it is voided. */
  readonly createdByName: string | null;
  readonly createdAt: number;
}

/** The credit notes recorded for a return: amounts, so only with "Tagihan supplier". */
export async function returnCreditsHandler(
  input: z.output<typeof getReturnInput>,
  qctx: Qctx,
): Promise<QueryPage<ReturnCreditRow>> {
  const rows = await qctx.db
    .selectFrom('purchasingCredits as c')
    .leftJoin('purchasingBills as b', 'b.id', 'c.billId')
    .select([
      'c.id',
      'c.amount',
      'c.billId',
      'b.billNumber',
      'c.reference',
      'c.voidedAt',
      'c.voidedBy',
      'c.voidReason',
      'c.createdBy',
      'c.createdAt',
    ])
    .where('c.tenantId', '=', qctx.tenantId)
    .where('c.storeId', '=', qctx.storeId)
    .where('c.returnId', '=', input.returnId)
    .orderBy('c.createdAt', 'desc')
    .execute();
  const names = await userNames(
    qctx.db,
    rows.flatMap((row) =>
      row.voidedBy === null ? [row.createdBy] : [row.createdBy, row.voidedBy],
    ),
  );
  return {
    rows: rows.map(({ voidedBy, createdBy, ...row }) => ({
      ...row,
      createdAt: Number(row.createdAt),
      createdByName: names.get(createdBy) ?? null,
      amount: Number(row.amount),
      voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
      voidedByName: voidedBy === null ? null : (names.get(voidedBy) ?? null),
    })),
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
  const refused = await highestRefusedCounter(
    qctx.db,
    [PURCHASING_OP.returnSent],
    'returnNumber',
    prefix,
  );
  const highest = Math.max(Number(row?.counter ?? 0), refused);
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
