// Buy prices typed far from the last one (product-scope.md, "prices and losses"): an extra zero, or
// one left out. The form asks once before it saves (odd-cost-check.tsx) and the server flags it for
// the owner (server sync/inventory-conflicts.ts), both by the rule here. Never refused: prices do
// jump.
import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import type { ExpressionBuilder } from 'kysely';
import { z } from 'zod';

import { userNames } from '../shared/user-names.js';
import { FAR_TIMES, INVENTORY_PERMISSION, MAX_PRICED_LINES } from './constants.js';
import type { InventoryDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<InventoryDatabase>;

export function costFar(cost: number, last: number): boolean {
  return last > 0 && (cost >= FAR_TIMES * last || cost * FAR_TIMES <= last);
}

/** The moment to look before: a movement's own. */
interface Moment {
  readonly at: number;
  readonly id: string;
}

/**
 * Whether a movement's price is one somebody typed for goods bought: a delivery's, or Modal awal.
 * What a Kiriman, or a supplier's replacement, comes in at is worked out by the server.
 */
const priceTyped = (movement: {
  readonly kind: string;
  readonly useKind: string | null;
}): boolean =>
  movement.kind === 'counted' ||
  (movement.kind === 'received' && movement.useKind === 'purchase_receipt');

/** Not a movement of a delivery taken back since: recorded by mistake, it never was one. */
const stands = (
  eb: ExpressionBuilder<InventoryDatabase & { m: InventoryDatabase['inventoryMovements'] }, 'm'>,
) =>
  eb.not(
    eb.exists(
      eb
        .selectFrom('inventoryMovements as undone')
        .select('undone.id')
        .whereRef('undone.tenantId', '=', 'm.tenantId')
        .whereRef('undone.itemId', '=', 'm.itemId')
        .whereRef('undone.useId', '=', 'm.useId')
        .where('undone.kind', '=', 'reversed'),
    ),
  );

/**
 * What a piece of each item cost this store at its last priced delivery (or Modal awal), before
 * `before` when given.
 */
export async function lastCostsOf(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  itemIds: readonly string[],
  before?: Moment,
): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  if (itemIds.length === 0) return out;
  const rows = await db
    .selectFrom('inventoryCosts as c')
    .innerJoin('inventoryMovements as m', (join) =>
      join.onRef('m.id', '=', 'c.movementId').onRef('m.tenantId', '=', 'c.tenantId'),
    )
    .select(['m.id', 'm.itemId', 'm.at', 'm.kind', 'm.useKind', 'c.unitCost'])
    .where('m.tenantId', '=', scope.tenantId)
    .where('m.storeId', '=', scope.storeId)
    .where('m.itemId', 'in', [...itemIds])
    .where(stands)
    .execute();
  const latest = new Map<string, Moment>();
  for (const row of rows.filter(priceTyped)) {
    const moment = { at: Number(row.at), id: row.id };
    if (before !== undefined && !earlier(moment, before)) continue;
    const found = latest.get(row.itemId);
    if (found !== undefined && !earlier(found, moment)) continue;
    latest.set(row.itemId, moment);
    out.set(row.itemId, Number(row.unitCost));
  }
  return out;
}

function earlier(a: Moment, b: Moment): boolean {
  return a.at === b.at ? a.id < b.id : a.at < b.at;
}

export interface OddCostRow {
  readonly movementId: string;
  readonly itemName: string;
  readonly qty: number;
  readonly unitCost: number;
  /** The price of the delivery before it; for a corrected Modal awal, what it said before. */
  readonly lastCost: number;
  /** Whether this price replaced another on the same goods. */
  readonly corrected: boolean;
  /** The delivery it came in with; null for Modal awal. */
  readonly receiptId: string | null;
  /** Who typed it: their id as `oddCostsOf` reads it, their name as `oddCosts` answers. */
  readonly typedBy: string | null;
  readonly typedAt: number;
}

/** Of these priced movements still standing, those whose price is far from the one before it. */
export async function oddCostsOf(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  movementIds: readonly string[],
): Promise<readonly OddCostRow[]> {
  if (movementIds.length === 0) return [];
  const rows = await db
    .selectFrom('inventoryCosts as c')
    .innerJoin('inventoryMovements as m', (join) =>
      join.onRef('m.id', '=', 'c.movementId').onRef('m.tenantId', '=', 'c.tenantId'),
    )
    .innerJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .select(['m.id', 'm.itemId', 'm.at', 'm.kind', 'm.qty', 'm.counted', 'm.useKind', 'm.useId'])
    .select(['i.name', 'c.unitCost', 'c.replacedCost', 'c.userId', 'c.at as typedAt'])
    .where('m.tenantId', '=', scope.tenantId)
    .where('m.storeId', '=', scope.storeId)
    .where('m.id', 'in', [...movementIds])
    .where(stands)
    .execute();
  const out: OddCostRow[] = [];
  for (const row of rows.filter(priceTyped)) {
    const before = { at: Number(row.at), id: row.id };
    const replaced = row.replacedCost === null ? undefined : Number(row.replacedCost);
    const last =
      (await lastCostsOf(db, scope, [row.itemId], before)).get(row.itemId) ??
      (row.kind === 'counted' ? replaced : undefined);
    const unitCost = Number(row.unitCost);
    if (last === undefined || !costFar(unitCost, last)) continue;
    out.push({
      movementId: row.id,
      itemName: row.name,
      qty: Number(row.kind === 'counted' ? (row.counted ?? row.qty) : row.qty),
      unitCost,
      lastCost: last,
      corrected: replaced !== undefined,
      receiptId: row.useKind === 'purchase_receipt' ? row.useId : null,
      typedBy: row.userId,
      typedAt: Number(row.typedAt),
    });
  }
  return out;
}

// ── lastCosts and oddCosts ─────────────────────────────────────────────────────────────────────

type Qctx = QueryContext<InventoryDatabase>;
const scopeOf = (qctx: Qctx) => ({ tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' });

export const lastCostsInput = z
  .object({
    itemIds: z.array(z.string().min(1)).max(MAX_PRICED_LINES),
    /** The delivered part being priced: only what came before it counts. */
    beforeMovementId: z.string().min(1).nullable().default(null),
  })
  .strict();

export interface LastCostRow {
  readonly itemId: string;
  readonly unitCost: number;
}

export async function lastCostsHandler(
  input: z.output<typeof lastCostsInput>,
  qctx: Qctx,
): Promise<QueryPage<LastCostRow>> {
  const scope = scopeOf(qctx);
  const priced =
    input.beforeMovementId === null
      ? undefined
      : await qctx.db
          .selectFrom('inventoryMovements')
          .select(['id', 'at'])
          .where('tenantId', '=', scope.tenantId)
          .where('storeId', '=', scope.storeId)
          .where('id', '=', input.beforeMovementId)
          .executeTakeFirst();
  const before = priced === undefined ? undefined : { id: priced.id, at: Number(priced.at) };
  const last = await lastCostsOf(qctx.db, scope, input.itemIds, before);
  return {
    rows: input.itemIds.flatMap((itemId) => {
      const unitCost = last.get(itemId);
      return unitCost === undefined ? [] : [{ itemId, unitCost }];
    }),
    nextCursor: null,
  };
}

export const lastCostsQuery = {
  name: 'lastCosts',
  permission: INVENTORY_PERMISSION.readCost,
  input: lastCostsInput,
  handler: lastCostsHandler,
} as const;

export const oddCostsInput = z
  .object({ movementIds: z.array(z.string().min(1)).max(100) })
  .strict();

/** The flagged prices of this store that still stand far from the one before, for Perlu dicek. */
export async function oddCostsHandler(
  input: z.output<typeof oddCostsInput>,
  qctx: Qctx,
): Promise<QueryPage<OddCostRow>> {
  const rows = await oddCostsOf(qctx.db, scopeOf(qctx), input.movementIds);
  const people = await userNames(
    qctx.db,
    rows.map((row) => row.typedBy),
  );
  return {
    rows: rows.map((row) => ({ ...row, typedBy: people.get(row.typedBy ?? '') ?? null })),
    nextCursor: null,
  };
}

export const oddCostsQuery = {
  name: 'oddCosts',
  permission: INVENTORY_PERMISSION.readCost,
  input: oddCostsInput,
  handler: oddCostsHandler,
} as const;
