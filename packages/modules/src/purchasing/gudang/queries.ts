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
import { countSettledSince, settledCountsThrough } from '../../money/rules.js';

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
  /** Its drawer was counted after it and an owner settled that count: it can no longer be cancelled. */
  readonly drawerSettled: boolean;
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
  /** A Kiriman this store sent back to the Gudang: its amount is below zero. */
  readonly sentBack?: true;
}

export interface GudangAccountRow {
  readonly gudangId: string;
  /** What came in from it at harga kirim. */
  readonly received: number;
  readonly paid: number;
  /** Still owed; below zero when the store paid ahead. */
  readonly owed: number;
  readonly unpriced: number;
  /** What this store sent back to it (Kiriman to the Gudang), at the cost frozen as they left. */
  readonly returned: number;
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
    .innerJoin('inventoryItems as i', 'i.id', 'm.itemId')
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
          // Titip jual comes in with no price and none is waited for: it is its supplier's.
          eb
            .case()
            .when(
              eb.and([eb('c.movementId', 'is', null), eb('i.consignmentSupplierId', 'is', null)]),
            )
            .then(eb.ref('m.qty'))
            .else(0)
            .end(),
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

/**
 * This store's Kiriman to `gudangIds`, each at the cost frozen as its parts left (inventory/cost.ts):
 * parts sent back lower what the store owes that Gudang (owner decision 2026-12-10), as far as the
 * Gudang took them in. Only pieces of a standing arrival there count: none settled back onto this
 * store's shelf, written off on the way, or of a Kiriman cancelled before they arrived. A part with
 * no frozen cost yet adds nothing.
 */
async function sentBack(qctx: Qctx, gudangIds: readonly string[]) {
  if (gudangIds.length === 0) return [];
  const db = qctx.db as unknown as Db;
  const sent = await db
    .selectFrom('inventoryTransfers as t')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 't.id')
        .onRef('m.storeId', '=', 't.storeId')
        .on('m.kind', '=', 'sent')
        .on('m.useKind', '=', 'transfer'),
    )
    .innerJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select((eb) => [
      't.id as transferId',
      't.toStoreId as gudangId',
      't.transferNumber',
      't.sentAt',
      'm.itemId',
      eb.fn.sum<number | string>('m.qty').as('qty'),
      eb.fn.sum<number | string>(eb('m.qty', '*', eb.ref('c.unitCost'))).as('value'),
    ])
    .where('t.tenantId', '=', qctx.tenantId)
    .where('t.storeId', '=', qctx.storeId)
    .where('t.toStoreId', 'in', [...gudangIds])
    .groupBy(['t.id', 't.toStoreId', 't.transferNumber', 't.sentAt', 'm.itemId'])
    .execute();
  if (sent.length === 0) return [];
  const taken = await db
    .selectFrom('inventoryTransferArrivalLines as l')
    .innerJoin('inventoryTransferArrivals as a', 'a.id', 'l.arrivalId')
    .select((eb) => ['l.transferId', 'l.itemId', eb.fn.sum<number | string>('l.qty').as('qty')])
    .where('l.tenantId', '=', qctx.tenantId)
    .where('a.voidedAt', 'is', null)
    .where('l.transferId', 'in', [...new Set(sent.map((row) => row.transferId))])
    .groupBy(['l.transferId', 'l.itemId'])
    .execute();
  const arrived = new Map(taken.map((row) => [`${row.transferId}:${row.itemId}`, Number(row.qty)]));
  const byTransfer = new Map<
    string,
    {
      arrivalId: string;
      transferId: string;
      transferNumber: string;
      gudangId: string;
      at: number;
      amount: number;
      unpriced: number;
      sentBack: true;
    }
  >();
  for (const row of sent) {
    const pieces = Math.abs(Number(row.qty));
    const value = Math.abs(Number(row.value));
    const credited = Math.min(pieces, arrived.get(`${row.transferId}:${row.itemId}`) ?? 0);
    if (pieces === 0 || credited === 0) continue;
    const entry = byTransfer.get(row.transferId) ?? {
      arrivalId: row.transferId,
      transferId: row.transferId,
      transferNumber: row.transferNumber,
      gudangId: row.gudangId,
      at: Number(row.sentAt),
      amount: 0,
      unpriced: 0,
      sentBack: true as const,
    };
    entry.amount -= credited === pieces ? value : Math.round((value * credited) / pieces);
    byTransfer.set(row.transferId, entry);
  }
  return [...byTransfer.values()];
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
  const through = await settledCountsThrough(
    qctx.db as unknown as Parameters<typeof settledCountsThrough>[0],
    qctx.storeId ?? '',
    rows.filter((row) => row.voidedAt === null).map((row) => row.source),
  );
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
    drawerSettled:
      row.voidedAt === null && countSettledSince(through, row.source, Number(row.createdAt)),
  }));
}

function accountOf(
  gudangId: string,
  came: readonly {
    gudangId: string;
    amount: number;
    unpriced: number;
    sentBack?: true;
  }[],
  paid: readonly GudangPaymentRow[],
): GudangAccountRow {
  const received = came
    .filter((row) => row.gudangId === gudangId && row.sentBack !== true)
    .reduce((sum, row) => sum + row.amount, 0);
  const returned = came
    .filter((row) => row.gudangId === gudangId && row.sentBack === true)
    .reduce((sum, row) => sum - row.amount, 0);
  const paidSum = paid
    .filter((row) => row.gudangId === gudangId && row.voidedAt === null)
    .reduce((sum, row) => sum + row.amount, 0);
  return {
    gudangId,
    received,
    returned,
    paid: paidSum,
    owed: received - returned - paidSum,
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
    const [came, back, paid] = await Promise.all([
      arrivals(qctx, input.gudangIds),
      sentBack(qctx, input.gudangIds),
      paymentRows(qctx, { gudangIds: input.gudangIds }),
    ]);
    const moved = [...came, ...back];
    return { rows: input.gudangIds.map((id) => accountOf(id, moved, paid)), nextCursor: null };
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
    const [arrived, back, paid] = await Promise.all([
      arrivals(qctx, [input.gudangId]),
      sentBack(qctx, [input.gudangId]),
      paymentRows(qctx, { gudangIds: [input.gudangId] }),
    ]);
    const came = [...arrived, ...back];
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
              ...('sentBack' in row ? { sentBack: true as const } : {}),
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
