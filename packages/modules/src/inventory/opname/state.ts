// Where a stock opname stands, read from its records: its counts, the recounts asked, and the
// store's stock moves. Nothing here is stored. The rules, the queries and the screens read it through
// this one fold, so a screen never offers what the rules refuse.
//
// Each part's difference is its latest count less what the store had when it was counted: the moment
// it was saved on a device, or when its paper sheet was printed. The store keeps working while it is
// counted, so stock at that moment is the latest stock count before it plus every move after that
// count up to it, the same reading as stock itself (queries.ts `stockByPart`). A part nobody counted
// is judged at the moment counting ended.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { chunks } from '../../shared/chunks.js';
import {
  OPNAME_USE_KIND,
  placeQty,
  type MovementKind,
  type OpnameStage,
  type StockPlace,
} from '../constants.js';
import { foldCost, type CostMovement } from '../cost.js';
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
  readonly closeNote: string | null;
  readonly missingAsZero: boolean;
}

export interface OpnameCount {
  readonly id: string;
  readonly itemId: string;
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
    counted: Number(row.counted),
    countedAt: Number(row.countedAt),
    sheetId: row.sheetId,
    userId: row.userId,
    at: Number(row.at),
  }));
}

/** Each part's latest count: a later count of the same part replaces the earlier one. */
export function latestCounts(counts: readonly OpnameCount[]): Map<string, OpnameCount> {
  const out = new Map<string, OpnameCount>();
  for (const count of counts) {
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

/** Whether a recount is done: counted again after it was asked, by someone else. */
export function recountDone(recount: OpnameRecount, latest: OpnameCount | undefined): boolean {
  return (
    latest !== undefined &&
    latest.at > recount.askedAt &&
    (recount.fromUser === null || latest.userId !== recount.fromUser)
  );
}

/** The parts still waiting for their recount. */
export function pendingRecounts(
  recounts: ReadonlyMap<string, OpnameRecount>,
  latest: ReadonlyMap<string, OpnameCount>,
): string[] {
  return [...recounts.values()]
    .filter((recount) => !recountDone(recount, latest.get(recount.itemId)))
    .map((recount) => recount.itemId);
}

export interface ScopeItem {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly archived: boolean;
}

/**
 * The parts an opname counts: every part on the list, or those of its categories. Archived parts are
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
    .select(['id', 'name', 'code', 'barcode', 'categoryId', 'archived'])
    .where('tenantId', '=', tenantId);
  if (categoryIds !== null) query = query.where('categoryId', 'in', categoryIds);
  const rows = await query.execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    barcode: row.barcode,
    categoryId: row.categoryId,
    archived: Number(row.archived) === 1,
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

export interface OpnameLine {
  readonly itemId: string;
  /** The latest count, or null when nobody counted the part. */
  readonly count: OpnameCount | null;
  /** What the store had when it was counted (or, uncounted, when counting ended). */
  readonly expected: number;
  /** Counted less expected; null while uncounted. */
  readonly difference: number | null;
  /** Moves between a paper sheet's printing and the count being typed in: "Berubah saat dihitung". */
  readonly movedWhileCounted: number;
  /** Waiting for a recount by someone else. */
  readonly recountPending: boolean;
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
  const latest = latestCounts(counts);
  const recounts = await opnameRecounts(db, tenantId, head.id);
  const pending = new Set(pendingRecounts(recounts, latest));
  const ids = [...new Set(withCounted ? [...itemIds, ...latest.keys()] : itemIds)];
  const movements = await storeMovements(db, { tenantId, storeId: head.storeId }, ids);
  const lines = ids.map((itemId): OpnameLine => {
    const count = latest.get(itemId) ?? null;
    const moves = movements.get(itemId) ?? [];
    const expected = stockAt(moves, count?.countedAt ?? uncountedAt, head.id);
    return {
      itemId,
      count,
      expected,
      difference: count === null ? null : count.counted - expected,
      movedWhileCounted:
        count !== null && count.sheetId !== null
          ? movedBetween(moves, count.countedAt, count.at)
          : 0,
      recountPending: pending.has(itemId),
    };
  });
  return { lines, movements };
}

/** The stock change an approval makes for a line: none when it matches or stays uncounted. */
export function adjustmentOf(
  line: OpnameLine,
  missingAsZero: boolean,
  uncountedAt: number,
): { counted: number; expected: number; countedAt: number } | null {
  if (line.count !== null) {
    return line.difference === 0
      ? null
      : { counted: line.count.counted, expected: line.expected, countedAt: line.count.countedAt };
  }
  if (!missingAsZero || line.expected === 0) return null;
  return { counted: 0, expected: line.expected, countedAt: uncountedAt };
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
  const prices = new Map<string, number>();
  for (const chunk of chunks(ids)) {
    const rows = await db
      .selectFrom('inventoryCosts')
      .select(['movementId', 'unitCost'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('itemId', 'in', chunk)
      .execute();
    for (const row of rows) prices.set(row.movementId, Number(row.unitCost));
  }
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
      unitCost: prices.get(m.id) ?? null,
      useKind: m.useKind,
    }));
    out.set(itemId, foldCost(rows).average);
  }
  return out;
}

/**
 * What the missing pieces are worth at average cost: the amount a limited approver's stock loss
 * limit counts. Parts found do not make up for parts missing, so a gain never hides a loss. A part
 * with no cost yet counts as nothing.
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
