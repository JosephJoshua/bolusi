// Smart reordering for one store (reorder.ts): each part's speed, what is coming, where it comes
// from and how long that takes, and so what to order. Read the same way on the device (Barang,
// Belanja, Minta barang) and on the server (Tanya AI), from the store's own records and every
// supply source wired in (reorder-supplies.ts).
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { ticketsWaitingForParts } from '../repair/awaited-part.js';
import { bookingsNeedingParts } from '../repair/booking-part.js';
import type { RepairDatabase } from '../repair/schema.js';
import { placeQty } from './constants.js';
import {
  ARRIVAL_HISTORY_DAYS,
  ARRIVAL_HISTORY_SUPPLIES,
  DAY_MS,
  DEFAULT_ORDER_EVERY_DAYS,
  REORDER_USE_DAYS,
  arrivalDays,
  reorder,
  partSpeed,
  type ArrivalDays,
  type PastSupply,
  type Reorder,
  type StockChange,
} from './reorder.js';
import {
  sourceKey,
  usualSupply,
  type ReorderPlace,
  type ReorderSource,
  type ReorderSupply,
  type ReorderSupplySource,
} from './reorder-supplies.js';
import type { InventoryDatabase } from './schema.js';
import { stockByPart } from './stock-sql.js';

/** Use: taken for a servisan or put back, sold or a sale cancelled, a warranty piece given. */
const USE_KINDS = ['taken', 'put_back', 'sold'] as const;
/** At a Gudang, what it sends the stores is its use too, less what came back unsent. */
const GUDANG_SENT_USE = 'transfer';
const GUDANG_BACK_USES = ['transfer_cancel', 'transfer_settlement'];

export interface ReorderScope {
  readonly db: ReadonlyProjectionDb<InventoryDatabase>;
  readonly tenantId: string;
  readonly storeId: string;
  /**
   * The business's Gudang (`gudangsOf`), this place included when it is one: it counts what it sends
   * the stores as use.
   */
  readonly gudangs: ReadonlySet<string>;
}

/** The ids of the Gudang among the business's stores; one that has closed supplies nobody. */
export function gudangsOf(
  stores: readonly {
    readonly id: string;
    readonly kind?: string;
    readonly closed?: boolean | undefined;
  }[],
): ReadonlySet<string> {
  return new Set(
    stores
      .filter((store) => (store.kind ?? 'store') !== 'store' && store.closed !== true)
      .map((store) => store.id),
  );
}

/**
 * How many pieces of each part customers of the store wait for at `now`: one for every servisan paused on
 * it ("Tunggu sparepart") and every booking still to come that needs it.
 */
export async function waitingPieces(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  now: number,
): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  for (const { itemId } of [
    ...(await ticketsWaitingForParts(db, scope)),
    ...(await bookingsNeedingParts(db, scope, now)),
  ]) {
    out.set(itemId, (out.get(itemId) ?? 0) + 1);
  }
  return out;
}

export interface ReorderPlanOptions {
  readonly now: number;
  /** Only these parts, whatever they need; without, every part that may need ordering. */
  readonly itemIds?: readonly string[];
  /** Ignore what happened from this time on: the plan as it stood then (the server's day-end count). */
  readonly asOf?: number;
  readonly supplies: readonly ReorderSupplySource[];
  /** Pieces servisan here wait for and bookings need, by part; none when only the shelf is asked. */
  readonly waiting?: ReadonlyMap<string, number>;
}

/** Where a part comes from next. */
export interface PartSource extends ReorderSource {
  /** A supplier's name; null for a store, named from the store list by whoever shows it. */
  readonly name: string | null;
  /** The owner pinned it, rather than it being where the part usually comes from. */
  readonly pinned: boolean;
}

export interface ReorderRow extends Reorder {
  readonly itemId: string;
  readonly onHand: number;
  readonly coming: number;
  readonly drafted: number;
  /** Used in the last `REORDER_USE_DAYS`, and the days of them it was on the shelf. */
  readonly used: number;
  readonly shelfDays: number;
  readonly perDay: number;
  /** The owner's "Pesan saat sisa" (0: never again), or null while it is worked out. */
  readonly set: number | null;
  readonly source: PartSource | null;
  /** The supplier the owner pinned, when it was archived since: the pin no longer counts. */
  readonly archivedPin: string | null;
  /** Where the part usually comes from, pinned or not: where it comes from once a pin is taken off. */
  readonly lastSource: (ReorderSource & { readonly name: string | null }) | null;
  readonly arrival: ArrivalDays;
  readonly orderEveryDays: number;
  /** Pieces in the supplier's pack, or null when bought by the piece. */
  readonly packSize: number | null;
}

/** Each part's reorder numbers in the scope's store, by part id. */
export async function reorderPlan(
  scope: ReorderScope,
  options: ReorderPlanOptions,
): Promise<ReadonlyMap<string, ReorderRow>> {
  const { db, tenantId, storeId } = scope;
  const until = Math.min(options.now, options.asOf ?? options.now);
  const since = until - REORDER_USE_DAYS * DAY_MS;
  const gudang = scope.gudangs.has(storeId);
  const waiting = options.waiting ?? new Map<string, number>();

  const pins = new Map(
    (
      await db
        .selectFrom('inventoryMinimums')
        .select(['itemId', 'minimum'])
        .where('tenantId', '=', tenantId)
        .where('storeId', '=', storeId)
        .execute()
    ).map((row) => [row.itemId, Number(row.minimum)]),
  );

  let moves = db
    .selectFrom('inventoryMovements')
    .select(['id', 'itemId', 'kind', 'qty', 'place', 'fromPlace', 'counted', 'useKind', 'at'])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('at', '>=', since)
    .where((eb) => eb.or([eb('place', '=', 'stock'), eb('fromPlace', '=', 'stock')]))
    .orderBy('at')
    .orderBy('id');
  if (options.asOf !== undefined) moves = moves.where('at', '<', options.asOf);
  const changes = new Map<string, StockChange[]>();
  const usedParts = new Set<string>();
  const wanted = options.itemIds === undefined ? null : new Set(options.itemIds);
  for (const move of await moves.execute()) {
    if (wanted !== null && !wanted.has(move.itemId)) continue;
    const use =
      (USE_KINDS as readonly string[]).includes(move.kind) ||
      (gudang &&
        ((move.kind === 'sent' && move.useKind === GUDANG_SENT_USE) ||
          (move.kind === 'received' && GUDANG_BACK_USES.includes(move.useKind ?? ''))));
    const qty = placeQty(
      { qty: Number(move.qty), place: move.place, fromPlace: move.fromPlace },
      'stock',
    );
    const list = changes.get(move.itemId) ?? [];
    list.push({
      at: Number(move.at),
      qty,
      counted: move.kind === 'counted' && move.place === 'stock' ? Number(move.counted) : null,
      use,
    });
    changes.set(move.itemId, list);
    if (use) usedParts.add(move.itemId);
  }

  // Parts that may need ordering: used lately, waited for, or kept at the owner's number.
  const candidates = options.itemIds ?? [
    ...new Set([
      ...usedParts,
      ...waiting.keys(),
      ...[...pins].filter(([, pin]) => pin > 0).map(([id]) => id),
    ]),
  ];
  if (candidates.length === 0) return new Map();
  const parts = new Map<string, number | null>();
  const opening = new Map<string, number>();
  const onHandNow = new Map<string, number>();
  for (let i = 0; i < candidates.length; i += 500) {
    const chunk = candidates.slice(i, i + 500);
    let items = db
      .selectFrom('inventoryItems as p')
      .leftJoin('inventoryCategories as c', 'c.id', 'p.categoryId')
      .select(['p.id', 'p.packSize', 'p.packName'])
      .where('p.tenantId', '=', tenantId)
      .where('p.id', 'in', chunk)
      // Titip jual is never ordered: its supplier leaves more at the store.
      .where('p.consignmentSupplierId', 'is', null);
    // Jasa keeps no stock; an archived part is not ordered, unless asked for by name.
    if (options.itemIds === undefined) {
      items = items
        .where('p.archived', '=', 0)
        .where((eb) => eb.or([eb('c.service', 'is', null), eb('c.service', '=', 0)]));
    }
    for (const item of await items.execute()) {
      parts.set(
        item.id,
        item.packName === null || item.packSize === null ? null : Number(item.packSize),
      );
    }
    for (const row of await stockByPart(scope, 'stock', chunk, since).execute()) {
      opening.set(row.itemId, Number(row.onHand));
    }
    if (options.asOf === undefined) {
      for (const row of await stockByPart(scope, 'stock', chunk).execute()) {
        onHandNow.set(row.itemId, Number(row.onHand));
      }
    }
  }

  const supplies = await suppliesUntil(scope, until, options.supplies);
  const settings = await reorderSettings(scope);
  const coming = new Map<string, { coming: number; drafted: number }>();
  const suppliesOf = new Map<string, ReorderSupply[]>();
  const pastBySource = pastSupplies(supplies, until);
  for (const supply of supplies) {
    for (const line of supply.lines) {
      const sum = coming.get(line.itemId) ?? { coming: 0, drafted: 0 };
      coming.set(line.itemId, {
        coming: sum.coming + line.coming,
        drafted: sum.drafted + line.drafted,
      });
      suppliesOf.set(line.itemId, [...(suppliesOf.get(line.itemId) ?? []), supply]);
    }
  }
  const places = await placesByKey(scope, options.supplies);

  const out = new Map<string, ReorderRow>();
  for (const itemId of candidates) {
    if (!parts.has(itemId)) continue;
    const speed = partSpeed(opening.get(itemId) ?? 0, changes.get(itemId) ?? [], since, until);
    const onHand = options.asOf === undefined ? (onHandNow.get(itemId) ?? 0) : speed.stock;
    const pin = settings.sources.get(itemId);
    const pinPlace = pin === undefined ? undefined : places.get(sourceKey(pin));
    const pinnedSource = pinPlace?.retired === true ? undefined : pin;
    const last = usualSupply(suppliesOf.get(itemId) ?? [], storeId, scope.gudangs);
    const source: PartSource | null =
      pinnedSource !== undefined
        ? { ...pinnedSource, name: pinPlace?.name ?? null, pinned: true }
        : last === undefined
          ? null
          : { ...last.source, name: last.name, pinned: false };
    const key = source === null ? null : sourceKey(source);
    const arrival = arrivalDays(
      key === null ? [] : latest(pastBySource.get(key)),
      key === null ? null : (settings.arrival.get(key) ?? null),
    );
    const set = pins.get(itemId) ?? null;
    const sum = coming.get(itemId) ?? { coming: 0, drafted: 0 };
    out.set(itemId, {
      itemId,
      onHand,
      coming: sum.coming,
      drafted: sum.drafted,
      used: speed.used,
      shelfDays: speed.shelfDays,
      perDay: speed.perDay,
      set,
      source,
      archivedPin: pinPlace?.retired === true ? pinPlace.name : null,
      lastSource: last === undefined ? null : { ...last.source, name: last.name },
      arrival,
      orderEveryDays: settings.orderEvery,
      packSize: parts.get(itemId) ?? null,
      ...reorder({
        perDay: speed.perDay,
        onHand,
        waiting: waiting.get(itemId) ?? 0,
        coming: sum.coming,
        drafted: sum.drafted,
        set,
        arrival,
        orderEveryDays: settings.orderEvery,
        packSize: parts.get(itemId) ?? null,
      }),
    });
  }
  return out;
}

/** The places the sources wired in know by name, by source key. */
async function placesByKey(
  { db, tenantId }: Omit<ReorderScope, 'gudangs'>,
  sources: readonly ReorderSupplySource[],
): Promise<ReadonlyMap<string, ReorderPlace>> {
  const all = await Promise.all(
    sources.map((source) => source.places?.({ db: db as never, tenantId }) ?? []),
  );
  return new Map(all.flat().map((place) => [sourceKey(place), place]));
}

/** Every supply asked for before `until` from the sources wired in, as far back as arrivals are learned. */
async function suppliesUntil(
  scope: Omit<ReorderScope, 'gudangs'>,
  until: number,
  sources: readonly ReorderSupplySource[],
): Promise<readonly ReorderSupply[]> {
  const { db, tenantId, storeId } = scope;
  const all = await Promise.all(
    sources.map((source) =>
      source.supplies({
        db: db as never,
        tenantId,
        storeId,
        since: until - ARRIVAL_HISTORY_DAYS * DAY_MS,
      }),
    ),
  );
  return all.flat().filter((supply) => supply.askedAt < until);
}

/** The supplies that had arrived by `until`, by source key. */
export function pastSupplies(
  supplies: readonly ReorderSupply[],
  until: number,
): ReadonlyMap<string, readonly PastSupply[]> {
  const out = new Map<string, PastSupply[]>();
  for (const supply of supplies) {
    if (supply.arrivedAt === null || supply.arrivedAt >= until) continue;
    const key = sourceKey(supply.source);
    const past = out.get(key) ?? [];
    past.push({ askedAt: supply.askedAt, arrivedAt: supply.arrivedAt });
    out.set(key, past);
  }
  return out;
}

/** The newest supplies an arrival is learned from. */
export function latest(past: readonly PastSupply[] | undefined): readonly PastSupply[] {
  return [...(past ?? [])].sort((a, b) => b.askedAt - a.askedAt).slice(0, ARRIVAL_HISTORY_SUPPLIES);
}

/** A source the store has had supplies from, or has the owner's days for, and how long it takes. */
export interface SourceArrival extends ReorderSource {
  /** A supplier's name; null for a store, named from the store list by whoever shows it. */
  readonly name: string | null;
  /** The days counted now: the owner's, else learned. */
  readonly arrival: ArrivalDays;
  /** What Bolusi works out without the owner's days. */
  readonly learned: ArrivalDays;
}

export interface ReorderSourcesView {
  /** The store's "Pesan tiap", and whether the owner set it. */
  readonly orderEveryDays: number;
  readonly orderEverySet: boolean;
  readonly sources: readonly SourceArrival[];
}

/**
 * The store's reorder settings as the owner changes them: "Pesan tiap", and every source it has had
 * supplies from (or has days for) with how long a supply takes, learned the same way as the plan.
 */
export async function reorderSources(
  scope: Omit<ReorderScope, 'gudangs'>,
  options: Pick<ReorderPlanOptions, 'now' | 'supplies'>,
): Promise<ReorderSourcesView> {
  const supplies = await suppliesUntil(scope, options.now, options.supplies);
  const settings = await reorderSettings(scope);
  const past = pastSupplies(supplies, options.now);
  const named = new Map<string, SourceArrival>();
  const add = (source: ReorderSource, name: string | null): void => {
    const key = sourceKey(source);
    if (named.has(key)) return;
    const learned = arrivalDays(latest(past.get(key)), null);
    const set = settings.arrival.get(key);
    named.set(key, {
      kind: source.kind,
      id: source.id,
      name,
      learned,
      arrival: set === undefined ? learned : arrivalDays(latest(past.get(key)), set),
    });
  };
  for (const supply of supplies) add(supply.source, supply.name);
  const places = await placesByKey(scope, options.supplies);
  for (const key of settings.arrival.keys()) {
    const [kind, id] = key.split(':') as [ReorderSource['kind'], string];
    add({ kind, id }, places.get(key)?.name ?? null);
  }
  return {
    orderEveryDays: settings.orderEvery,
    orderEverySet: settings.orderEverySet,
    sources: [...named.values()],
  };
}

/** The store's own reorder settings: arrival days by source, "Pesan tiap", and pinned sources. */
export async function reorderSettings(scope: Omit<ReorderScope, 'gudangs'>): Promise<{
  readonly arrival: ReadonlyMap<string, number>;
  readonly orderEvery: number;
  readonly orderEverySet: boolean;
  readonly sources: ReadonlyMap<string, ReorderSource>;
}> {
  const { db, tenantId, storeId } = scope;
  const [arrival, every, sources] = await Promise.all([
    db
      .selectFrom('inventoryArrivalDays')
      .select(['sourceKind', 'sourceId', 'days'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .execute(),
    db
      .selectFrom('inventoryOrderEvery')
      .select('days')
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst(),
    db
      .selectFrom('inventoryReorderSources')
      .select(['itemId', 'sourceKind', 'sourceId'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .execute(),
  ]);
  return {
    arrival: new Map(
      arrival.map((row) => [
        sourceKey({ kind: row.sourceKind as ReorderSource['kind'], id: row.sourceId }),
        Number(row.days),
      ]),
    ),
    orderEvery: every === undefined ? DEFAULT_ORDER_EVERY_DAYS : Number(every.days),
    orderEverySet: every !== undefined,
    sources: new Map(
      sources.map((row) => [
        row.itemId,
        { kind: row.sourceKind as ReorderSource['kind'], id: row.sourceId },
      ]),
    ),
  };
}
