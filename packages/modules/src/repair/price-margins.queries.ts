// The price list's margin check: a row whose part now costs so much that its price keeps less than
// the owner's minimum margin, with the price that would keep it. The part is learned from the
// store's past servisan: the one most often taken when that repair was the servisan's only one,
// on a phone the row prices. Its cost is the store's average now, so a dearer purchase shows here.
// The owner may name a row's part instead, and that part is watched whether or not servisan took
// it. Prices stay as they are until the owner takes the suggestion or keeps the price. Only whoever
// changes the list and may see part costs reads it.
import { z } from 'zod';

import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';

import { INVENTORY_PERMISSION, PART_USE_KINDS } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import {
  itemsFittingHandler,
  listItemsHandler,
  listItemsInput,
  type ItemRow,
} from '../inventory/queries.js';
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
  /** The part it watches: the one its repairs took most often, or the one the owner named. */
  readonly itemId: string;
  readonly partName: string;
  /** What that part costs this store a piece now. */
  readonly cost: number;
  /** How many servisan the part was learned from; null when the owner named it. */
  readonly uses: number | null;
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
/** One row's part, for the price form and the part picker. */
export const pricePartInput = z
  .object({ priceId: z.string().min(1), since: z.number().int().nonnegative() })
  .strict();

/** The part a row's margin watches, and what it costs this store now. */
export interface PricePart {
  readonly priceId: string;
  readonly itemId: string;
  readonly partName: string;
  /** Null while this store has no bought piece to price it by. */
  readonly cost: number | null;
  /** How many servisan the part was learned from; null when the owner named it. */
  readonly uses: number | null;
}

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
  const parts = await rowParts(qctx, storeId, rows, input.since);

  const out: PriceMarginRow[] = [];
  for (const row of rows) {
    const part = parts.get(row.id);
    if (part === undefined || part.cost === null || part.cost <= 0) continue;
    const { cost } = part;
    // A price the owner kept at this cost or more asks again only once the part costs more.
    if (cost <= (part.keptCost ?? 0)) continue;
    const margin = marginOf(row.amount, cost);
    if (margin >= percent) continue;
    out.push({
      id: row.id,
      row,
      itemId: part.itemId,
      partName: part.partName,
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

export async function pricePartHandler(
  input: z.output<typeof pricePartInput>,
  qctx: Qctx,
): Promise<QueryPage<PricePart>> {
  const { storeId } = qctx;
  if (storeId === null || !qctx.hasPermission(INVENTORY_PERMISSION.readCost)) {
    return { rows: [], nextCursor: null };
  }
  const rows = (await priceRows(qctx).where('p.id', '=', input.priceId).execute()).map(toPriceRow);
  const part = (await rowParts(qctx, storeId, rows, input.since)).get(input.priceId);
  if (part === undefined) return { rows: [], nextCursor: null };
  const { priceId, itemId, partName, cost, uses } = part;
  return { rows: [{ priceId, itemId, partName, cost, uses }], nextCursor: null };
}

/**
 * The part each row watches, priced for this store: the one the owner named, else the one learned
 * from the store's servisan since `since`. With the cost the owner last kept the price at.
 */
async function rowParts(
  qctx: Qctx,
  storeId: string,
  rows: readonly PriceRow[],
  since: number,
): Promise<Map<string, PricePart & { keptCost: number | null }>> {
  const { db, tenantId } = qctx;
  const out = new Map<string, PricePart & { keptCost: number | null }>();
  if (rows.length === 0) return out;
  const chosen = new Map<string, { itemId: string | null; keptCost: number | null }>();
  for (const ids of chunks(rows.map((row) => row.id))) {
    for (const row of await db
      .selectFrom('repairPriceParts')
      .select(['priceId', 'itemId', 'keptCost'])
      .where('tenantId', '=', tenantId)
      .where('priceId', 'in', ids)
      .execute()) {
      chosen.set(row.priceId, {
        itemId: row.itemId,
        keptCost: row.keptCost === null ? null : Number(row.keptCost),
      });
    }
  }
  const named = new Map<string, { itemId: string; uses: number | null }>();
  for (const [priceId, { itemId }] of chosen) {
    if (itemId !== null) named.set(priceId, { itemId, uses: null });
  }
  const unnamed = rows.filter((row) => !named.has(row.id));
  const learned = unnamed.length === 0 ? new Map() : await learnRows(qctx, storeId, unnamed, since);
  const parts = new Map<string, { itemId: string; uses: number | null }>([...learned, ...named]);
  if (parts.size === 0) return out;

  const inventory = qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>;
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
  for (const [priceId, part] of parts) {
    const cost = costs.get(part.itemId)?.fold.average ?? null;
    out.set(priceId, {
      priceId,
      itemId: part.itemId,
      partName: names.get(part.itemId) ?? '',
      cost: cost === null || cost <= 0 ? null : cost,
      uses: part.uses,
      keptCost: chosen.get(priceId)?.keptCost ?? null,
    });
  }
  return out;
}

/** The parts learned for `rows` from the store's single-repair servisan since `since`. */
async function learnRows(
  qctx: Qctx,
  storeId: string,
  rows: readonly PriceRow[],
  since: number,
): Promise<Map<string, { itemId: string; uses: number }>> {
  const { db, tenantId } = qctx;
  const keyed = rows.map((row) => ({
    row,
    keys: new Set(
      row.models.flatMap((m) => catalogKeys(m.brand, m.model)).filter((key) => key !== ''),
    ),
  }));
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
  if (tickets.length === 0) return new Map();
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
  return learnedParts(
    keyed,
    tickets.map((ticket) => ({
      keys: catalogKeys(ticket.deviceBrand, ticket.deviceModel).filter((key) => key !== ''),
      types: JSON.parse(ticket.repairTypesJson) as RecordedRepairType[],
      at: Number(ticket.createdAt),
      // A take is negative; a part put back cancels it.
      items: [...(taken.get(ticket.id) ?? [])].filter(([, qty]) => qty < 0).map(([id]) => id),
    })),
  );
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

/** Parts the owner may name for a row: those fitting its phones, or those matching `text`. */
export const pricePartChoicesInput = z
  .object({ priceId: z.string().min(1), text: z.string().trim().max(200).default('') })
  .strict();

/** A part to choose, with what it costs this store a piece now (null while none was bought). */
export interface PricePartChoice extends ItemRow {
  readonly cost: number | null;
}

const PART_CHOICES = 20;

export async function pricePartChoicesHandler(
  input: z.output<typeof pricePartChoicesInput>,
  qctx: Qctx,
): Promise<QueryPage<PricePartChoice>> {
  const { storeId, tenantId } = qctx;
  if (storeId === null || !qctx.hasPermission(INVENTORY_PERMISSION.readCost)) {
    return { rows: [], nextCursor: null };
  }
  const inventory = qctx.db as unknown as ReadonlyProjectionDb<InventoryDatabase>;
  const iqctx = { ...qctx, db: inventory } as unknown as QueryContext<InventoryDatabase>;
  let items: ItemRow[] = [];
  if (input.text === '') {
    const rows = (await priceRows(qctx).where('p.id', '=', input.priceId).execute()).map(
      toPriceRow,
    );
    const seen = new Map<string, ItemRow>();
    for (const { brand, model } of rows[0]?.models ?? []) {
      const fit = await itemsFittingHandler({ brand, model, limit: PART_CHOICES }, iqctx);
      for (const item of fit.rows) seen.set(item.id, item);
    }
    items = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, PART_CHOICES);
  } else {
    const found = await listItemsHandler(
      listItemsInput.parse({ text: input.text, partsOnly: true, limit: PART_CHOICES }),
      iqctx,
    );
    items = [...found.rows];
  }
  const costs = await costedItems(
    inventory,
    { tenantId, storeId },
    items.map((item) => item.id),
  );
  return {
    rows: items.map((item) => {
      const cost = costs.get(item.id)?.fold.average ?? null;
      return { ...item, cost: cost === null || cost <= 0 ? null : cost };
    }),
    nextCursor: null,
  };
}

export const pricePartChoicesQuery = {
  name: 'pricePartChoices',
  permission: REPAIR_PERMISSION.managePrices,
  input: pricePartChoicesInput,
  handler: pricePartChoicesHandler,
} as const;

/** Every row of the list with the part it watches, for the owner to look over. */
export const pricePartsInput = z.object({ since: z.number().int().nonnegative() }).strict();

export interface PricePartRow {
  readonly id: string;
  readonly row: PriceRow;
  /** Null while the row has no part: no servisan taught one and none was named. */
  readonly part: PricePart | null;
}

export async function pricePartsHandler(
  input: z.output<typeof pricePartsInput>,
  qctx: Qctx,
): Promise<QueryPage<PricePartRow>> {
  const { storeId } = qctx;
  if (storeId === null || !qctx.hasPermission(INVENTORY_PERMISSION.readCost)) {
    return { rows: [], nextCursor: null };
  }
  const rows = (await priceRows(qctx).execute()).map(toPriceRow);
  const parts = await rowParts(qctx, storeId, rows, input.since);
  return {
    rows: rows.map((row) => {
      const part = parts.get(row.id);
      return {
        id: row.id,
        row,
        part:
          part === undefined
            ? null
            : {
                priceId: part.priceId,
                itemId: part.itemId,
                partName: part.partName,
                cost: part.cost,
                uses: part.uses,
              },
      };
    }),
    nextCursor: null,
  };
}

export const pricePartsQuery = {
  name: 'priceParts',
  permission: REPAIR_PERMISSION.managePrices,
  input: pricePartsInput,
  handler: pricePartsHandler,
} as const;

export const pricePartQuery = {
  name: 'pricePart',
  permission: REPAIR_PERMISSION.managePrices,
  input: pricePartInput,
  handler: pricePartHandler,
} as const;
