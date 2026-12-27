// Which supplier a used piece came from, said only when it is certain. Stock keeps no batches, so a
// piece could be from any supplier that brought the part since the store last had none of it. With
// one supplier in that time it is theirs; with two, or with pieces nobody brought in (opening stock,
// a count that found more), nobody can say. Pieces sent to another store carry what they could be.
import type { TenantDb } from '@bolusi/db-server';
import { placeQty } from '@bolusi/modules/inventory';

/** One change to what a store holds of a part. */
export interface SourcedMove {
  readonly id: string;
  readonly storeId: string;
  readonly at: number;
  readonly kind: string;
  readonly useId: string | null;
  /** What it changed the usable stock by. */
  readonly qty: number;
  /** What it changed Rusak by. */
  readonly rusak: number;
  /** For a count of the shelf, how many were there: the stock from then on. Null otherwise. */
  readonly counted: number | null;
}

/** What the stock's own records say of where pieces came from, by the id a movement is filed under. */
export interface StockSources {
  /** The supplier behind a delivery, a replacement or pieces left on consignment. */
  readonly supplierOf: ReadonlyMap<string, string>;
  /** The Kiriman behind an arrival, a cancel or a settlement, or the return a cancel took back. */
  readonly transferOf: ReadonlyMap<string, string>;
  /** Deliveries and arrivals recorded by mistake: they never brought anything. */
  readonly voided: ReadonlySet<string>;
}

/** Pieces nobody can name a supplier for. */
const UNKNOWN = '';

/** The supplier of the pieces each movement took off the shelf, or null where it is not certain. */
export function takenFrom(
  moves: readonly SourcedMove[],
  sources: StockSources,
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  /** By store: pieces on the shelf, and who they could be from since there were last none. */
  const shelves = new Map<string, { held: number; from: Set<string> }>();
  /** The same for the pieces each store put aside in Rusak. */
  const aside = new Map<string, { held: number; from: Set<string> }>();
  /** Who the pieces that left could be from, by what they left for (a servisan, a sale, a Kiriman). */
  const left = new Map<string, ReadonlySet<string>>();
  const leaves = (useId: string, from: ReadonlySet<string>): void => {
    // Two takes for one servisan may be from two lots: a piece put back could be from either.
    const could = from.size === 0 ? [UNKNOWN] : from;
    left.set(useId, new Set([...(left.get(useId) ?? []), ...could]));
  };
  /** Who pieces that came in could be from, by the record that brought them. */
  const broughtBy = (useId: string | null): Iterable<string> => {
    if (useId === null) return [UNKNOWN];
    const supplier = sources.supplierOf.get(useId);
    if (supplier !== undefined) return [supplier];
    return left.get(sources.transferOf.get(useId) ?? useId) ?? [UNKNOWN];
  };
  const ordered = [...moves].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  for (const move of ordered) {
    if (move.useId !== null && sources.voided.has(move.useId)) continue;
    const shelf = shelves.get(move.storeId) ?? { held: 0, from: new Set<string>() };
    shelves.set(move.storeId, shelf);
    const rusak = aside.get(move.storeId) ?? { held: 0, from: new Set<string>() };
    aside.set(move.storeId, rusak);
    if (move.rusak > 0) {
      for (const one of move.qty < 0 ? shelf.from : broughtBy(move.useId)) rusak.from.add(one);
    } else if (move.rusak < 0 && move.qty === 0 && move.useId !== null) {
      // Broken pieces going back to a Gudang, or to their supplier.
      leaves(move.useId, rusak.from);
    }
    if (move.counted !== null) {
      // A count says what is there, whatever the device that counted thought was: only what stock
      // lacked is from nobody knows where.
      if (move.counted > Math.max(0, shelf.held)) shelf.from.add(UNKNOWN);
      shelf.held = move.counted;
      if (shelf.held <= 0) shelf.from.clear();
      continue;
    }
    if (move.qty < 0) {
      const [only] = shelf.from;
      out.set(
        move.id,
        shelf.from.size === 1 && only !== undefined && only !== UNKNOWN ? only : null,
      );
      if (move.useId !== null) leaves(move.useId, shelf.from);
    } else if (move.qty > 0) {
      const known = move.useId !== null && sources.supplierOf.has(move.useId);
      for (const one of move.rusak < 0 && !known ? rusak.from : broughtBy(move.useId)) {
        shelf.from.add(one);
      }
    }
    rusak.held += move.rusak;
    if (rusak.held <= 0) rusak.from.clear();
    shelf.held += move.qty;
    if (shelf.held <= 0) shelf.from.clear();
  }
  return out;
}

/** The certain supplier of every take of these parts, over every store and all their history. */
export async function takenSuppliers(
  db: TenantDb,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  const out = new Map<string, string | null>();
  if (itemIds.length === 0) return out;
  const rows = await db
    .selectFrom('inventoryMovements')
    .select([
      'id',
      'storeId',
      'itemId',
      'at',
      'kind',
      'useKind',
      'useId',
      'qty',
      'place',
      'counted',
    ])
    .select('fromPlace')
    .where('itemId', 'in', [...itemIds])
    .execute();
  const useIds = (kinds: readonly string[]) => [
    ...new Set(
      rows
        .filter((row) => row.useKind !== null && kinds.includes(row.useKind))
        .flatMap((row) => (row.useId === null ? [] : [row.useId])),
    ),
  ];
  const supplierOf = new Map<string, string>();
  const transferOf = new Map<string, string>();
  const voided = new Set<string>();

  const receiptIds = useIds(['purchase_receipt']);
  if (receiptIds.length > 0) {
    for (const row of await db
      .selectFrom('purchasingReceipts as r')
      .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
      .select(['r.id', 'r.voidedAt', 'o.supplierId'])
      .where('r.id', 'in', receiptIds)
      .execute()) {
      supplierOf.set(row.id, row.supplierId);
      if (row.voidedAt !== null) voided.add(row.id);
    }
  }
  const returnIds = useIds(['return_replacement', 'return_refused', 'return_cancelled']);
  if (returnIds.length > 0) {
    for (const row of await db
      .selectFrom('purchasingReturnSettlements as s')
      .innerJoin('purchasingReturns as r', 'r.id', 's.returnId')
      .select(['s.id', 's.returnId', 's.outcome', 'r.supplierId'])
      .where('s.id', 'in', returnIds)
      .execute()) {
      // A cancelled return never reached its supplier: the pieces keep the one they left with.
      if (row.outcome === 'cancelled') transferOf.set(row.id, row.returnId);
      else supplierOf.set(row.id, row.supplierId);
    }
    for (const row of await db
      .selectFrom('purchasingReturnUndone')
      .select('id')
      .where('id', 'in', returnIds)
      .execute()) {
      voided.add(row.id);
    }
  }
  const consignmentIds = useIds(['consignment_receipt']);
  if (consignmentIds.length > 0) {
    for (const row of await db
      .selectFrom('purchasingConsignmentMoves')
      .select(['id', 'supplierId'])
      .where('id', 'in', consignmentIds)
      .execute()) {
      supplierOf.set(row.id, row.supplierId);
    }
  }
  const arrivalIds = useIds(['transfer_arrival']);
  if (arrivalIds.length > 0) {
    for (const row of await db
      .selectFrom('inventoryTransferArrivals')
      .select(['id', 'transferId', 'voidedAt'])
      .where('id', 'in', arrivalIds)
      .execute()) {
      transferOf.set(row.id, row.transferId);
      if (row.voidedAt !== null) voided.add(row.id);
    }
  }
  const settlementIds = useIds(['transfer_settlement']);
  if (settlementIds.length > 0) {
    for (const row of await db
      .selectFrom('inventoryTransferSettlements')
      .select(['id', 'transferId'])
      .where('id', 'in', settlementIds)
      .execute()) {
      transferOf.set(row.id, row.transferId);
    }
  }

  const byItem = new Map<string, SourcedMove[]>();
  for (const row of rows) {
    const of = byItem.get(row.itemId) ?? [];
    byItem.set(row.itemId, of);
    of.push({
      id: row.id,
      storeId: row.storeId,
      at: Number(row.at),
      kind: row.kind,
      useId: row.useId,
      qty: placeQty({ qty: Number(row.qty), place: row.place, fromPlace: row.fromPlace }, 'stock'),
      rusak: placeQty(
        { qty: Number(row.qty), place: row.place, fromPlace: row.fromPlace },
        'rusak',
      ),
      counted: row.kind === 'counted' && row.place === 'stock' ? Number(row.counted ?? 0) : null,
    });
  }
  for (const moves of byItem.values()) {
    for (const [id, supplier] of takenFrom(moves, { supplierOf, transferOf, voided })) {
      out.set(id, supplier);
    }
  }
  return out;
}
