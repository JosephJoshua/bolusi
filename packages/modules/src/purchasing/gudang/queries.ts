// What a store owes each Gudang, and the account behind it. Nothing is stored: what came in at
// harga kirim (the arrivals' costs, priced by the server) less what the store paid, so a payment or
// an arrival recorded offline changes the figure on the next read. Read with "Tagihan supplier";
// the arrivals' costs are part costs, so a device that may not hold them reads the server's.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';

import type { InventoryDatabase } from '../../inventory/schema.js';
import { drawersHandler } from '../../money/queries.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { userNames } from '../../shared/user-names.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { sourceAccounts, sourceKindOf, type PaymentSourceKind } from '../payments/queries.js';
import type { PurchasingDatabase } from '../schema.js';

type Qctx = QueryContext<PurchasingDatabase>;
type Db = QueryContext<PurchasingDatabase & InventoryDatabase>['db'];

/** The most Gudangs one read asks about: far more than a business keeps. */
const MAX_GUDANGS = 50;

export interface GudangPaymentRow {
  readonly id: string;
  readonly gudangId: string;
  readonly amount: number;
  readonly source: string;
  readonly sourceKind: PaymentSourceKind;
  readonly accountName: string | null;
  readonly severalDrawers: boolean;
  readonly reference: string | null;
  readonly note: string | null;
  readonly createdByName: string | null;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidedByName: string | null;
  readonly voidReason: string | null;
}

export interface GudangArrivalRow {
  readonly arrivalId: string;
  readonly transferId: string;
  readonly transferNumber: string;
  readonly at: number;
  /** What its priced parts came to at harga kirim. */
  readonly amount: number;
  /**
   * Parts that came in with no price: the Gudang had no cost for them. The server prices them once
   * the Gudang's owner sets their harga kirim, or the Gudang's part gets a cost.
   */
  readonly unpriced: number;
}

export interface GudangAccountRow {
  readonly gudangId: string;
  /** What came in from it at harga kirim. */
  readonly received: number;
  readonly paid: number;
  /** Still owed; below zero when the store paid ahead. */
  readonly owed: number;
  readonly unpriced: number;
}

/** This store's arrivals from `gudangIds`, each with what its parts came to. */
async function arrivals(qctx: Qctx, gudangIds: readonly string[]) {
  if (gudangIds.length === 0) return [];
  const db = qctx.db as unknown as Db;
  const rows = await db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'a.id')
        .onRef('m.storeId', '=', 'a.storeId')
        .on('m.kind', '=', 'received')
        .on('m.useKind', '=', 'transfer_arrival'),
    )
    .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select((eb) => [
      'a.id as arrivalId',
      'a.transferId',
      'a.at',
      't.storeId as gudangId',
      't.transferNumber',
      eb.fn
        .coalesce(eb.fn.sum<number | string>(eb('m.qty', '*', eb.ref('c.unitCost'))), eb.lit(0))
        .as('amount'),
      eb.fn
        .sum<number | string>(
          eb.case().when('c.movementId', 'is', null).then(eb.ref('m.qty')).else(0).end(),
        )
        .as('unpriced'),
    ])
    .where('a.tenantId', '=', qctx.tenantId)
    .where('a.storeId', '=', qctx.storeId)
    .where('a.voidedAt', 'is', null)
    .where('t.storeId', 'in', [...gudangIds])
    .groupBy(['a.id', 'a.transferId', 'a.at', 't.storeId', 't.transferNumber'])
    .execute();
  return rows.map((row) => ({
    arrivalId: row.arrivalId,
    transferId: row.transferId,
    transferNumber: row.transferNumber,
    gudangId: row.gudangId,
    at: Number(row.at),
    amount: Number(row.amount),
    unpriced: Number(row.unpriced ?? 0),
  }));
}

/** This store's payments to its Gudangs, oldest first, or one of them. */
async function paymentRows(
  qctx: Qctx,
  where: { readonly gudangIds?: readonly string[]; readonly paymentId?: string },
): Promise<GudangPaymentRow[]> {
  let query = qctx.db
    .selectFrom('purchasingGudangPayments')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId);
  if (where.gudangIds !== undefined) {
    if (where.gudangIds.length === 0) return [];
    query = query.where('gudangId', 'in', [...where.gudangIds]);
  }
  if (where.paymentId !== undefined) query = query.where('id', '=', where.paymentId);
  const rows = await query.orderBy('createdAt').orderBy('id').execute();
  if (rows.length === 0) return [];
  const [names, accounts, drawers] = await Promise.all([
    userNames(
      qctx.db,
      rows.flatMap((row) => [row.createdBy, row.voidedBy]),
    ),
    sourceAccounts(
      qctx,
      rows.map((row) => row.source),
    ),
    drawersHandler({ includeInactive: false }, qctx as unknown as QueryContext<MoneyDatabase>).then(
      (page) => page.rows.length,
    ),
  ]);
  return rows.map((row) => ({
    id: row.id,
    gudangId: row.gudangId,
    amount: Number(row.amount),
    source: row.source,
    sourceKind: accounts.get(row.source)?.drawer === true ? 'cash' : sourceKindOf(row.source),
    accountName: accounts.get(row.source)?.name ?? null,
    severalDrawers: drawers > 1,
    reference: row.reference,
    note: row.note,
    createdByName: names.get(row.createdBy) ?? null,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidedByName: row.voidedBy === null ? null : (names.get(row.voidedBy) ?? null),
    voidReason: row.voidReason,
  }));
}

function accountOf(
  gudangId: string,
  came: readonly { gudangId: string; amount: number; unpriced: number }[],
  paid: readonly GudangPaymentRow[],
): GudangAccountRow {
  const received = came
    .filter((row) => row.gudangId === gudangId)
    .reduce((sum, row) => sum + row.amount, 0);
  const paidSum = paid
    .filter((row) => row.gudangId === gudangId && row.voidedAt === null)
    .reduce((sum, row) => sum + row.amount, 0);
  return {
    gudangId,
    received,
    paid: paidSum,
    owed: received - paidSum,
    unpriced: came
      .filter((row) => row.gudangId === gudangId)
      .reduce((sum, row) => sum + row.unpriced, 0),
  };
}

// ── gudangAccounts ─────────────────────────────────────────────────────────────────────────────

export const gudangAccountsInput = z
  .object({ gudangIds: z.array(z.string().min(1)).max(MAX_GUDANGS) })
  .strict();

/** What this store owes each of `gudangIds`; a Gudang it never had anything from reads all zero. */
export const gudangAccountsQuery = {
  name: 'gudangAccounts',
  permission: PURCHASING_PERMISSION.bills,
  input: gudangAccountsInput,
  handler: async (
    input: z.output<typeof gudangAccountsInput>,
    qctx: Qctx,
  ): Promise<QueryPage<GudangAccountRow>> => {
    const [came, paid] = await Promise.all([
      arrivals(qctx, input.gudangIds),
      paymentRows(qctx, { gudangIds: input.gudangIds }),
    ]);
    return { rows: input.gudangIds.map((id) => accountOf(id, came, paid)), nextCursor: null };
  },
} as const;

// ── gudangAccount ──────────────────────────────────────────────────────────────────────────────

export const gudangAccountInput = z.object({ gudangId: z.string().min(1) }).strict();

export interface GudangAccountDetailRow extends GudangAccountRow {
  /** Newest first. */
  readonly arrivals: readonly GudangArrivalRow[];
  /** Newest first. */
  readonly payments: readonly GudangPaymentRow[];
}

/** One Gudang's account: what came in from it, and what was paid. */
export const gudangAccountQuery = {
  name: 'gudangAccount',
  permission: PURCHASING_PERMISSION.bills,
  input: gudangAccountInput,
  handler: async (
    input: z.output<typeof gudangAccountInput>,
    qctx: Qctx,
  ): Promise<QueryPage<GudangAccountDetailRow>> => {
    const [came, paid] = await Promise.all([
      arrivals(qctx, [input.gudangId]),
      paymentRows(qctx, { gudangIds: [input.gudangId] }),
    ]);
    return {
      rows: [
        {
          ...accountOf(input.gudangId, came, paid),
          arrivals: came
            .map((row) => ({
              arrivalId: row.arrivalId,
              transferId: row.transferId,
              transferNumber: row.transferNumber,
              at: row.at,
              amount: row.amount,
              unpriced: row.unpriced,
            }))
            .sort((a, b) => b.at - a.at || b.arrivalId.localeCompare(a.arrivalId)),
          payments: [...paid].reverse(),
        },
      ],
      nextCursor: null,
    };
  },
} as const;

// ── gudangPayment ──────────────────────────────────────────────────────────────────────────────

export const gudangPaymentInput = z.object({ paymentId: z.string().min(1) }).strict();

export const gudangPaymentQuery = {
  name: 'gudangPayment',
  permission: PURCHASING_PERMISSION.bills,
  input: gudangPaymentInput,
  handler: async (
    input: z.output<typeof gudangPaymentInput>,
    qctx: Qctx,
  ): Promise<QueryPage<GudangPaymentRow>> => ({
    rows: await paymentRows(qctx, { paymentId: input.paymentId }),
    nextCursor: null,
  }),
} as const;
