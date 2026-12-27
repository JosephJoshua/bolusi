// "Barang masuk belum lengkap": orders whose goods are in the store without a buy price, or without a
// bill that counts them (owner, 2026-12-27). A state read from the records, so an order leaves
// Perlu dicek once its price and its bill are in, or its goods went back. Shared by both apps.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { ModulePort, QueryContext, QueryPage } from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { userNames } from '../shared/user-names.js';
import { PURCHASING_PERMISSION, opensBills } from './constants.js';
import type { PurchasingModule } from './manifest.js';
import { goodsOf, orderGoods } from './queries.js';
import type { PurchasingDatabase } from './schema.js';

export interface IncompleteDeliveryRow {
  /** The order's. */
  readonly id: string;
  readonly orderNumber: string;
  readonly supplierName: string;
  /** The order's first standing delivery: since when, and who counted it in. */
  readonly receivedAt: number;
  readonly receivedBy: string | null;
  /** Its parts here with no buy price; 0 for whoever may not read costs. */
  readonly unpriced: number;
  /** Its parts here with pieces no bill counts. */
  readonly unbilled: number;
}

/** One part of an order as its deliveries, returns and bills leave it, in pieces. */
export interface ArrivedPart {
  readonly received: number;
  /** Back at the supplier, less what came back again. */
  readonly returned: number;
  readonly billed: number;
  /** Some delivery of it has no buy price. */
  readonly noPrice: boolean;
}

/** What is missing on an order's goods: parts wholly sent back wait for neither. */
export function missingOn(parts: readonly ArrivedPart[]): {
  readonly unpriced: number;
  readonly unbilled: number;
} {
  const here = parts.filter((part) => part.received > part.returned);
  return {
    unpriced: here.filter((part) => part.noPrice).length,
    unbilled: here.filter((part) => part.received - part.returned > part.billed).length,
  };
}

const incompleteDeliveriesInput = z.object({}).strict();

/** This store's orders with goods here that miss a price or a bill, the longest waiting first. */
async function incompleteDeliveriesHandler(
  _input: z.output<typeof incompleteDeliveriesInput>,
  qctx: QueryContext<PurchasingDatabase>,
): Promise<QueryPage<IncompleteDeliveryRow>> {
  const { tenantId, storeId } = qctx;
  const billed = await qctx.db
    .selectFrom('purchasingBillLines as l')
    .innerJoin('purchasingBills as b', 'b.id', 'l.billId')
    .select((eb) => [
      'b.orderId',
      'l.itemId',
      eb.fn.sum<number | string>(eb('l.qty', '*', eb.ref('l.packSize'))).as('pieces'),
    ])
    .where('b.tenantId', '=', tenantId)
    .where('b.storeId', '=', storeId)
    .where('b.status', '=', 'open')
    .where('b.orderId', 'is not', null)
    .groupBy(['b.orderId', 'l.itemId'])
    .execute();
  const received = await qctx.db
    .selectFrom('purchasingReceiptLines as l')
    .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
    .select((eb) => ['l.orderId', 'l.itemId', eb.fn.sum<number | string>('l.qty').as('pieces')])
    .where('r.tenantId', '=', tenantId)
    .where('r.storeId', '=', storeId)
    .where('r.voidedAt', 'is', null)
    .groupBy(['l.orderId', 'l.itemId'])
    .execute();
  const unpriced = qctx.hasPermission(INVENTORY_PERMISSION.readCost)
    ? await (qctx.db as unknown as Kysely<InventoryDatabase & PurchasingDatabase>)
        .selectFrom('purchasingReceipts as r')
        .innerJoin('inventoryMovements as m', (join) =>
          join
            .onRef('m.useId', '=', 'r.id')
            .on('m.useKind', '=', 'purchase_receipt')
            .on('m.kind', '=', 'received'),
        )
        .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
        .select(['r.orderId', 'm.itemId'])
        .where('r.tenantId', '=', tenantId)
        .where('r.storeId', '=', storeId)
        .where('m.storeId', '=', storeId)
        .where('r.voidedAt', 'is', null)
        .where('c.movementId', 'is', null)
        .execute()
    : [];
  const key = (row: { readonly orderId: string | null; readonly itemId: string }): string =>
    `${row.orderId ?? ''}:${row.itemId}`;
  const billedOf = new Map(billed.map((row) => [key(row), Number(row.pieces)]));
  const noPrice = new Set(unpriced.map(key));
  const orderIds = [
    ...new Set(
      received
        .filter(
          (row) => Number(row.pieces) > (billedOf.get(key(row)) ?? 0) || noPrice.has(key(row)),
        )
        .map((row) => row.orderId),
    ),
  ];
  const rows: IncompleteDeliveryRow[] = [];
  // In chunks: SQLite caps how many values one statement binds.
  for (let at = 0; at < orderIds.length; at += 400) {
    rows.push(...(await incompleteOf(qctx, orderIds.slice(at, at + 400))));
  }
  return { rows: rows.sort((a, b) => a.receivedAt - b.receivedAt), nextCursor: null };

  async function incompleteOf(
    { db }: typeof qctx,
    ids: readonly string[],
  ): Promise<IncompleteDeliveryRow[]> {
    const goods = await goodsOf(qctx, ids);
    const heads = await db
      .selectFrom('purchasingOrders as o')
      .innerJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
      .select(['o.id', 'o.orderNumber', 's.name as supplierName'])
      .where('o.tenantId', '=', tenantId)
      .where('o.id', 'in', ids)
      .execute();
    const receipts = await db
      .selectFrom('purchasingReceipts')
      .select(['orderId', 'at', 'userId'])
      .where('tenantId', '=', tenantId)
      .where('orderId', 'in', ids)
      .where('voidedAt', 'is', null)
      .orderBy('at', 'desc')
      .execute();
    // The latest first, so the first delivery is the one left.
    const first = new Map(receipts.map((receipt) => [receipt.orderId, receipt]));
    const names = await userNames(
      db,
      receipts.map((receipt) => receipt.userId),
    );
    return heads.flatMap((head) => {
      const receipt = first.get(head.id);
      const missing = missingOn(
        orderGoods(goods.get(head.id) ?? { lines: [], unordered: [] }).map((line) => {
          const part = key({ orderId: head.id, itemId: line.itemId });
          return {
            received: line.received,
            returned: line.returned,
            billed: billedOf.get(part) ?? 0,
            noPrice: noPrice.has(part),
          };
        }),
      );
      if (receipt === undefined || missing.unpriced + missing.unbilled === 0) return [];
      return [
        {
          id: head.id,
          orderNumber: head.orderNumber,
          supplierName: head.supplierName,
          receivedAt: Number(receipt.at),
          receivedBy: names.get(receipt.userId) ?? null,
          ...missing,
        },
      ];
    });
  }
}

export const incompleteDeliveriesQuery = {
  name: 'incompleteDeliveries',
  permission: PURCHASING_PERMISSION.bills,
  input: incompleteDeliveriesInput,
  handler: incompleteDeliveriesHandler,
} as const;

/** Null for whoever does not keep the suppliers' bills: their Perlu dicek leaves it out. */
export async function readIncompleteDeliveries(
  purchasing: ModulePort<PurchasingModule> | undefined,
): Promise<readonly IncompleteDeliveryRow[] | null> {
  if (purchasing === undefined || !opensBills(purchasing)) return null;
  return (await purchasing.query('incompleteDeliveries', {})).rows;
}
