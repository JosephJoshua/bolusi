// Where a store's parts come from, for smart reordering (reorder.ts): every supply a store asked
// for, from whom, when, when it first arrived, and what of it is still to come.
//
// As with stock sources (stock-source.ts), stock never reads another workflow's records. Inventory
// supplies Kiriman and Permintaan barang itself (below); purchasing supplies supplier orders; the
// composition root (`@bolusi/modules`) wires them. The same supplies are read on the device and on
// the server, so a part's numbers are the same everywhere.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from './schema.js';
import { requestWaits, waits } from './transfers/requests.js';
import { loadTransferStates, unanswered } from './transfers/state.js';

/** Who a supply comes from: a supplier, or the Gudang or store that sends it. */
export const REORDER_SOURCE_KINDS = ['supplier', 'store'] as const;
export type ReorderSourceKind = (typeof REORDER_SOURCE_KINDS)[number];

export interface ReorderSource {
  readonly kind: ReorderSourceKind;
  readonly id: string;
}

/** A source as one string, for maps: `supplier:<id>` or `store:<id>`. */
export function sourceKey(source: ReorderSource): string {
  return `${source.kind}:${source.id}`;
}

export interface ReorderSupply {
  readonly source: ReorderSource;
  /** A supplier's name now; null for a store, which the reader names from its own store list. */
  readonly name: string | null;
  /** Taken off the list (a supplier archived): never picked as where a part comes from next. */
  readonly retired: boolean;
  /**
   * Asked for: an order sent, a Permintaan made, a Kiriman sent. A draft not sent yet is not, so it
   * is never where a part last came from.
   */
  readonly asked: boolean;
  /** When it was asked for: an order sent, a Permintaan made, else a Kiriman sent. */
  readonly askedAt: number;
  /** When the first of it arrived; null while none has. */
  readonly arrivedAt: number | null;
  /** Every part on it, with what is still to come and what waits on a draft not yet sent. */
  readonly lines: readonly {
    readonly itemId: string;
    readonly coming: number;
    readonly drafted: number;
  }[];
}

export interface ReorderSupplyInput {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each source types its own tables
  readonly db: Kysely<any>;
  readonly tenantId: string;
  /** The store being restocked. */
  readonly storeId: string;
  /** Supplies asked for from this time on, and any older one still open. */
  readonly since: number;
}

export interface ReorderSupplySource {
  supplies(input: ReorderSupplyInput): Promise<readonly ReorderSupply[]>;
  /** Every place this source knows by name, so a pinned one is named before it ever supplied. */
  places?(input: Pick<ReorderSupplyInput, 'db' | 'tenantId'>): Promise<readonly ReorderPlace[]>;
}

/** A place parts can come from, named; `retired` when taken off the list. */
export interface ReorderPlace extends ReorderSource {
  readonly name: string;
  readonly retired: boolean;
}

/**
 * Where a part usually comes from, by the supplies that brought or will bring it: the last one asked,
 * but never a place taken off the list or a draft. One Kiriman does not make a store the source (an
 * idle piece asked for once before buying, or sent over): it is once the part's last two supplies
 * came from it, or for a Gudang once no supplier is known. A Gudang is never supplied by a store:
 * what a store sends there is sent back.
 */
export function usualSupply(
  supplies: readonly ReorderSupply[],
  storeId: string,
  gudangs: ReadonlySet<string>,
): ReorderSupply | undefined {
  const [last, before, ...rest] = supplies
    .filter(
      ({ asked, retired, source }) =>
        asked &&
        !retired &&
        !(source.kind === 'store' && gudangs.has(storeId) && !gudangs.has(source.id)),
    )
    .sort((a, b) => b.askedAt - a.askedAt);
  if (last === undefined || last.source.kind === 'supplier') return last;
  if (before !== undefined && sourceKey(before.source) === sourceKey(last.source)) return last;
  const supplier = [before, ...rest].find((one) => one?.source.kind === 'supplier');
  return supplier ?? (gudangs.has(last.source.id) ? last : undefined);
}

type Db = Kysely<InventoryDatabase>;

/**
 * Kiriman sent to this store and Permintaan barang it made. A Kiriman that answered a Permintaan is
 * counted from when it was asked for; one still waiting is coming as asked.
 */
export const transferSupplies: ReorderSupplySource = {
  async supplies({ db, tenantId, storeId, since }) {
    const store = db as Db;
    const requests = await store
      .selectFrom('inventoryStockRequests')
      .select(['fromStoreId', 'linesJson', 'createdAt', 'transferId', waits])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where((eb) => eb.or([requestWaits(eb), eb('createdAt', '>=', since)]))
      .execute();
    const askedFor = new Map<string, number>();
    for (const request of requests) {
      if (request.transferId !== null) {
        askedFor.set(request.transferId, Number(request.createdAt));
      }
    }
    const transfers = await store
      .selectFrom('inventoryTransfers')
      .select('id')
      .where('tenantId', '=', tenantId)
      .where('toStoreId', '=', storeId)
      .execute();
    const states = await loadTransferStates(
      store,
      tenantId,
      transfers.map((row) => row.id),
    );
    const firstArrival = await firstArrivals(store, tenantId, storeId, [...states.keys()]);
    const out: ReorderSupply[] = [];
    for (const state of states.values()) {
      const open = state.stage === 'sent' || state.stage === 'partial';
      // A cancelled one supplied nothing, unless parts of it have to be placed again.
      if (state.cancelled && !open) continue;
      // Broken parts sent back to a Gudang restock nothing.
      if (state.place === 'rusak') continue;
      const askedAt = askedFor.get(state.id) ?? state.sentAt;
      if (!open && askedAt < since) continue;
      out.push({
        source: { kind: 'store', id: state.fromStoreId },
        name: null,
        retired: false,
        asked: true,
        askedAt,
        arrivedAt: firstArrival.get(state.id) ?? null,
        lines: state.lines.map((line) => ({
          itemId: line.itemId,
          coming: open ? unanswered(line) : 0,
          drafted: 0,
        })),
      });
    }
    for (const request of requests) {
      if (Number(request.waits) === 0) continue;
      const lines = JSON.parse(request.linesJson) as readonly { itemId: string; qty: number }[];
      out.push({
        source: { kind: 'store', id: request.fromStoreId },
        name: null,
        retired: false,
        asked: true,
        askedAt: Number(request.createdAt),
        arrivedAt: null,
        lines: lines.map((line) => ({ itemId: line.itemId, coming: line.qty, drafted: 0 })),
      });
    }
    return out;
  },
};

/** When each Kiriman's first arrival (not voided) was recorded here. */
async function firstArrivals(
  db: Db,
  tenantId: string,
  storeId: string,
  transferIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < transferIds.length; i += 500) {
    const rows = await db
      .selectFrom('inventoryTransferArrivals')
      .select(['transferId', (eb) => eb.fn.min<number | string>('at').as('at')])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('voidedAt', 'is', null)
      .where('transferId', 'in', transferIds.slice(i, i + 500))
      .groupBy('transferId')
      .execute();
    for (const row of rows) out.set(row.transferId, Number(row.at));
  }
  return out;
}
