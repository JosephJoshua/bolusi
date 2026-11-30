// The price list's margin check: a row whose part now costs so much that its price keeps less than
// the owner's minimum margin, with the price that would keep it. The part is learned from the
// store's past servisan: the one most often taken when that repair was the servisan's only one,
// on a phone the row prices. Its cost is the store's average now, so a dearer purchase shows here.
// Prices stay as they are until the owner takes the suggestion or keeps the price. Only whoever
// changes the list and may see part costs reads it.
import { z } from 'zod';

import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';

import { INVENTORY_PERMISSION, PART_USE_KINDS } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { costedItems } from '../inventory/use-costs.js';
import { chunks } from '../shared/chunks.js';
import { REPAIR_PERMISSION } from './constants.js';
import { catalogKeys } from './device-models.js';
import type { RecordedRepairType } from './intake-options.js';
import { priceRows, toPriceRow, type PriceRow } from './price-rows.js';
import type { RepairDatabase } from './schema.js';

type Qctx = QueryContext<RepairDatabase>;

/** How far back the parts a repair takes are learned from: half a year of a store's work. */
export const PRICE_PART_DAYS = 180;
/** A suggested price is rounded up to this, as the list's prices are written. */
export const PRICE_ROUNDING = 5_000;

export interface PriceMarginRow {
  /** The row's id. */
  readonly id: string;
  readonly row: PriceRow;
  /** The part its repairs took most often, by name. */
  readonly partName: string;
  /** What that part costs this store a piece now. */
  readonly cost: number;
  /** How many servisan the part was learned from. */
  readonly uses: number;
  /** The margin the price keeps now, whole percent rounded down. */
  readonly margin: number;
  /** The lowest price that keeps the owner's margin, rounded up. */
  readonly suggested: number;
  /** The owner's minimum margin it was checked against, whole percent. */
  readonly minimum: number;
}

/** The owner's minimum margin, whole percent; null while none is set. */
export interface PriceMarginSetting {
  readonly percent: number | null;
}

export const priceMarginInput = z.object({}).strict();
/** `since`: the earliest servisan to learn parts from, normally `PRICE_PART_DAYS` back. */
export const priceMarginsInput = z.object({ since: z.number().int().nonnegative() }).strict();

/** The margin a price keeps over a part cost, whole percent rounded down; below 0 at a loss. */
export function marginOf(price: number, cost: number): number {
  return Math.floor(((price - cost) * 100) / price);
}

/** The lowest price, rounded up to `PRICE_ROUNDING`, that keeps `percent` over `cost`. */
export function priceForMargin(cost: number, percent: number): number {
  const exact = Math.ceil((cost * 100) / (100 - percent));
  return Math.ceil(exact / PRICE_ROUNDING) * PRICE_ROUNDING;
}

/** A servisan as the margin check reads it: its phone's keys, its repairs and the parts it took. */
export interface PartTicket {
  readonly keys: readonly string[];
  readonly types: readonly Pick<RecordedRepairType, 'item' | 'grade'>[];
  readonly at: number;
  /** The parts it took and kept, by item id. */
  readonly items: readonly string[];
}

/**
 * The part each row's repair takes, learned from servisan with that repair alone on a phone the row
 * prices (any grade for a row that names none): the item most of them took, the latest on a tie.
 */
export function learnedParts(
  rows: readonly { readonly row: PriceRow; readonly keys: ReadonlySet<string> }[],
  tickets: readonly PartTicket[],
): Map<string, { itemId: string; uses: number }> {
  const out = new Map<string, { itemId: string; uses: number }>();
  for (const { row, keys } of rows) {
    const seen = new Map<string, { n: number; last: number }>();
    for (const ticket of tickets) {
      if (ticket.types.length !== 1 || ticket.items.length === 0) continue;
      const type = ticket.types[0]!;
      if (type.item !== row.repairType) continue;
      if (row.grade !== null && (type.grade?.item ?? null) !== row.grade) continue;
      if (!ticket.keys.some((key) => keys.has(key))) continue;
      for (const itemId of new Set(ticket.items)) {
        const count = seen.get(itemId) ?? { n: 0, last: 0 };
        seen.set(itemId, { n: count.n + 1, last: Math.max(count.last, ticket.at) });
      }
    }
    const best = [...seen].sort(
      ([a, x], [b, y]) => y.n - x.n || y.last - x.last || a.localeCompare(b),
    )[0];
    if (best !== undefined) out.set(row.id, { itemId: best[0], uses: best[1].n });
  }
  return out;
}

export async function priceMarginHandler(
  _input: z.output<typeof priceMarginInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceMarginSetting>> {
  if (!qctx.hasPermission(INVENTORY_PERMISSION.readCost)) {
    return { rows: [{ percent: null }], nextCursor: null };
  }
  const row = await qctx.db
    .selectFrom('repairPriceMargin')
    .select('percent')
    .where('tenantId', '=', qctx.tenantId)
    .executeTakeFirst();
  return { rows: [{ percent: row?.percent ?? null }], nextCursor: null };
}

export async function priceMarginsHandler(
  input: z.output<typeof priceMarginsInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceMarginRow>> {
  const { db, tenantId, storeId } = qctx;
  const none = { rows: [], nextCursor: null };
  // Part costs stay with those who may see them.
  if (storeId === null || !qctx.hasPermission(INVENTORY_PERMISSION.readCost)) return none;
  const setting = await db
    .selectFrom('repairPriceMargin')
    .select('percent')
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  const percent = setting?.percent ?? null;
  if (percent === null) return none;

  const rows = (await priceRows(qctx).execute()).map(toPriceRow);
  if (rows.length === 0) return none;
  const keyed = rows.map((row) => ({
    row,
    keys: new Set(
      row.models.flatMap((m) => catalogKeys(m.brand, m.model)).filter((key) => key !== ''),
    ),
  }));

  // The store's servisan of the last half year with a single repair, and the parts each kept.
  const { since } = input;
  const tickets = (
    await db
      .selectFrom('repairTickets')
      .select(['id', 'deviceBrand', 'deviceModel', 'repairTypesJson', 'createdAt'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('createdAt', '>=', since)
      .where('claimOfTicketId', 'is', null)
      .where('outcome', '!=', 'cancelled')
      .execute()
  ).filter((ticket) => (JSON.parse(ticket.repairTypesJson) as unknown[]).length === 1);
  if (tickets.length === 0) return none;
  const inventory = db as unknown as ReadonlyProjectionDb<InventoryDatabase>;
  const taken = new Map<string, Map<string, number>>();
  for (const ids of chunks(tickets.map((ticket) => ticket.id))) {
    const moves = await inventory
      .selectFrom('inventoryMovements')
      .select(['useId', 'itemId', 'qty'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('useKind', '=', PART_USE_KINDS[0])
      .where('useId', 'in', ids)
      .execute();
    for (const move of moves) {
      const items = taken.get(move.useId!) ?? new Map<string, number>();
      items.set(move.itemId, (items.get(move.itemId) ?? 0) + Number(move.qty));
      taken.set(move.useId!, items);
    }
  }
  const parts = learnedParts(
    keyed,
    tickets.map((ticket) => ({
      keys: catalogKeys(ticket.deviceBrand, ticket.deviceModel).filter((key) => key !== ''),
      types: JSON.parse(ticket.repairTypesJson) as RecordedRepairType[],
      at: Number(ticket.createdAt),
      // A take is negative; a part put back cancels it.
      items: [...(taken.get(ticket.id) ?? [])].filter(([, qty]) => qty < 0).map(([id]) => id),
    })),
  );
  if (parts.size === 0) return none;

  const itemIds = [...new Set([...parts.values()].map((part) => part.itemId))];
  const costs = await costedItems(inventory, { tenantId, storeId }, itemIds);
  const names = new Map<string, string>();
  for (const ids of chunks(itemIds)) {
    for (const item of await inventory
      .selectFrom('inventoryItems')
      .select(['id', 'name'])
      .where('tenantId', '=', tenantId)
      .where('id', 'in', ids)
      .execute()) {
      names.set(item.id, item.name);
    }
  }
  const kept = new Map<string, number>();
  for (const ids of chunks([...parts.keys()])) {
    for (const row of await db
      .selectFrom('repairPriceCostsKept')
      .select(['priceId', 'cost'])
      .where('tenantId', '=', tenantId)
      .where('priceId', 'in', ids)
      .execute()) {
      kept.set(row.priceId, Number(row.cost));
    }
  }

  const out: PriceMarginRow[] = [];
  for (const { row } of keyed) {
    const part = parts.get(row.id);
    if (part === undefined) continue;
    const cost = costs.get(part.itemId)?.fold.average ?? null;
    if (cost === null || cost <= 0) continue;
    // A price the owner kept at this cost or more asks again only once the part costs more.
    if (cost <= (kept.get(row.id) ?? 0)) continue;
    const margin = marginOf(row.amount, cost);
    if (margin >= percent) continue;
    out.push({
      id: row.id,
      row,
      partName: names.get(part.itemId) ?? '',
      cost,
      uses: part.uses,
      margin,
      suggested: priceForMargin(cost, percent),
      minimum: percent,
    });
  }
  // The thinnest margins first: the prices losing the most.
  out.sort((a, b) => a.margin - b.margin || a.id.localeCompare(b.id));
  return { rows: out, nextCursor: null };
}

export const priceMarginQuery = {
  name: 'priceMargin',
  permission: REPAIR_PERMISSION.managePrices,
  input: priceMarginInput,
  handler: priceMarginHandler,
} as const;

export const priceMarginsQuery = {
  name: 'priceMargins',
  permission: REPAIR_PERMISSION.managePrices,
  input: priceMarginsInput,
  handler: priceMarginsHandler,
} as const;
