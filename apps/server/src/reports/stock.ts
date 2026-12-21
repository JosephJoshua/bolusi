// Laporan › Stok: what the stores hold and what it is worth at the end of the days, beside the end
// of the period before; what went missing over the days; and the parts that sit unsold. Worth is
// each part at its store's moving average then, as Laba rugi counts a part used. Pieces need Barang
// (`inventory.read`); worth and losses need the buy prices (`inventory.read_cost`).
import type { ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION, slowItems, type SlowItem } from '@bolusi/modules/inventory';

import { heldPartsAt, storeProfits, type HeldPart } from '../ai/profit.js';
import { REPORT_TOP_ITEMS } from './sales.js';
import { DAY_MS, byStore, tableOf, type ReportScope } from './tables.js';

interface Held {
  pieces: number;
  rusak: number;
  /** Null once a part of it has no cost yet. */
  value: number | null;
}

function heldBy(parts: readonly HeldPart[], keyOf: (part: HeldPart) => string): Map<string, Held> {
  const out = new Map<string, Held>();
  for (const part of parts) {
    const key = keyOf(part);
    const one = out.get(key) ?? { pieces: 0, rusak: 0, value: 0 };
    one.pieces += part.stock;
    one.rusak += part.rusak;
    // A part held at nothing usable adds no worth, priced or not.
    one.value =
      part.stock === 0
        ? one.value
        : one.value === null || part.worth === null
          ? null
          : one.value + part.worth;
    out.set(key, one);
  }
  return out;
}

/** Each store's slow items at `at`, by store. */
async function slowByStore(
  db: TenantDb,
  storeIds: readonly string[],
  at: number,
): Promise<ReadonlyMap<string, ReadonlyMap<string, SlowItem>>> {
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'tenantId'])
    .where('id', 'in', [...storeIds])
    .execute();
  const out = new Map<string, ReadonlyMap<string, SlowItem>>();
  for (const store of stores) {
    out.set(
      store.id,
      await slowItems({ db: db as never, tenantId: store.tenantId, storeId: store.id }, at),
    );
  }
  return out;
}

/** Stok: per store, what went missing, and the slow parts. */
export async function stockReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const readSet = await scope.readable(INVENTORY_PERMISSION.read);
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const readIds = scope.storeIds.filter((id) => readSet.has(id));
  if (readIds.length === 0) return [];
  const costIds = readIds.filter((id) => costSet.has(id));
  const at = (period: { beforeMs: number }) => Math.min(period.beforeMs, scope.nowMs);
  const [heldNow, heldBefore] = (await heldPartsAt(db, readIds, [
    at(scope.now),
    at(scope.before),
  ])) as [HeldPart[], HeldPart[]];
  const storesNow = heldBy(heldNow, (part) => part.storeId);
  const storesBefore = heldBy(heldBefore, (part) => part.storeId);
  const cell = (
    sums: Map<string, Held>,
    pick: (held: Held) => number | null,
    stores: readonly string[],
  ) =>
    new Map(
      scope.storeIds.map((id) => {
        if (!stores.includes(id)) return [id, null] as const;
        const held = sums.get(id) ?? { pieces: 0, rusak: 0, value: 0 };
        return [id, pick(held)] as const;
      }),
    );
  const storeRows = scope.storeIds.map((id) => ({ key: id, label: scope.stores.get(id) ?? '' }));
  // Every store with its buy prices read, as one business: the total counts parts one sent another
  // at the sender's cost, as Neraca and Laba rugi do, while each row keeps its store's own cost.
  const whole = scope.storeIds.length > 1 && costIds.length === scope.storeIds.length;
  const wholeValues = whole
    ? (await heldPartsAt(db, costIds, [at(scope.now), at(scope.before)], { combined: true })).map(
        (held) => heldBy(held, () => '').get('')?.value ?? 0,
      )
    : [];
  const wholeLoss = async (period: typeof scope.now) => {
    let loss = 0;
    for (const profit of (await storeProfits(db, costIds, period, { combined: true })).values()) {
      loss += profit.lines.stock;
    }
    return loss;
  };
  const tables: ReportTable[] = [
    tableOf({
      id: 'stockStores',
      label: { id: 'store', unit: 'text', compares: false },
      rows: storeRows,
      total: scope.storeIds.length > 1,
      snapshot: true,
      columns: [
        {
          column: { id: 'pieces', unit: 'count', compares: true },
          now: cell(storesNow, (held) => held.pieces, readIds),
          before: cell(storesBefore, (held) => held.pieces, readIds),
        },
        {
          column: { id: 'stockValue', unit: 'rupiah', compares: true },
          now: cell(storesNow, (held) => held.value, costIds),
          before: cell(storesBefore, (held) => held.value, costIds),
          ...(whole ? { total: wholeValues[0]!, totalBefore: wholeValues[1]! } : {}),
        },
        {
          column: { id: 'rusakPieces', unit: 'count', compares: true },
          now: cell(storesNow, (held) => held.rusak, readIds),
          before: cell(storesBefore, (held) => held.rusak, readIds),
        },
      ],
    }),
  ];

  if (costIds.length > 0) {
    // The stock line of Laba rugi: counts that found more or less, parts lost on the way to
    // another store, and what a supplier credited less what returned parts cost.
    const loss = async (period: typeof scope.now) =>
      [...(await storeProfits(db, costIds, period))].map(([key, profit]) => ({
        key,
        value: profit.lines.stock,
      }));
    tables.push(
      tableOf({
        id: 'stockLosses',
        label: { id: 'store', unit: 'text', compares: false },
        rows: storeRows,
        total: scope.storeIds.length > 1,
        columns: [
          {
            column: { id: 'stockLoss', unit: 'rupiah', compares: true },
            now: byStore(scope, costSet, await loss(scope.now)),
            before: byStore(scope, costSet, await loss(scope.before)),
            ...(whole
              ? { total: await wholeLoss(scope.now), totalBefore: await wholeLoss(scope.before) }
              : {}),
          },
        ],
      }),
    );
  }

  // Slow: each store's slow items at the end of the days, as Barang, Tanya AI and the evening
  // summary count them (inventory/slow-items.ts).
  const end = at(scope.now);
  const slowHere = await slowByStore(db, readIds, end);
  const slow = heldNow.filter((part) => slowHere.get(part.storeId)?.has(part.itemId) === true);
  const slowParts = heldBy(slow, (part) => part.itemId);
  // Across stores, the part is as quiet as its busiest store; one only ever counted is quiet since
  // it first came.
  const quietSince = new Map<string, number>();
  for (const part of slow) {
    const since = slowHere.get(part.storeId)?.get(part.itemId)?.lastMovedAt ?? part.quietSince;
    quietSince.set(part.itemId, Math.max(quietSince.get(part.itemId) ?? 0, since));
  }
  const itemIds = [...slowParts.keys()];
  const names =
    itemIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('inventoryItems')
              .select(['id', 'name'])
              .where('id', 'in', itemIds)
              .execute()
          ).map((item) => [item.id, item.name] as const),
        );
  const ranked = itemIds
    .sort(
      (a, b) =>
        (slowParts.get(b)!.value ?? 0) - (slowParts.get(a)!.value ?? 0) ||
        slowParts.get(b)!.pieces - slowParts.get(a)!.pieces ||
        (names.get(a) ?? '').localeCompare(names.get(b) ?? ''),
    )
    .slice(0, REPORT_TOP_ITEMS);
  const readsCost = costIds.length > 0;
  // Worth only where every store holding it may be read at cost.
  const costOnly = new Set(slow.filter((part) => !costSet.has(part.storeId)).map((p) => p.itemId));
  tables.push(
    tableOf({
      id: 'slowItems',
      label: { id: 'item', unit: 'text', compares: false },
      rows: ranked.map((id) => ({ key: id, label: names.get(id) ?? '' })),
      total: false,
      snapshot: true,
      columns: [
        {
          column: { id: 'pieces', unit: 'count', compares: false },
          now: new Map(ranked.map((id) => [id, slowParts.get(id)!.pieces] as const)),
        },
        ...(readsCost
          ? [
              {
                column: { id: 'stockValue' as const, unit: 'rupiah' as const, compares: false },
                now: new Map(
                  ranked.map(
                    (id) => [id, costOnly.has(id) ? null : slowParts.get(id)!.value] as const,
                  ),
                ),
              },
            ]
          : []),
        {
          column: { id: 'lastMoved', unit: 'days', compares: false },
          now: new Map(
            ranked.map(
              (id) => [id, Math.floor((end - (quietSince.get(id) ?? end)) / DAY_MS)] as const,
            ),
          ),
        },
      ],
    }),
  );
  return tables;
}
