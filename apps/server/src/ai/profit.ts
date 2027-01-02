// Laba rugi per store (Beranda, owner decision 2026-12-09): what each store earned over a stretch of
// days, line by line, counted when asked from the records themselves, so a price filled in late or a
// change that synced late lands in the right month. Nothing is stored: a later Tutup bulan keeps a
// month's figures.
//
// - From the ledger (money/profit.ts): servisan charged less what owners took off, other money in,
//   store costs, pay when paid, cash short or over at a count, and interest on loans (the owners'
//   book included).
// - Equipment in the owners' book, worn down evenly over its months of use (money books.ts).
// - From stock at the store's moving average (inventory/stock-journal.ts): parts used, and parts a
//   count wrote off or found.
// - Parts lost on their way to another store (an owner's settlement), at the sender's average when
//   they left; found again, they come back.
// - Parts returned to a supplier for credit: the credit less what they cost the store.
// - Titip jual (inventory cost.ts): a supplier's pieces cost their payout once they are gone, and
//   are never the stores' own worth; what was counted is what the stores owe (catalog.ts).
// - Parts another store received from this one: what the receiver paid (a Gudang's harga kirim)
//   less this store's average when they left. Between stores at average cost it is nothing.
import {
  costedItems,
  foldCost,
  heldBefore,
  stockFlow,
  type CostedMovement as StockMovement,
  type StockChange,
  isStockLine,
  stockJournal,
  type Lot,
  type LotEvent,
  RESTOCK_SOURCE_KINDS,
  type SettlementOutcome,
  type StockEntry,
  type StockEntryKind,
  type StockJournal,
  type StockSourceKind,
} from '@bolusi/modules/inventory';
import {
  RETURN_STOCK_SOURCE,
  landedTotals,
  type LandedLine,
  type ReturnOutcome,
  type StockOutcome,
} from '@bolusi/modules/purchasing';
import {
  PROFIT_ACCOUNTS,
  PROFIT_LINES,
  wornDown,
  type Equipment,
  type ProfitLine,
} from '@bolusi/modules/money';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

import { groupBy } from '../group-by.js';
import { ledgerLines } from '../reports/ledger.js';

export interface StoreProfit {
  /** Rupiah per line: income positive, costs negative. */
  readonly lines: Readonly<Record<ProfitLine, number>>;
  /** Pieces counted in the days whose cost is not known yet, so their line is not complete. */
  readonly unpriced: number;
  /** The same pieces by part: the parts whose buy price an owner still has to fill in. */
  readonly unpricedItems: ReadonlyMap<string, number>;
}

export interface ProfitRange {
  /** Epoch ms, the first instant counted. */
  readonly fromMs: number;
  /** Epoch ms, the first instant after the last day. */
  readonly beforeMs: number;
}

/** One record counted into a store's profit from its stock, beside the line it went to. */
export interface ProfitPart {
  readonly storeId: string;
  readonly line: ProfitLine;
  /** Rupiah: income positive, costs and losses negative. */
  readonly amount: number;
  readonly kind: StockEntryKind;
  /** The movement's, settlement's or credit's id. */
  readonly id: string;
  readonly at: number;
  /** Null for a credit, which covers a whole return. */
  readonly itemId: string | null;
}

function emptyLines(): Record<ProfitLine, number> {
  return Object.fromEntries(PROFIT_LINES.map((line) => [line, 0])) as Record<ProfitLine, number>;
}

type Folded = Map<string, Awaited<ReturnType<typeof costedItems>>>;

type ItemFold = Folded extends Map<string, Map<string, infer Fold>> ? Fold : never;

/**
 * The folds already read on each connection, by store and part. A fold covers a part's whole
 * history, so a report showing two dates (Neraca now and before, its stock, returns and deliveries)
 * reads each part once; the next request runs on a connection of its own and reads afresh.
 */
const foldsRead = new WeakMap<TenantDb, Map<string, Map<string, ItemFold>>>();

/** The stores whose every part is already folded on each connection. */
const wholeStoresRead = new WeakMap<TenantDb, Set<string>>();

/** Each store's parts, folded once and only for the parts asked, or for all it ever moved. */
async function foldsOf(
  db: TenantDb,
  tenantId: string,
  itemsByStore: ReadonlyMap<string, ReadonlySet<string> | 'all'>,
): Promise<Folded> {
  const read = foldsRead.get(db) ?? new Map<string, Map<string, ItemFold>>();
  foldsRead.set(db, read);
  const whole = wholeStoresRead.get(db) ?? new Set<string>();
  wholeStoresRead.set(db, whole);
  const out: Folded = new Map();
  for (const [storeId, items] of itemsByStore) {
    const known = read.get(storeId) ?? new Map<string, ItemFold>();
    read.set(storeId, known);
    // The projection's reader: the same fold a device runs for one part's cost.
    if (items === 'all') {
      if (!whole.has(storeId)) {
        const folded = await costedItems(db as never, { tenantId, storeId }, 'all');
        for (const [itemId, fold] of folded) if (!known.has(itemId)) known.set(itemId, fold);
        whole.add(storeId);
      }
      // A map of its own: `atSenderCost` replaces entries in it for a business read as one.
      out.set(storeId, new Map(known));
      continue;
    }
    const missing = [...items].filter((itemId) => !known.has(itemId));
    if (missing.length > 0) {
      const folded = await costedItems(db as never, { tenantId, storeId }, missing);
      for (const [itemId, fold] of folded) known.set(itemId, fold);
    }
    out.set(storeId, new Map([...items].map((itemId) => [itemId, known.get(itemId)!] as const)));
  }
  return out;
}

/** The tenant the stores belong to (one business), or null for none. */
async function tenantOf(db: TenantDb, storeIds: readonly string[]): Promise<string | null> {
  if (storeIds.length === 0) return null;
  const row = await db
    .selectFrom('stores')
    .select('tenantId')
    .where('id', '=', storeIds[0]!)
    .executeTakeFirst();
  return row?.tenantId ?? null;
}

/** These parts (or all) as each store moved them, folded; `combined` as one business (`foldsAs`). */
async function foldsIn(
  db: TenantDb,
  storeIds: readonly string[],
  itemIds: ReadonlySet<string> | 'all',
  combined: boolean,
): Promise<Folded> {
  const tenantId = await tenantOf(db, storeIds);
  if (tenantId === null) return new Map();
  const needed = new Map(storeIds.map((storeId) => [storeId, itemIds] as const));
  return foldsAs(db, tenantId, needed, combined ? storeIds : null);
}

function need(map: Map<string, Set<string>>, storeId: string, itemId: string): void {
  const items = map.get(storeId) ?? new Set<string>();
  items.add(itemId);
  map.set(storeId, items);
}

/**
 * Refolds each store's parts with what came from another of `stores` at the sender's average when
 * it left, in place of the price the sender asked (a Gudang's harga kirim), however many of the
 * stores the goods went through.
 */
async function atSenderCost(
  db: TenantDb,
  tenantId: string,
  stores: readonly string[],
  folds: Folded,
): Promise<void> {
  const itemIds = [...new Set([...folds.values()].flatMap((items) => [...items.keys()]))];
  if (itemIds.length === 0) return;
  const arrivals = await db
    .selectFrom('inventoryMovements as r')
    .innerJoin('inventoryTransferArrivals as a', 'a.id', 'r.useId')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.storeId', '=', 't.storeId')
        .onRef('m.useId', '=', 't.id')
        .onRef('m.itemId', '=', 'r.itemId')
        .on('m.kind', '=', 'sent')
        .on('m.useKind', '=', 'transfer'),
    )
    .select([
      'r.id',
      'r.storeId',
      'r.itemId',
      't.storeId as senderId',
      'm.id as sentId',
      'm.at as sentAt',
    ])
    .where('r.storeId', 'in', stores)
    .where('t.storeId', 'in', stores)
    .where('r.kind', '=', 'received')
    .where('r.useKind', '=', 'transfer_arrival')
    .where('r.itemId', 'in', itemIds)
    .execute();
  const mine = arrivals.filter((row) => folds.get(row.storeId)?.has(row.itemId) === true);
  if (mine.length === 0) return;
  const missing = new Map<string, Set<string>>();
  for (const row of mine) {
    if (folds.get(row.senderId)?.has(row.itemId) !== true) need(missing, row.senderId, row.itemId);
  }
  const senders = await foldsOf(db, tenantId, missing);
  const foldIn = (storeId: string, itemId: string): ItemFold | undefined =>
    folds.get(storeId)?.get(itemId) ?? senders.get(storeId)?.get(itemId);
  // Goods sent on carry what they came in at, so each send is priced once every earlier one is, in
  // one pass; until its own turn an arrival has no price, never the one the sender asked. A store's
  // part is folded again only when something is sent on from it, and once at the end.
  const came = new Map<
    string,
    { storeId: string; itemId: string; prices: Map<string, number | null> }
  >();
  const setPrice = (row: (typeof mine)[number], price: number | null): void => {
    const { storeId, itemId } = row;
    const key = `${storeId}:${itemId}`;
    const waiting = came.get(key) ?? { storeId, itemId, prices: new Map<string, number | null>() };
    waiting.prices.set(row.id, price);
    came.set(key, waiting);
  };
  for (const row of mine) setPrice(row, null);
  const refold = (key: string): void => {
    const waiting = came.get(key);
    if (waiting === undefined) return;
    came.delete(key);
    const { storeId, itemId, prices } = waiting;
    const { rows, terms } = folds.get(storeId)!.get(itemId)!;
    if (!rows.some((one) => prices.has(one.id) && one.unitCost !== prices.get(one.id))) return;
    const repriced = rows.map((one) =>
      prices.has(one.id)
        ? { ...one, unitCost: prices.get(one.id)!, totalCost: null }
        : carriesOwnAverage(one)
          ? { ...one, unitCost: null, totalCost: null }
          : one,
    );
    folds.get(storeId)!.set(itemId, { rows: repriced, fold: foldCost(repriced, terms), terms });
  };
  /** What came into each store's part from another of them, in the order the part moved. */
  const cameIn = new Map<string, { row: (typeof mine)[number]; place: number }[]>();
  const places = new Map<string, ReadonlyMap<string, number>>();
  for (const [key, into] of groupBy(mine, (row) => `${row.storeId}:${row.itemId}`)) {
    const { storeId, itemId } = into[0]!;
    const order = new Map(
      folds
        .get(storeId)!
        .get(itemId)!
        .rows.map((one, place) => [one.id, place] as const),
    );
    places.set(key, order);
    cameIn.set(
      key,
      into
        .flatMap((row) => {
          const place = order.get(row.id);
          return place === undefined ? [] : [{ row, place }];
        })
        .sort((a, b) => a.place - b.place),
    );
  }
  const begun = new Set<string>();
  // What stood in the sender's stock before the send comes first, whatever the stores' clocks
  // said; two stores that each seem to wait for the other go by the date sent.
  const priceArrival = (row: (typeof mine)[number]): void => {
    if (begun.has(row.id)) return;
    begun.add(row.id);
    const sender = `${row.senderId}:${row.itemId}`;
    const left = places.get(sender)?.get(row.sentId) ?? 0;
    for (const earlier of cameIn.get(sender) ?? []) {
      if (earlier.place >= left) break;
      priceArrival(earlier.row);
    }
    refold(sender);
    setPrice(row, foldIn(row.senderId, row.itemId)?.fold.at.get(row.sentId) ?? null);
  };
  const byDateSent = [...mine].sort(
    (a, b) => Number(a.sentAt) - Number(b.sentAt) || (a.sentId < b.sentId ? -1 : 1),
  );
  for (const row of byDateSent) priceArrival(row);
  for (const key of [...came.keys()]) refold(key);
}

/**
 * Whether the server froze a movement at the store's own average (a send, and its parts back),
 * which holds the harga kirim: read as one business it goes at the average without it.
 */
function carriesOwnAverage(movement: StockMovement): boolean {
  return (
    movement.kind === 'sent' ||
    (movement.kind === 'received' &&
      RESTOCK_SOURCE_KINDS.includes(movement.useKind as StockSourceKind))
  );
}

/**
 * The folds of the parts asked; for `business` (several stores read as one), with what came from
 * another of them at the sender's average, as Laba rugi counts them together.
 */
async function foldsAs(
  db: TenantDb,
  tenantId: string,
  needed: ReadonlyMap<string, ReadonlySet<string> | 'all'>,
  business: readonly string[] | null,
): Promise<Folded> {
  const folds = await foldsOf(db, tenantId, needed);
  if (business !== null) await atSenderCost(db, tenantId, business, folds);
  return folds;
}

/** Options of the Neraca figures: the stores read as one business, or each at its own cost. */
export interface HeldOptions {
  /**
   * The stores as one business: parts one of them took in from another stand at the sender's
   * average, so a Gudang's harga kirim margin is not worth until the parts are used or sold.
   */
  readonly combined?: boolean;
}

export interface BookEquipment extends Equipment {
  readonly id: string;
  readonly storeId: string;
  readonly name: string;
}

/** The equipment in these stores' owners' book bought before `before`, never cancelled. */
export async function equipmentOf(
  db: TenantDb,
  storeIds: readonly string[],
  before: number,
): Promise<BookEquipment[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyOwnerEntries')
    .select(['id', 'storeId', 'name', 'amount', 'lifeMonths', 'createdAt'])
    .where('storeId', 'in', [...storeIds])
    .where('kind', '=', 'equipment_bought')
    .where('voidedBy', 'is', null)
    .where('createdAt', '<', String(before))
    .orderBy('createdAt')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    name: row.name ?? '',
    amount: Number(row.amount),
    lifeMonths: Number(row.lifeMonths ?? 1),
    at: Number(row.createdAt),
  }));
}

/** What these entries did to Laba rugi: one part per record, stock item and line. */
function profitParts(entries: readonly StockEntry[]): ProfitPart[] {
  const parts = new Map<string, ProfitPart>();
  for (const { id, kind, storeId, itemId, at, from, to, amount } of entries) {
    for (const [account, signed] of [
      [from, amount],
      [to, -amount],
    ] as const) {
      if (!isStockLine(account)) continue;
      const key = `${id}:${itemId ?? ''}:${account}:${kind}`;
      const was = parts.get(key)?.amount ?? 0;
      parts.set(key, { id, kind, storeId, itemId, at, line: account, amount: was + signed });
    }
  }
  return [...parts.values()];
}

/** Every store's profit over the range, for the stores asked; a store with nothing has all zeros. */
export async function storeProfits(
  db: TenantDb,
  storeIds: readonly string[],
  range: ProfitRange,
  options: {
    /** Hears every priced record counted from stock (not the ledger's lines). */
    readonly sink?: (part: ProfitPart) => void;
    /**
     * The stores as one business: parts one of them sent another count at the sender's average,
     * so a Gudang's harga kirim margin is no profit until the parts are used or sold.
     */
    readonly combined?: boolean;
  } = {},
): Promise<Map<string, StoreProfit>> {
  const { sink, combined = false } = options;
  const profits = new Map<
    string,
    { lines: Record<ProfitLine, number>; unpriced: number; unpricedItems: Map<string, number> }
  >(storeIds.map((id) => [id, { lines: emptyLines(), unpriced: 0, unpricedItems: new Map() }]));
  if (storeIds.length === 0) return profits;
  const add = (storeId: string, line: ProfitLine, amount: number) => {
    const profit = profits.get(storeId);
    if (profit !== undefined) profit.lines[line] += amount;
  };
  const unpriced = (storeId: string, itemId: string, pieces: number) => {
    const profit = profits.get(storeId);
    if (profit === undefined || pieces === 0) return;
    profit.unpriced += pieces;
    profit.unpricedItems.set(itemId, (profit.unpricedItems.get(itemId) ?? 0) + pieces);
  };
  const stores = [...storeIds];
  const from = String(range.fromMs);
  const before = String(range.beforeMs);

  // The ledger: a void posts reversing lines, dated when voided for a payment and with the entry for
  // a cash move or payout (money/applier.ts), so a sum over the days nets them in their own month.
  const ledger = await db
    .selectFrom(ledgerLines())
    .select([
      'storeId',
      'account',
      sql<string>`COALESCE(SUM(credit), 0) - COALESCE(SUM(debit), 0)`.as('amount'),
    ])
    .where('storeId', 'in', stores)
    .where('account', 'in', [...PROFIT_ACCOUNTS.keys()])
    .where('at', '>=', from)
    .where('at', '<', before)
    .groupBy(['storeId', 'account'])
    .execute();
  for (const row of ledger) add(row.storeId, PROFIT_ACCOUNTS.get(row.account)!, Number(row.amount));

  // Equipment wears down evenly over its months of use (money books.ts).
  for (const equipment of await equipmentOf(db, stores, range.beforeMs)) {
    add(
      equipment.storeId,
      'depreciation',
      wornDown(equipment, range.fromMs) - wornDown(equipment, range.beforeMs),
    );
  }

  const itemIds = await itemsMovedIn(db, stores, range);
  const journal = await stockJournalOf(db, stores, { combined, itemIds });
  const inRange = (at: number) => at >= range.fromMs && at < range.beforeMs;
  for (const part of profitParts(journal.entries.filter((entry) => inRange(entry.at)))) {
    add(part.storeId, part.line, part.amount);
    sink?.(part);
  }
  for (const { storeId, itemId, at, pieces } of journal.unpriced) {
    if (inRange(at)) unpriced(storeId, itemId, pieces);
  }
  return profits;
}

/** One stock movement with what it cost the store at its moving average then. */
export interface CostedMovement {
  readonly id: string;
  readonly at: number;
  readonly storeId: string;
  readonly itemId: string;
  readonly useId: string | null;
  readonly kind: string;
  /** Where in the store its pieces came to or left from (`StockPlace`). */
  readonly place: string;
  /** Pieces: out of stock below zero (sold, taken), back in above (put back). */
  readonly qty: number;
  /**
   * What it moved off (below zero) or onto the stock's worth, as Laba rugi counts it, or null while
   * the part has no cost here.
   */
  readonly value: number | null;
}

/**
 * The movements of a kind in the days, each at the worth it moved: the same figures Laba rugi
 * counts as parts used and goods sold, so a report's cost per part or per servisan adds up to it.
 * Several stores are read as one business, without a Gudang's harga kirim, as Laba rugi reads them.
 */
export async function costedMovements(
  db: TenantDb,
  storeIds: readonly string[],
  range: ProfitRange,
  kinds: readonly ('taken' | 'put_back' | 'sold')[],
  useKind: string | null,
): Promise<CostedMovement[]> {
  if (storeIds.length === 0) return [];
  let query = db
    .selectFrom('inventoryMovements')
    .select(['id', 'storeId', 'itemId', 'useId', 'kind', 'place', 'qty', 'at'])
    .where('storeId', 'in', [...storeIds])
    .where('kind', 'in', [...kinds])
    .where('at', '>=', String(range.fromMs))
    .where('at', '<', String(range.beforeMs));
  if (useKind !== null) query = query.where('useKind', '=', useKind);
  const moved = await query.execute();
  if (moved.length === 0) return [];
  const tenant = await db
    .selectFrom('stores')
    .select('tenantId')
    .where('id', '=', storeIds[0]!)
    .executeTakeFirst();
  if (tenant === undefined) return [];
  // Every store's own folds of these parts, as goods may have come through any of them.
  const itemIds = new Set(moved.map((row) => row.itemId));
  const needed = new Map(storeIds.map((id) => [id, itemIds] as const));
  const folds = await foldsAs(db, tenant.tenantId, needed, storeIds.length > 1 ? storeIds : null);
  return moved.map((row) => ({
    id: row.id,
    at: Number(row.at),
    storeId: row.storeId,
    itemId: row.itemId,
    useId: row.useId,
    kind: row.kind,
    place: row.place,
    qty: Number(row.qty),
    value: folds.get(row.storeId)?.get(row.itemId)?.fold.moved.get(row.id) ?? null,
  }));
}

/** What a store held of one part at a moment: usable and in Rusak, and its average then. */
export interface HeldPart {
  readonly storeId: string;
  readonly itemId: string;
  readonly stock: number;
  readonly rusak: number;
  /** Rupiah per piece at the moment, or null while the part has no cost here. */
  readonly average: number | null;
  /** What the usable pieces were worth then, to the rupiah, or null while it has no cost here. */
  readonly worth: number | null;
  /** What all its pieces were worth then, usable and in Rusak, to the rupiah (0 with no cost). */
  readonly value: number;
  /** When pieces last left for use, sale or another store; if they never did, when it first came. */
  readonly quietSince: number;
}

/** `heldParts` at several moments, each part's history read and folded once for all of them. */
export async function heldPartsAt(
  db: TenantDb,
  storeIds: readonly string[],
  moments: readonly number[],
  options: HeldOptions = {},
): Promise<HeldPart[][]> {
  if (storeIds.length === 0 || moments.length === 0) return moments.map(() => []);
  const folds = await foldsIn(db, storeIds, 'all', options.combined === true);
  return moments.map((beforeMs) =>
    [...folds].flatMap(([storeId, items]) =>
      [...items].flatMap(([itemId, costed]) => {
        const { held, average, usable, value } = heldBefore(costed.rows, costed.fold, beforeMs);
        const stock = held.get('stock') ?? 0;
        const rusak = held.get('rusak') ?? 0;
        if (stock === 0 && rusak === 0) return [];
        return [
          {
            storeId,
            itemId,
            stock,
            rusak,
            average,
            worth: usable,
            value,
            quietSince: quietSince(costed.rows, beforeMs),
          },
        ];
      }),
    ),
  );
}

/** One part's usable stock in one store over a stretch of days: what was there, and each change. */
export interface PartFlow {
  readonly storeId: string;
  readonly itemId: string;
  /** Pieces there before the days, or first counted during them as the part's stock began. */
  readonly opening: number;
  readonly changes: readonly StockChange<StockMovement>[];
}

/** Every part the stores held before the days or moved during them, from the folds `heldPartsAt` reads. */
export async function partFlows(
  db: TenantDb,
  storeIds: readonly string[],
  range: ProfitRange,
): Promise<PartFlow[]> {
  if (storeIds.length === 0) return [];
  const folds = await foldsIn(db, storeIds, 'all', false);
  return [...folds].flatMap(([storeId, items]) =>
    [...items].flatMap(([itemId, { rows }]) => {
      const counted = stockFlow(rows, range.fromMs, range.beforeMs);
      // A part's first record, when a count, is where its stock starts and no difference, as the
      // stock journal has it (inventory/stock-journal.ts).
      const [first, ...rest] = counted.changes;
      const flow =
        first !== undefined && first.movement === rows[0] && first.movement.kind === 'counted'
          ? { opening: counted.opening + first.pieces, changes: rest }
          : counted;
      return flow.opening === 0 && flow.changes.length === 0 ? [] : [{ storeId, itemId, ...flow }];
    }),
  );
}

/** When pieces last left for use, sale or another store before `beforeMs`; else when it first came. */
function quietSince(rows: readonly { at: number; kind: string }[], beforeMs: number): number {
  let left: number | null = null;
  let first = Infinity;
  for (const row of rows) {
    if (row.at >= beforeMs) continue;
    if (row.at < first) first = row.at;
    if (
      (row.kind === 'taken' || row.kind === 'sold' || row.kind === 'sent') &&
      row.at > (left ?? -Infinity)
    )
      left = row.at;
  }
  return left ?? first;
}

/** What a nota and its parts still wait for from each other, in rupiah. */
export interface OpenDeliveries {
  /** Parts counted in whose nota is not recorded yet: bought, so owed, at what they added. */
  readonly unbilled: number;
  /** Parts on a nota that have not been counted in: owed for already, so the stores' to receive. */
  readonly awaited: number;
}

/**
 * Orders' deliveries against their notas at several moments. A part counts one way or the other, by
 * how many pieces came against how many the notas name: what the deliveries came in at past the
 * notas, or what the notas ask past the deliveries. So the stock, the bills and these agree to the
 * rupiah, also between two notas of one order at different prices.
 */
export async function openDeliveriesAt(
  db: TenantDb,
  storeIds: readonly string[],
  moments: readonly number[],
  options: HeldOptions = {},
): Promise<OpenDeliveries[]> {
  if (storeIds.length === 0 || moments.length === 0) {
    return moments.map(() => ({ unbilled: 0, awaited: 0 }));
  }
  const last = Math.max(...moments);
  const first = Math.min(...moments);
  const receipts = new Map(
    (
      await db
        .selectFrom('purchasingReceipts')
        .select(['id', 'orderId', 'voidedAt'])
        .where('storeId', 'in', [...storeIds])
        .where((eb) => eb.or([eb('voidedAt', 'is', null), eb('voidedAt', '>=', String(first))]))
        .execute()
    ).map((row) => [row.id, row] as const),
  );
  const billLines = await db
    .selectFrom('purchasingBills as b')
    .innerJoin('purchasingBillLines as l', 'l.billId', 'b.id')
    .select([
      'b.id',
      'b.orderId',
      'b.billedOn',
      'b.charges',
      'l.itemId',
      'l.qty',
      'l.unitPrice',
      'l.packSize',
    ])
    .where('b.storeId', 'in', [...storeIds])
    .where('b.status', '=', 'open')
    .where('b.billedOn', '<', String(last))
    .where('b.orderId', 'is not', null)
    .orderBy('l.billId')
    .orderBy('l.position')
    .execute();
  const bills = new Map<
    string,
    { orderId: string; billedOn: number; charges: number; lines: LandedLine[] }
  >();
  for (const row of billLines) {
    const bill = bills.get(row.id) ?? {
      orderId: row.orderId!,
      billedOn: Number(row.billedOn),
      // The row's charges have the nota's discount in them already.
      charges: Number(row.charges),
      lines: [],
    };
    bill.lines.push({
      itemId: row.itemId,
      qty: Number(row.qty),
      unitPrice: Number(row.unitPrice),
      pack: { size: Number(row.packSize) },
    });
    bills.set(row.id, bill);
  }
  // Each delivery's pieces, from the parts' own movements, at what it cost.
  const delivered: {
    orderId: string;
    itemId: string;
    at: number;
    voidedAt: number | null;
    qty: number;
    worth: number | null;
  }[] = [];
  const folds =
    receipts.size === 0 ? null : await foldsIn(db, storeIds, 'all', options.combined === true);
  for (const items of folds?.values() ?? []) {
    for (const [itemId, { rows, fold }] of items) {
      for (const row of rows) {
        if (row.kind !== 'received' || row.useKind !== 'purchase_receipt' || row.at >= last)
          continue;
        const receipt = receipts.get(row.useId ?? '');
        if (receipt === undefined) continue;
        const added = fold.moved.get(row.id) ?? null;
        delivered.push({
          orderId: receipt.orderId,
          itemId,
          at: row.at,
          voidedAt: receipt.voidedAt === null ? null : Number(receipt.voidedAt),
          qty: row.qty,
          // What the delivery cost: what it added to the stock, less what it re-priced of pieces
          // taken below zero before it came (`CostFold.repriced`, which Laba rugi counts).
          worth: added === null ? null : added - (fold.repriced.get(row.id) ?? 0),
        });
      }
    }
  }
  return moments.map((beforeMs) => {
    const partKey = (orderId: string, itemId: string) => `${orderId}:${itemId}`;
    const orderBills = groupBy(
      [...bills.values()].filter((bill) => bill.billedOn < beforeMs),
      (bill) => bill.orderId,
    );
    const billed = new Map(
      [...orderBills].flatMap(([orderId, of]) =>
        [...landedTotals(of)].map(([itemId, cost]) => [partKey(orderId, itemId), cost] as const),
      ),
    );
    const parts = groupBy(
      delivered.filter(
        (row) => row.at < beforeMs && (row.voidedAt === null || row.voidedAt >= beforeMs),
      ),
      (row) => partKey(row.orderId, row.itemId),
    );
    let unbilled = 0;
    let awaited = 0;
    for (const key of new Set([...billed.keys(), ...parts.keys()])) {
      const nota = billed.get(key) ?? { cost: 0, pieces: 0 };
      const rows = parts.get(key) ?? [];
      const came = rows.reduce((sum, row) => sum + row.qty, 0);
      const worth = rows.reduce((sum, row) => sum + (row.worth ?? 0), 0);
      if (came < nota.pieces) awaited += Math.max(0, nota.cost - worth);
      if (came > nota.pieces) unbilled += Math.max(0, worth - nota.cost);
    }
    return { unbilled, awaited };
  });
}

/**
 * The parts with any stock entry of these stores in the days: moved at any store (a Kiriman of
 * theirs counted in elsewhere), or settled with nothing moved (lost, found, credited). Only their
 * folds are needed to read the days.
 */
async function itemsMovedIn(
  db: TenantDb,
  storeIds: readonly string[],
  { fromMs, beforeMs }: ProfitRange,
): Promise<ReadonlySet<string>> {
  const [from, before] = [String(fromMs), String(beforeMs)];
  const stores = [...storeIds];
  const { rows } = await sql<{ itemId: string }>`
    SELECT item_id AS "itemId" FROM inventory_movements WHERE at >= ${from} AND at < ${before}
    UNION
    SELECT l.item_id FROM inventory_transfer_settlement_lines l
      JOIN inventory_transfer_settlements s ON s.id = l.settlement_id
      WHERE s.at >= ${from} AND s.at < ${before}
    UNION
    SELECT l.item_id FROM purchasing_return_settlement_lines l
      JOIN purchasing_return_settlements s ON s.id = l.settlement_id
      WHERE s.store_id = ANY(${stores}) AND s.at >= ${from} AND s.at < ${before}`.execute(db);
  return new Set(rows.map((row) => row.itemId));
}

/** The stock entries of these stores' whole history (reports/stock-journal.ts). */
export async function stockJournalOf(
  db: TenantDb,
  storeIds: readonly string[],
  options: HeldOptions & {
    /** Only these parts' entries; every part's without it. */
    readonly itemIds?: ReadonlySet<string>;
  } = {},
): Promise<StockJournal> {
  const combined = options.combined === true;
  const folds = await foldsIn(db, storeIds, options.itemIds ?? 'all', combined);
  if (folds.size === 0) return { entries: [], unpriced: [] };
  const stores = [...storeIds];
  const items = [...folds].flatMap(([storeId, parts]) =>
    [...parts].map(([itemId, { rows, fold }]) => ({ storeId, itemId, rows, fold })),
  );
  const lots = new Map<string, Lot & { sent: string[]; events: LotEvent[] }>();
  const lotOf = (id: string, itemId: string) => lots.get(`${id}:${itemId}`);
  for (const { storeId, itemId, rows } of items) {
    for (const row of rows) {
      if (row.kind !== 'sent' || row.useId === null) continue;
      if (row.useKind !== 'transfer' && row.useKind !== 'supplier_return') continue;
      const key = `${row.useId}:${itemId}`;
      const account = row.useKind === 'transfer' ? 'transit' : 'returns';
      const lot = lots.get(key) ?? { account, storeId, itemId, sent: [], events: [] };
      lot.sent.push(row.id);
      lots.set(key, lot);
    }
  }

  // Kiriman these stores sent: cancelled, counted in (and voided), or settled by an owner.
  const cancelled = await db
    .selectFrom('inventoryTransfers as t')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 't.id')
        .onRef('m.storeId', '=', 't.storeId')
        .on('m.useKind', '=', 'transfer')
        .on('m.kind', '=', 'sent'),
    )
    .select(['t.id', 't.cancelledAt', 'm.itemId', 'm.qty'])
    .where('t.storeId', 'in', stores)
    .where('t.cancelledAt', 'is not', null)
    .execute();
  for (const row of cancelled) {
    lotOf(row.id, row.itemId)?.events.push({
      kind: 'shelf',
      id: row.id,
      at: Number(row.cancelledAt),
      pieces: -Number(row.qty),
      source: { kind: 'transfer_cancel', id: row.id },
    });
  }
  const arrivals = await db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .innerJoin('inventoryMovements as r', (join) =>
      join
        .onRef('r.useId', '=', 'a.id')
        .on('r.useKind', '=', 'transfer_arrival')
        .on('r.kind', '=', 'received'),
    )
    .leftJoin('inventoryCosts as c', 'c.movementId', 'r.id')
    .select([
      'r.id',
      'r.at',
      'r.itemId',
      'r.qty',
      'r.storeId as receiverId',
      't.id as transferId',
      'a.voidedAt',
      'c.unitCost',
    ])
    .where('t.storeId', 'in', stores)
    .execute();
  for (const row of arrivals) {
    const lot = lotOf(row.transferId, row.itemId);
    if (lot === undefined) continue;
    const pieces = Number(row.qty);
    const arrival = {
      kind: 'arrival' as const,
      id: row.id,
      movementId: row.id,
      price: row.unitCost === null ? null : pieces * Number(row.unitCost),
      inside: combined && storeIds.includes(row.receiverId),
      voided: row.voidedAt !== null,
    };
    lot.events.push({ ...arrival, at: Number(row.at), pieces });
    if (row.voidedAt !== null) {
      lot.events.push({ ...arrival, at: Number(row.voidedAt), pieces: -pieces });
    }
  }
  const settled = await db
    .selectFrom('inventoryTransferSettlementLines as l')
    .innerJoin('inventoryTransferSettlements as s', 's.id', 'l.settlementId')
    .innerJoin('inventoryTransfers as t', 't.id', 's.transferId')
    .select(['s.id', 's.at', 't.id as transferId', 'l.itemId', 'l.outcome', 'l.qty'])
    .where('t.storeId', 'in', stores)
    .execute();
  for (const row of settled) {
    const qty = Number(row.qty);
    const outcome = row.outcome as SettlementOutcome;
    // Broken pieces the receiver pays for are an arrival of their own there, read above.
    if (outcome === 'charged') continue;
    const event = { id: row.id, at: Number(row.at) };
    lotOf(row.transferId, row.itemId)?.events.push(
      outcome === 'lost' || outcome === 'found'
        ? { ...event, kind: outcome, pieces: outcome === 'lost' ? qty : -qty }
        : {
            ...event,
            kind: 'shelf',
            pieces: outcome === 'arrived' ? -qty : qty,
            source: { kind: 'transfer_settlement', id: row.id },
          },
    );
  }

  // Returns to suppliers: credited, refused or replaced.
  const turns = await db
    .selectFrom('purchasingReturnSettlementLines as l')
    .innerJoin('purchasingReturnSettlements as s', 's.id', 'l.settlementId')
    .select(['s.id', 's.at', 's.returnId', 's.outcome', 'l.itemId', 'l.qty'])
    .where('s.storeId', 'in', stores)
    .execute();
  for (const row of turns) {
    const event = { id: row.id, at: Number(row.at), pieces: Number(row.qty) };
    const outcome = row.outcome as ReturnOutcome;
    lotOf(row.returnId, row.itemId)?.events.push(
      outcome === 'credited'
        ? { ...event, kind: 'credit' }
        : outcome === 'unbilled'
          ? { ...event, kind: 'unbilled' }
          : {
              ...event,
              kind: 'shelf',
              source: {
                kind: RETURN_STOCK_SOURCE[outcome],
                id: row.id,
              },
            },
    );
  }
  // An answer an owner undid: its pieces came onto the shelf, and went off it again when undone.
  const undone = await db
    .selectFrom('purchasingReturnSettlementLines as l')
    .innerJoin('purchasingReturnUndone as u', 'u.id', 'l.settlementId')
    .select(['u.id', 'u.settledAt', 'u.undoneAt', 'u.returnId', 'u.outcome', 'l.itemId', 'l.qty'])
    .where('u.storeId', 'in', stores)
    .execute();
  for (const row of undone) {
    if ((row.outcome as ReturnOutcome) === 'unbilled') {
      const pieces = Number(row.qty);
      lotOf(row.returnId, row.itemId)?.events.push(
        { kind: 'unbilled', id: row.id, at: Number(row.settledAt), pieces },
        { kind: 'unbilled', id: row.id, at: Number(row.undoneAt), pieces: -pieces },
      );
      continue;
    }
    const source = {
      kind: RETURN_STOCK_SOURCE[row.outcome as StockOutcome],
      id: row.id,
    };
    const pieces = Number(row.qty);
    lotOf(row.returnId, row.itemId)?.events.push(
      { kind: 'shelf', id: row.id, at: Number(row.settledAt), pieces, source },
      {
        kind: 'shelf',
        id: row.id,
        at: Number(row.undoneAt),
        pieces: -pieces,
        source,
        undone: true,
      },
    );
  }
  const credits = await db
    .selectFrom('purchasingReturnSettlements as s')
    .innerJoin('purchasingCredits as c', 'c.id', 's.id')
    .select(['s.id', 's.at', 's.storeId', 'c.amount'])
    .where('s.storeId', 'in', stores)
    .where('s.outcome', '=', 'credited')
    .execute();
  return stockJournal({
    items,
    lots: [...lots.values()],
    credits: credits.map((row) => ({ ...row, at: Number(row.at), amount: Number(row.amount) })),
  });
}
