// Where a stock opname stands, read from its records: its counts, the recounts asked, and the
// store's stock moves. Nothing here is stored. The rules, the queries and the screens read it through
// this one fold, so a screen never offers what the rules refuse.
//
// Each part's difference is its latest count less what the store had when it was counted: the moment
// it was saved on a device, or when its paper sheet was printed. The store keeps working while it is
// counted, so stock at that moment is the latest stock count before it plus every move after that
// count up to it, the same reading as stock itself (queries.ts `stockByPart`). A part nobody counted
// is judged at the moment counting ended.
//
// A part's usable stock and its Rusak pieces are counted apart, each against what that place had. A
// recount is of the part: every place of it that was counted, by someone else.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { chunks } from '../../shared/chunks.js';
import {
  OPNAME_USE_KIND,
  placeQty,
  type MovementKind,
  type OpnameStage,
  type StockPlace,
} from '../constants.js';
import { consignmentTermsOf } from '../consignment.js';
import { foldCost, OWN_ITEM, type CostMovement } from '../cost.js';
import type { InventoryDatabase } from '../schema.js';

type Db = ReadonlyProjectionDb<InventoryDatabase>;

export interface OpnameHead {
  readonly id: string;
  readonly storeId: string;
  readonly opnameNumber: string;
  /** Null for the whole store. */
  readonly categoryIds: readonly string[] | null;
  readonly note: string | null;
  readonly stage: OpnameStage;
  readonly startedBy: string;
  readonly startedAt: number;
  readonly submittedBy: string | null;
  readonly submittedAt: number | null;
  readonly closedBy: string | null;
  readonly closedAt: number | null;
  /** Its approver's note once closed; while open, the note its last recount was asked with. */
  readonly closeNote: string | null;
  readonly missingAsZero: boolean;
  /** How many stock changes its approval makes; null before approval. */
  readonly adjusted: number | null;
}

export interface OpnameCount {
  readonly id: string;
  readonly itemId: string;
  /** The part's usable stock, or its Rusak pieces: each is counted on its own. */
  readonly place: StockPlace;
  readonly counted: number;
  readonly countedAt: number;
  readonly sheetId: string | null;
  readonly userId: string;
  readonly at: number;
}

export interface OpnameRecount {
  readonly itemId: string;
  readonly askedBy: string;
  readonly askedAt: number;
  readonly fromUser: string | null;
}

function parseIds(value: string | null): readonly string[] | null {
  if (value === null) return null;
  const parsed: unknown = JSON.parse(value);
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
}

export async function loadOpnameHead(
  db: Db,
  tenantId: string,
  opnameId: string,
): Promise<OpnameHead | undefined> {
  const row = await db
    .selectFrom('inventoryOpnames')
    .selectAll()
    .where('tenantId', '=', tenantId)
    .where('id', '=', opnameId)
    .executeTakeFirst();
  return row === undefined ? undefined : toHead(row);
}

export function toHead(row: InventoryDatabase['inventoryOpnames']): OpnameHead {
  return {
    id: row.id,
    storeId: row.storeId,
    opnameNumber: row.opnameNumber,
    categoryIds: parseIds(row.categoryIds),
    note: row.note,
    stage: row.stage as OpnameStage,
    startedBy: row.startedBy,
    startedAt: Number(row.startedAt),
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt === null ? null : Number(row.submittedAt),
    closedBy: row.closedBy,
    closedAt: row.closedAt === null ? null : Number(row.closedAt),
    closeNote: row.closeNote,
    missingAsZero: Number(row.missingAsZero) === 1,
    adjusted: row.adjusted === null ? null : Number(row.adjusted),
  };
}

/** Whether an opname is still open: being counted, or waiting for approval. */
export function opnameOpen(head: Pick<OpnameHead, 'stage'>): boolean {
  return head.stage === 'counting' || head.stage === 'submitted';
}

/** The store's open opname, if any. A store counts one at a time. */
export async function openOpnameIn(
  db: Db,
  tenantId: string,
  storeId: string,
): Promise<OpnameHead | undefined> {
  const row = await db
    .selectFrom('inventoryOpnames')
    .selectAll()
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('stage', 'in', ['counting', 'submitted'])
    .orderBy('startedAt', 'desc')
    .executeTakeFirst();
  return row === undefined ? undefined : toHead(row);
}

/** Every count in the opname, oldest first. */
export async function opnameCounts(
  db: Db,
  tenantId: string,
  opnameId: string,
  itemId?: string,
): Promise<OpnameCount[]> {
  let query = db
    .selectFrom('inventoryOpnameCounts')
    .selectAll()
    .where('tenantId', '=', tenantId)
    .where('opnameId', '=', opnameId);
  if (itemId !== undefined) query = query.where('itemId', '=', itemId);
  const rows = await query.orderBy('at').orderBy('id').execute();
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    place: row.place as StockPlace,
    counted: Number(row.counted),
    countedAt: Number(row.countedAt),
    sheetId: row.sheetId,
    userId: row.userId,
    at: Number(row.at),
  }));
}

/**
 * Each part's latest count of `place`: a later count of the same part there replaces the earlier
 * one. Null for the latest of either place: who last counted the part, for its recount.
 */
export function latestCounts(
  counts: readonly OpnameCount[],
  place: StockPlace | null = 'stock',
): Map<string, OpnameCount> {
  const out = new Map<string, OpnameCount>();
  for (const count of counts) {
    if (place !== null && count.place !== place) continue;
    const held = out.get(count.itemId);
    if (held === undefined || count.at > held.at || (count.at === held.at && count.id > held.id)) {
      out.set(count.itemId, count);
    }
  }
  return out;
}

export async function opnameRecounts(
  db: Db,
  tenantId: string,
  opnameId: string,
): Promise<Map<string, OpnameRecount>> {
  const rows = await db
    .selectFrom('inventoryOpnameRecounts')
    .selectAll()
    .where('tenantId', '=', tenantId)
    .where('opnameId', '=', opnameId)
    .execute();
  return new Map(
    rows.map((row) => [
      row.itemId,
      {
        itemId: row.itemId,
        askedBy: row.askedBy,
        askedAt: Number(row.askedAt),
        fromUser: row.fromUser,
      },
    ]),
  );
}

/**
 * Whether a recount is done in one place: counted again on the shelf after it was asked. Anyone may, as a store
 * can have one person who counts; `countedTwice` then tells the approver.
 */
function recountDone(recount: OpnameRecount, latest: OpnameCount | undefined): boolean {
  return (
    latest !== undefined &&
    latest.at > recount.askedAt &&
    // One typed from a sheet printed before the ask (its device had not heard) is no recount.
    (latest.sheetId === null || sheetCovers(latest.countedAt, recount.askedAt))
  );
}

/**
 * Whether the count that stands is by the person whose count of that place was sent back, so no
 * second person ever looked: `counts` are the part's, in one place.
 */
function countedTwice(
  recount: OpnameRecount | undefined,
  counts: readonly OpnameCount[],
  itemId: string,
): boolean {
  if (recount === undefined) return false;
  const last = latestCounts(counts, null).get(itemId);
  const sentBack = latestCounts(
    counts.filter((count) => count.at <= recount.askedAt),
    null,
  ).get(itemId);
  return recountDone(recount, last) && last?.userId === sentBack?.userId;
}

export interface ScopeItem {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly archived: boolean;
  readonly createdAt: number;
}

/**
 * The parts an opname counts: every part on the list but Jasa, or those of its categories. Archived parts are
 * included: one still on the shelf is still stock.
 */
export async function scopeItems(
  db: Db,
  tenantId: string,
  categoryIds: readonly string[] | null,
): Promise<ScopeItem[]> {
  if (categoryIds !== null && categoryIds.length === 0) return [];
  let query = db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'code', 'barcode', 'categoryId', 'archived', 'createdAt'])
    .where('tenantId', '=', tenantId)
    // Jasa keeps no stock to count.
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('inventoryCategories as c')
            .select('c.id')
            .whereRef('c.id', '=', 'inventoryItems.categoryId')
            .where('c.service', '=', 1),
        ),
      ),
    );
  if (categoryIds !== null) query = query.where('categoryId', 'in', categoryIds);
  const rows = await query.execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    barcode: row.barcode,
    categoryId: row.categoryId,
    archived: Number(row.archived) === 1,
    createdAt: Number(row.createdAt),
  }));
}

/** Whether a part is counted by an opname of these categories (null: the whole store). */
export function inScope(
  categoryIds: readonly string[] | null,
  item: { readonly categoryId: string | null },
): boolean {
  return (
    categoryIds === null || (item.categoryId !== null && categoryIds.includes(item.categoryId))
  );
}

export interface StoreMovement {
  readonly id: string;
  readonly itemId: string;
  readonly kind: MovementKind;
  readonly qty: number;
  readonly place: StockPlace;
  readonly fromPlace: StockPlace | null;
  readonly counted: number | null;
  readonly useKind: string | null;
  readonly useId: string | null;
  readonly at: number;
}

/** The store's movements of these parts, in every place, by part. */
export async function storeMovements(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  itemIds: readonly string[],
): Promise<Map<string, StoreMovement[]>> {
  const out = new Map<string, StoreMovement[]>();
  for (const ids of chunks([...new Set(itemIds)])) {
    const rows = await db
      .selectFrom('inventoryMovements')
      .select([
        'id',
        'itemId',
        'kind',
        'qty',
        'place',
        'fromPlace',
        'counted',
        'useKind',
        'useId',
        'at',
      ])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('itemId', 'in', ids)
      .execute();
    for (const row of rows) {
      const list = out.get(row.itemId) ?? [];
      list.push({
        id: row.id,
        itemId: row.itemId,
        kind: row.kind as MovementKind,
        qty: Number(row.qty),
        place: row.place as StockPlace,
        fromPlace: row.fromPlace as StockPlace | null,
        counted: row.counted === null ? null : Number(row.counted),
        useKind: row.useKind,
        useId: row.useId,
        at: Number(row.at),
      });
      out.set(row.itemId, list);
    }
  }
  return out;
}

/** When an uncounted part is judged: when counting ended, or as it stands while it is counted. */
export function uncountedAtOf(head: Pick<OpnameHead, 'stage' | 'submittedAt'>): number {
  return head.stage === 'counting' || head.submittedAt === null
    ? Number.MAX_SAFE_INTEGER
    : head.submittedAt;
}

/**
 * The parts an opname lists to count, of those in its scope: every part on the list, and an archived
 * one while the store has pieces of it, so "Jadikan 0" never writes off a part nobody could count. A
 * closed opname lists what the store had by then: a part added since is not in it.
 */
export function listedItems<T extends Pick<ScopeItem, 'id' | 'archived' | 'createdAt'>>(
  items: readonly T[],
  head: Pick<OpnameHead, 'id' | 'stage' | 'submittedAt' | 'closedAt'>,
  counted: { has(itemId: string): boolean },
  /** The store's moves of the archived parts. */
  movements: ReadonlyMap<string, readonly StoreMovement[]>,
): T[] {
  const at = uncountedAtOf(head);
  const held = (itemId: string): boolean =>
    (['stock', 'rusak'] as const).some(
      (place) => stockAt(movements.get(itemId) ?? [], at, head.id, place) !== 0,
    );
  return items.filter(
    (item) =>
      counted.has(item.id) ||
      ((head.closedAt === null || item.createdAt <= head.closedAt) &&
        (!item.archived || held(item.id))),
  );
}

function after(a: StoreMovement, b: StoreMovement): boolean {
  return a.at > b.at || (a.at === b.at && a.id > b.id);
}

/**
 * What the store had of a part in `place` at `at`: its latest count of that place by then, plus
 * every other move in or out of it after that count up to `at`. The opname's own adjustments are
 * left out, so its differences read the same before and after it is approved.
 */
export function stockAt(
  movements: readonly StoreMovement[],
  at: number,
  opnameId: string,
  place: StockPlace = 'stock',
): number {
  const until = movements.filter(
    (m) => m.at <= at && !(m.useKind === OPNAME_USE_KIND && m.useId === opnameId),
  );
  let latest: StoreMovement | undefined;
  for (const m of until) {
    if (m.kind === 'counted' && m.place === place && (latest === undefined || after(m, latest))) {
      latest = m;
    }
  }
  let stock = latest?.counted ?? 0;
  for (const m of until) {
    if (m.kind !== 'counted' && (latest === undefined || after(m, latest))) {
      stock += placeQty(m, place);
    }
  }
  return stock;
}

/**
 * The moves (other than counts) in or out of `place` between `from` and `to`: a sheet's part that
 * moved before entry.
 */
export function movedBetween(
  movements: readonly StoreMovement[],
  from: number,
  to: number,
  place: StockPlace = 'stock',
): number {
  return movements.filter(
    (m) => m.kind !== 'counted' && m.at > from && m.at <= to && placeQty(m, place) !== 0,
  ).length;
}

/**
 * The counts, each the latest of its part and place, that came off a paper sheet while the part moved
 * between the sheet's printing and the count being typed in. The sheet's reading cannot tell a piece
 * taken before it was counted from one taken after, so the part is counted again before approval
 * (owner decision 2026-12-10): a count on a device then judges it at the moment it is saved.
 */
export function sheetChangedCounts(
  counts: readonly OpnameCount[],
  movements: ReadonlyMap<string, readonly StoreMovement[]>,
): OpnameCount[] {
  const changed: OpnameCount[] = [];
  for (const place of ['stock', 'rusak'] as const) {
    for (const count of latestCounts(counts, place).values()) {
      if (
        count.sheetId !== null &&
        movedBetween(movements.get(count.itemId) ?? [], count.countedAt, count.at, place) > 0
      ) {
        changed.push(count);
      }
    }
  }
  return changed;
}

/** Since when each place of a part waits to be counted again; null for a place that does not. */
export type AwaitedCount = Readonly<Record<StockPlace, number | null>>;

/**
 * The parts waiting to be counted again: a recount asked, or a sheet line that changed. A recount
 * covers every place counted before it was asked, so a part sent back with Rusak pieces counted
 * waits for both; one nobody had counted waits for its stock.
 */
export function awaitedRecounts(
  recounts: ReadonlyMap<string, OpnameRecount>,
  counts: readonly OpnameCount[],
  movements: ReadonlyMap<string, readonly StoreMovement[]>,
): ReadonlyMap<string, AwaitedCount> {
  const out = new Map<string, Record<StockPlace, number | null>>();
  const wait = (itemId: string, place: StockPlace, since: number): void => {
    const held = out.get(itemId) ?? { stock: null, rusak: null };
    held[place] = Math.max(held[place] ?? since, since);
    out.set(itemId, held);
  };
  const countedBefore = new Set<string>();
  for (const count of counts) {
    const recount = recounts.get(count.itemId);
    if (recount !== undefined && count.at <= recount.askedAt) {
      countedBefore.add(`${count.itemId}:${count.place}`);
    }
  }
  const latest = { stock: latestCounts(counts, 'stock'), rusak: latestCounts(counts, 'rusak') };
  for (const recount of recounts.values()) {
    const { itemId } = recount;
    const places = (['stock', 'rusak'] as const).filter((place) =>
      countedBefore.has(`${itemId}:${place}`),
    );
    for (const place of places.length === 0 ? (['stock'] as const) : places) {
      if (!recountDone(recount, latest[place].get(itemId))) wait(itemId, place, recount.askedAt);
    }
  }
  for (const count of sheetChangedCounts(counts, movements)) {
    wait(count.itemId, count.place, count.at);
  }
  return out;
}

/**
 * Whether a count typed from a sheet printed at `printedAt` is that sheet's: not for a place sent
 * back since it was printed (`awaitedSince`), which is counted again on the shelf.
 */
export function sheetCovers(printedAt: number, awaitedSince: number | null | undefined): boolean {
  return awaitedSince === null || awaitedSince === undefined || printedAt > awaitedSince;
}

/** The store's moves of the parts counted off a paper sheet, which `sheetChangedCounts` reads. */
export async function sheetCountMovements(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  counts: readonly OpnameCount[],
): Promise<Map<string, StoreMovement[]>> {
  const ids = counts.filter((count) => count.sheetId !== null).map((count) => count.itemId);
  return ids.length === 0 ? new Map() : storeMovements(db, scope, ids);
}

export interface OpnameLine {
  readonly itemId: string;
  /** Each part has a line for its stock, and one for Rusak once it has Rusak pieces or a count. */
  readonly place: StockPlace;
  /** The latest count, or null when nobody counted the part. */
  readonly count: OpnameCount | null;
  /** What the store had when it was counted (or, uncounted, when counting ended). */
  readonly expected: number;
  /** Counted less expected; null while uncounted. */
  readonly difference: number | null;
  /** Moves between a paper sheet's printing and the count being typed in: "Berubah saat dihitung". */
  readonly movedWhileCounted: number;
  /** Waiting to be counted again: a recount asked, or a sheet line that changed. */
  readonly recountPending: boolean;
  /** Sent back and counted again by the same person. */
  readonly sameCounter: boolean;
}

/**
 * The lines of these parts, from the opname's counts and recounts and the store's moves: a line for
 * each part's stock, and one for its Rusak pieces once it has any or they were counted.
 */
export function foldOpnameLines(input: {
  readonly opnameId: string;
  readonly itemIds: readonly string[];
  readonly counts: readonly OpnameCount[];
  readonly recounts: ReadonlyMap<string, OpnameRecount>;
  readonly movements: ReadonlyMap<string, readonly StoreMovement[]>;
  readonly uncountedAt: number;
}): OpnameLine[] {
  const latest = {
    stock: latestCounts(input.counts, 'stock'),
    rusak: latestCounts(input.counts, 'rusak'),
  };
  const awaited = awaitedRecounts(input.recounts, input.counts, input.movements);
  const sentBack = new Map<string, OpnameCount[]>();
  for (const count of input.counts) {
    if (!input.recounts.has(count.itemId)) continue;
    const key = `${count.itemId}:${count.place}`;
    sentBack.set(key, [...(sentBack.get(key) ?? []), count]);
  }
  const lineOf = (itemId: string, place: StockPlace): OpnameLine => {
    const count = latest[place].get(itemId) ?? null;
    const moves = input.movements.get(itemId) ?? [];
    const expected = stockAt(moves, count?.countedAt ?? input.uncountedAt, input.opnameId, place);
    return {
      itemId,
      place,
      count,
      expected,
      difference: count === null ? null : count.counted - expected,
      movedWhileCounted:
        count !== null && count.sheetId !== null
          ? movedBetween(moves, count.countedAt, count.at, place)
          : 0,
      recountPending: (awaited.get(itemId)?.[place] ?? null) !== null,
      sameCounter: countedTwice(
        input.recounts.get(itemId),
        sentBack.get(`${itemId}:${place}`) ?? [],
        itemId,
      ),
    };
  };
  return input.itemIds.flatMap((itemId) => {
    const stock = lineOf(itemId, 'stock');
    const rusak = lineOf(itemId, 'rusak');
    return rusak.count === null && rusak.expected === 0 ? [stock] : [stock, rusak];
  });
}

/** Each counted or in-scope part's line. Uncounted parts are judged at `uncountedAt`. */
export async function opnameLines(
  db: Db,
  head: OpnameHead,
  tenantId: string,
  itemIds: readonly string[],
  uncountedAt: number,
  /** False to read only `itemIds`, not every part counted too (one part's rule). */
  withCounted = true,
): Promise<{ lines: OpnameLine[]; movements: Map<string, StoreMovement[]> }> {
  const counts = await opnameCounts(
    db,
    tenantId,
    head.id,
    withCounted || itemIds.length !== 1 ? undefined : itemIds[0],
  );
  const byPart = latestCounts(counts, null);
  const recounts = await opnameRecounts(db, tenantId, head.id);
  const ids = [...new Set(withCounted ? [...itemIds, ...byPart.keys()] : itemIds)];
  const movements = await storeMovements(db, { tenantId, storeId: head.storeId }, ids);
  const lines = foldOpnameLines({
    opnameId: head.id,
    itemIds: ids,
    counts,
    recounts,
    movements,
    uncountedAt,
  });
  return { lines, movements };
}

/** The stock change an approval makes for a line: none when it matches or stays uncounted. */
export function adjustmentOf(
  line: OpnameLine,
  missingAsZero: boolean,
  uncountedAt: number,
): { place: StockPlace; counted: number; expected: number; countedAt: number } | null {
  if (line.count !== null) {
    return line.difference === 0
      ? null
      : {
          place: line.place,
          counted: line.count.counted,
          expected: line.expected,
          countedAt: line.count.countedAt,
        };
  }
  if (!missingAsZero || line.expected === 0) return null;
  return { place: line.place, counted: 0, expected: line.expected, countedAt: uncountedAt };
}

/**
 * Average cost per piece of each part now, in rupiah, or null before any priced receipt. Read only
 * where costs are on hand: the rule on the server, or a reader who may see them.
 */
export async function averageCosts(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  movements: ReadonlyMap<string, readonly StoreMovement[]>,
): Promise<Map<string, number | null>> {
  const ids = [...movements.keys()];
  const prices = new Map<string, { unitCost: number; totalCost: number | null }>();
  for (const chunk of chunks(ids)) {
    const rows = await db
      .selectFrom('inventoryCosts')
      .select(['movementId', 'unitCost', 'totalCost'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('itemId', 'in', chunk)
      .execute();
    for (const row of rows) {
      prices.set(row.movementId, {
        unitCost: Number(row.unitCost),
        totalCost: row.totalCost === null ? null : Number(row.totalCost),
      });
    }
  }
  // A missing Titip jual piece costs its payout: that is what the store then owes.
  const termsOf = await consignmentTermsOf(db, scope.tenantId, ids);
  const out = new Map<string, number | null>();
  for (const [itemId, list] of movements) {
    const rows: CostMovement[] = list.map((m) => ({
      id: m.id,
      at: m.at,
      kind: m.kind,
      qty: m.qty,
      place: m.place,
      fromPlace: m.fromPlace,
      counted: m.counted,
      unitCost: prices.get(m.id)?.unitCost ?? null,
      totalCost: prices.get(m.id)?.totalCost ?? null,
      useKind: m.useKind,
      useId: m.useId,
    }));
    out.set(itemId, foldCost(rows, termsOf.get(itemId) ?? OWN_ITEM).average);
  }
  return out;
}

/**
 * What the missing pieces are worth at average cost: the amount a limited approver's stock loss
 * limit counts. Parts found do not make up for parts missing, so a gain never hides a loss. A part
 * with no cost yet adds nothing here; `unpricedLoss` says when one is missing, and then no limit
 * covers the loss (an unknown worth is never taken as Rp 0).
 */
export function lossValue(
  adjustments: readonly {
    readonly itemId: string;
    readonly counted: number;
    readonly expected: number;
  }[],
  averages: ReadonlyMap<string, number | null>,
): number {
  let total = 0;
  for (const line of adjustments) {
    const missing = line.expected - line.counted;
    if (missing > 0) total += missing * (averages.get(line.itemId) ?? 0);
  }
  return total;
}

/** Whether some missing part has no average cost yet, so the loss's worth is unknown. */
export function unpricedLoss(
  adjustments: readonly {
    readonly itemId: string;
    readonly counted: number;
    readonly expected: number;
  }[],
  averages: ReadonlyMap<string, number | null>,
): boolean {
  return adjustments.some(
    (line) => line.expected > line.counted && (averages.get(line.itemId) ?? null) === null,
  );
}
