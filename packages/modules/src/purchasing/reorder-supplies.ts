// Purchasing's supplies for smart reordering (inventory/reorder-supplies.ts): this store's supplier
// orders, from when each was sent to its first delivery, with what is still to come and what waits
// on a draft not sent yet. A cancelled order brings nothing and took no time to learn from.
import type { Kysely } from 'kysely';

import type { ReorderSupply, ReorderSupplySource } from '../inventory/reorder-supplies.js';
import type { PurchasingDatabase } from './schema.js';

type Db = Kysely<PurchasingDatabase>;

export const supplierOrderSupplies: ReorderSupplySource = {
  async supplies({ db, tenantId, storeId, since }) {
    const store = db as Db;
    const orders = await store
      .selectFrom('purchasingOrders as o')
      .innerJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
      .select([
        'o.id',
        'o.status',
        'o.supplierId',
        'o.orderedAt',
        'o.createdAt',
        's.name',
        's.archived',
      ])
      .where('o.tenantId', '=', tenantId)
      .where('o.storeId', '=', storeId)
      .where('o.status', 'in', ['draft', 'ordered'])
      .execute();
    const ids = orders.map((order) => order.id);
    const lines = new Map<string, { itemId: string; qty: number }[]>();
    const ordered = new Set<string>();
    const received = new Map<string, number>();
    const firstIn = new Map<string, number>();
    // In chunks: SQLite caps how many values one statement binds.
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      for (const line of await store
        .selectFrom('purchasingOrderLines')
        .select(['orderId', 'itemId', 'qty'])
        .where('tenantId', '=', tenantId)
        .where('orderId', 'in', chunk)
        .execute()) {
        const list = lines.get(line.orderId) ?? [];
        list.push({ itemId: line.itemId, qty: Number(line.qty) });
        lines.set(line.orderId, list);
        ordered.add(`${line.orderId}:${line.itemId}`);
      }
      // A delivery an owner voided no longer counts: the order waits for its parts again.
      for (const row of await store
        .selectFrom('purchasingReceiptLines as l')
        .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
        .select([
          'l.orderId',
          'l.itemId',
          (eb) => eb.fn.sum<number | string>('l.qty').as('qty'),
          (eb) => eb.fn.min<number | string>('r.at').as('at'),
        ])
        .where('l.tenantId', '=', tenantId)
        .where('l.orderId', 'in', chunk)
        .where('r.voidedAt', 'is', null)
        .groupBy(['l.orderId', 'l.itemId'])
        .execute()) {
        // Goods never ordered say nothing about when the order came.
        if (!ordered.has(`${row.orderId}:${row.itemId}`)) continue;
        received.set(`${row.orderId}:${row.itemId}`, Number(row.qty));
        firstIn.set(row.orderId, Math.min(firstIn.get(row.orderId) ?? Infinity, Number(row.at)));
      }
    }
    const out: ReorderSupply[] = [];
    for (const order of orders) {
      const draft = order.status === 'draft';
      const orderLines = lines.get(order.id) ?? [];
      const rest = orderLines.map((line) => ({
        itemId: line.itemId,
        coming: draft
          ? 0
          : Math.max(0, line.qty - (received.get(`${order.id}:${line.itemId}`) ?? 0)),
        drafted: draft ? line.qty : 0,
      }));
      const open = rest.some((line) => line.coming > 0 || line.drafted > 0);
      const askedAt = draft ? Number(order.createdAt) : Number(order.orderedAt ?? order.createdAt);
      if (!open && askedAt < since) continue;
      out.push({
        source: { kind: 'supplier', id: order.supplierId },
        name: order.name,
        retired: Number(order.archived) === 1,
        asked: !draft,
        askedAt,
        // A draft is not asked for yet: it teaches nothing about how long a supplier takes.
        arrivedAt: draft ? null : (firstIn.get(order.id) ?? null),
        lines: rest,
      });
    }
    return out;
  },

  async places({ db, tenantId }) {
    const rows = await (db as Db)
      .selectFrom('purchasingSuppliers')
      .select(['id', 'name', 'archived'])
      .where('tenantId', '=', tenantId)
      .execute();
    return rows.map((row) => ({
      kind: 'supplier' as const,
      id: row.id,
      name: row.name,
      retired: Number(row.archived) === 1,
    }));
  },
};
