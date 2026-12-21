// What a store owes its Titip jual suppliers, piece by piece (owner decision 2026-12-16). Nothing
// is stored: it is read from the same movements, terms and fold as the item's cost (cost.ts), and
// from the very lines Laba rugi counts (stock-profit.ts), so what the books show as cost of a
// supplier's goods is exactly what the store came to owe for them.
//
// - A piece sold, used on a servisan or missing at a count is owed to the supplier whose goods the
//   server judged it to be, at their payout then. One that comes back (a cancelled sale, a return, a
//   put-back) takes off what the piece it reverses put on, whatever the payout or the supplier is
//   now; a count that finds more only cancels what earlier counts put on (cost.ts `CostFold.owed`).
// - Pieces written off as lost on a Kiriman are owed by the store that sent them, at the payout
//   when they left; found again, no longer.
// - Receipts, pieces the supplier took back and moves inside the business owe nothing.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { chunks } from '../shared/chunks.js';
import type { InventoryDatabase } from './schema.js';
import { stockProfitOfItem } from './stock-profit.js';
import { costedItems, type CostScope } from './use-costs.js';

export interface ConsignmentEntry {
  /** The movement's id, or the Kiriman settlement's. */
  readonly id: string;
  readonly itemId: string;
  readonly supplierId: string;
  readonly at: number;
  /** How the pieces went: as Laba rugi files them, or lost or found on a Kiriman. */
  readonly kind: 'used' | 'sold' | 'counted' | 'lost' | 'found';
  /** Pieces gone (above zero) or back (below). */
  readonly pieces: number;
  /** Rupiah the store came to owe (above zero) or no longer owes (below). */
  readonly amount: number;
}

/** The items that are or ever were Titip jual, of `supplierIds` or of anyone. */
async function consignedItems(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  tenantId: string,
  supplierIds: readonly string[] | null,
): Promise<string[]> {
  if (supplierIds !== null && supplierIds.length === 0) return [];
  let query = db
    .selectFrom('inventoryConsignmentTerms')
    .select('itemId')
    .distinct()
    .where('tenantId', '=', tenantId)
    .where('supplierId', 'is not', null);
  if (supplierIds !== null) query = query.where('supplierId', 'in', [...supplierIds]);
  return (await query.execute()).map((row) => row.itemId);
}

/**
 * Every piece this store came to owe a Titip jual supplier for, or no longer owes, before
 * `beforeMs`: for `supplierIds`, or for every supplier. Their amounts add up to what is owed.
 */
export async function consignmentEntries(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  scope: CostScope,
  options: {
    readonly supplierIds?: readonly string[] | null;
    readonly beforeMs?: number;
  } = {},
): Promise<ConsignmentEntry[]> {
  const supplierIds = options.supplierIds ?? null;
  const beforeMs = options.beforeMs ?? Number.POSITIVE_INFINITY;
  const wanted = (supplierId: string) => supplierIds === null || supplierIds.includes(supplierId);
  const itemIds = await consignedItems(db, scope.tenantId, supplierIds);
  if (itemIds.length === 0) return [];
  const costed = await costedItems(db, scope, itemIds);
  const entries: ConsignmentEntry[] = [];
  for (const [itemId, { rows, fold }] of costed) {
    stockProfitOfItem(
      rows,
      fold,
      { fromMs: Number.NEGATIVE_INFINITY, beforeMs },
      (movement, line) => {
        // A late price on a priced receipt; Titip jual pieces never come in priced.
        if (line === 'repriced') return;
        for (const part of fold.owed.get(movement.id) ?? []) {
          if (!wanted(part.supplierId) || part.pieces === 0) continue;
          entries.push({
            id: movement.id,
            itemId,
            supplierId: part.supplierId,
            at: movement.at,
            kind: line,
            pieces: part.pieces,
            amount: part.amount,
          });
        }
      },
    );
  }
  // Kiriman this store sent: pieces an owner wrote off as lost on the way, or found again.
  for (const ids of chunks(itemIds)) {
    const settled = await db
      .selectFrom('inventoryTransferSettlementLines as l')
      .innerJoin('inventoryTransferSettlements as s', 's.id', 'l.settlementId')
      .innerJoin('inventoryTransfers as t', 't.id', 's.transferId')
      .innerJoin('inventoryMovements as m', (join) =>
        join
          .onRef('m.storeId', '=', 't.storeId')
          .onRef('m.useId', '=', 't.id')
          .onRef('m.itemId', '=', 'l.itemId')
          .on('m.kind', '=', 'sent')
          .on('m.useKind', '=', 'transfer'),
      )
      .select(['s.id', 's.at', 'l.itemId', 'l.outcome', 'l.qty', 'm.id as movementId'])
      .where('t.tenantId', '=', scope.tenantId)
      .where('t.storeId', '=', scope.storeId)
      .where('l.itemId', 'in', ids)
      .where('l.outcome', 'in', ['lost', 'found'])
      .execute();
    for (const row of settled) {
      const at = Number(row.at);
      const fold = costed.get(row.itemId)?.fold;
      const supplierId = fold?.consigned.get(row.movementId);
      const payout = fold?.at.get(row.movementId) ?? null;
      if (at >= beforeMs || supplierId === undefined || !wanted(supplierId) || payout === null) {
        continue;
      }
      const pieces = row.outcome === 'lost' ? Number(row.qty) : -Number(row.qty);
      entries.push({
        id: row.id,
        itemId: row.itemId,
        supplierId,
        at,
        kind: row.outcome === 'lost' ? 'lost' : 'found',
        pieces,
        amount: pieces * payout,
      });
    }
  }
  return entries;
}

/** What the store owes each Titip jual supplier for pieces gone before `beforeMs`, by supplier. */
export async function consignmentOwed(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  scope: CostScope,
  options: {
    readonly supplierIds?: readonly string[] | null;
    readonly beforeMs?: number;
  } = {},
): Promise<Map<string, number>> {
  const owed = new Map<string, number>();
  for (const entry of await consignmentEntries(db, scope, options)) {
    owed.set(entry.supplierId, (owed.get(entry.supplierId) ?? 0) + entry.amount);
  }
  return owed;
}
