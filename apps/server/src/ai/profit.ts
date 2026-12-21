// Laba rugi per store (Beranda, owner decision 2026-12-09): what each store earned over a stretch of
// days, line by line, counted when asked from the records themselves, so a price filled in late or a
// change that synced late lands in the right month. Nothing is stored: a later Tutup bulan keeps a
// month's figures.
//
// - From the ledger (money/profit.ts): servisan charged less what owners took off, other money in,
//   store costs, pay when paid, cash short or over at a count, and interest on loans (the owners'
//   book included).
// - Equipment in the owners' book, worn down evenly over its months of use (money books.ts).
// - From stock at the store's moving average (inventory/stock-profit.ts): parts used, and parts a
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
  NO_STOCK_PROFIT,
  shareOf,
  sliceOf,
  stockProfitOfItem,
  type CostFold,
} from '@bolusi/modules/inventory';
import { settledBefore } from '@bolusi/modules/purchasing';
import {
  PROFIT_ACCOUNTS,
  PROFIT_LINES,
  wornDown,
  type Equipment,
  type ProfitLine,
} from '@bolusi/modules/money';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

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
  /** A part used, sold or counted; parts lost or found on the way; a supplier's credit. */
  readonly kind: 'used' | 'sold' | 'counted' | 'repriced' | 'lost' | 'found' | 'credit' | 'shipped';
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

/** Every part each store ever moved, folded; for `combined`, as one business (`foldsAs`). */
async function wholeFolds(
  db: TenantDb,
  storeIds: readonly string[],
  options: HeldOptions,
): Promise<Folded> {
  const tenantId = await tenantOf(db, storeIds);
  if (tenantId === null) return new Map();
  const all = new Map(storeIds.map((storeId) => [storeId, 'all'] as const));
  return foldsAs(db, tenantId, all, options.combined ? storeIds : null);
}

/** The average a store's movement left or came in at, or null while its part has no cost here. */
function averageAt(folds: Folded, storeId: string, itemId: string, movementId: string) {
  const fold: CostFold | undefined = folds.get(storeId)?.get(itemId)?.fold;
  return fold?.at.get(movementId) ?? null;
}

function need(map: Map<string, Set<string>>, storeId: string, itemId: string): void {
  const items = map.get(storeId) ?? new Set<string>();
  items.add(itemId);
  map.set(storeId, items);
}

/**
 * Refolds each store's parts with what came from another of `stores` at the sender's average when
 * it left, in place of the price the sender asked (a Gudang's harga kirim).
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
    .select(['r.id', 'r.storeId', 'r.itemId', 't.storeId as senderId', 'm.id as sentId'])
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
  const senderAverage = (storeId: string, itemId: string, movementId: string) =>
    (folds.get(storeId)?.get(itemId) ?? senders.get(storeId)?.get(itemId))?.fold.at.get(
      movementId,
    ) ?? null;
  // Every sender's average first, from its own receipts, before any receiver is refolded.
  const prices = new Map(
    mine.map((row) => [row.id, senderAverage(row.senderId, row.itemId, row.sentId)] as const),
  );
  for (const row of mine) {
    const items = folds.get(row.storeId)!;
    const { rows, terms } = items.get(row.itemId)!;
    if (!rows.some((one) => prices.has(one.id) && one.unitCost !== prices.get(one.id))) continue;
    const repriced = rows.map((one) =>
      prices.has(one.id) ? { ...one, unitCost: prices.get(one.id)! } : one,
    );
    items.set(row.itemId, { rows: repriced, fold: foldCost(repriced, terms), terms });
  }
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
    .selectFrom(ledgerLines(db))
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

  const tenant = await db
    .selectFrom('stores')
    .select('tenantId')
    .where('id', '=', stores[0]!)
    .executeTakeFirst();
  if (tenant === undefined) return profits;
  const tenantId = tenant.tenantId;

  // The parts whose fold each store needs: those used, sold or counted in the days, and those of the
  // settlements, credits and arrivals below (each at the store the parts left).
  const needed = new Map<string, Set<string>>();
  const moved = await db
    .selectFrom('inventoryMovements')
    .select(['storeId', 'itemId'])
    .distinct()
    .where('storeId', 'in', stores)
    .where('kind', 'in', ['taken', 'put_back', 'sold', 'counted'])
    .where('at', '>=', from)
    .where('at', '<', before)
    .execute();
  for (const row of moved) need(needed, row.storeId, row.itemId);

  // Parts an owner wrote off as lost on the way, or found again, on transfers these stores sent.
  const settled = await db
    .selectFrom('inventoryTransferSettlementLines as l')
    .innerJoin('inventoryTransferSettlements as s', 's.id', 'l.settlementId')
    .innerJoin('inventoryTransfers as t', 't.id', 's.transferId')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.storeId', '=', 't.storeId')
        .onRef('m.useId', '=', 't.id')
        .onRef('m.itemId', '=', 'l.itemId')
        .on('m.kind', '=', 'sent')
        .on('m.useKind', '=', 'transfer'),
    )
    .select(['s.id', 's.at', 't.storeId', 'l.itemId', 'l.outcome', 'l.qty', 'm.id as movementId'])
    .where('t.storeId', 'in', stores)
    .where('l.outcome', 'in', ['lost', 'found'])
    .where('s.at', '>=', from)
    .where('s.at', '<', before)
    .execute();
  for (const row of settled) need(needed, row.storeId, row.itemId);

  // Parts these stores returned to a supplier and were given credit for.
  const credited = await db
    .selectFrom('purchasingReturnSettlements as s')
    .innerJoin('purchasingCredits as c', 'c.id', 's.id')
    .select(['s.id', 's.at', 's.storeId', 's.returnId', 'c.amount'])
    .where('s.storeId', 'in', stores)
    .where('s.outcome', '=', 'credited')
    .where('s.at', '>=', from)
    .where('s.at', '<', before)
    .execute();
  // Each credited part costs its slice of what the return's pieces left at, after the pieces
  // settlements before it took: so credits and what is still out (Neraca) add up to the rupiah.
  const creditReturns = [...new Set(credited.map((row) => row.returnId))];
  const creditTurns =
    credited.length === 0
      ? []
      : await db
          .selectFrom('purchasingReturnSettlementLines as l')
          .innerJoin('purchasingReturnSettlements as s', 's.id', 'l.settlementId')
          .select(['s.id', 's.at', 's.storeId', 's.returnId', 'l.itemId', 'l.qty'])
          .where('s.returnId', 'in', creditReturns)
          .execute();
  const creditIds = new Set(credited.map((row) => row.id));
  const creditLines = creditTurns.filter((row) => creditIds.has(row.id));
  const creditSent =
    credited.length === 0
      ? []
      : await db
          .selectFrom('inventoryMovements')
          .select(['storeId', 'useId', 'itemId', 'id', 'qty'])
          .where('storeId', 'in', stores)
          .where('kind', '=', 'sent')
          .where('useKind', '=', 'supplier_return')
          .where('useId', 'in', creditReturns)
          .execute();
  for (const row of creditSent) need(needed, row.storeId, row.itemId);

  // Parts another store counted in, in the days, from transfers these stores sent; an arrival an
  // owner voided never came.
  const arrived = await db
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
    .leftJoin('inventoryCosts as c', 'c.movementId', 'r.id')
    .select([
      'r.id',
      'r.at',
      'r.storeId as receiverId',
      't.storeId as senderId',
      'r.itemId',
      'r.qty',
      'c.unitCost',
      'm.id as sentId',
    ])
    .where('t.storeId', 'in', stores)
    .where('r.kind', '=', 'received')
    .where('r.useKind', '=', 'transfer_arrival')
    .where('a.voidedAt', 'is', null)
    .where('r.at', '>=', from)
    .where('r.at', '<', before)
    .execute();
  for (const row of arrived) need(needed, row.senderId, row.itemId);

  const folds = await foldsAs(db, tenantId, needed, combined ? stores : null);

  for (const [storeId, items] of folds) {
    for (const [itemId, { rows, fold }] of items) {
      const stock =
        rows.length === 0
          ? NO_STOCK_PROFIT
          : stockProfitOfItem(
              rows,
              fold,
              range,
              sink &&
                ((movement, line, amount) =>
                  sink({
                    storeId,
                    line: line === 'used' ? 'parts' : line === 'sold' ? 'goods' : 'stock',
                    amount,
                    kind: line,
                    id: movement.id,
                    at: movement.at,
                    itemId,
                  })),
            );
      add(storeId, 'parts', stock.used);
      add(storeId, 'goods', stock.sold);
      add(storeId, 'stock', stock.counted + stock.repriced);
      unpriced(storeId, itemId, stock.unpriced);
    }
  }

  for (const row of settled) {
    const average = averageAt(folds, row.storeId, row.itemId, row.movementId);
    const qty = Number(row.qty);
    if (average === null) unpriced(row.storeId, row.itemId, qty);
    else {
      const amount = (row.outcome === 'lost' ? -qty : qty) * average;
      add(row.storeId, 'stock', amount);
      sink?.({
        storeId: row.storeId,
        line: 'stock',
        amount,
        kind: row.outcome === 'lost' ? 'lost' : 'found',
        id: row.id,
        at: Number(row.at),
        itemId: row.itemId,
      });
    }
  }

  const creditOf = new Map(credited.map((row) => [row.id, Number(row.amount)]));
  const creditStore = new Map(credited.map((row) => [row.id, row.storeId]));
  const creditAt = new Map(credited.map((row) => [row.id, Number(row.at)]));
  const creditCost = new Map<string, number | null>();
  const leftOnReturns = returnedWorths(
    creditSent.map((row) => ({ ...row, returnId: row.useId ?? '' })),
    folds,
  );
  for (const row of creditLines) {
    const out = leftOnReturns.get(`${row.returnId}:${row.itemId}`);
    if (out === undefined) continue;
    const qty = Number(row.qty);
    const before = creditCost.get(row.id);
    if (out.worth === null) unpriced(row.storeId, row.itemId, qty);
    const taken = creditTurns
      .filter(
        (turn) =>
          turn.returnId === row.returnId && turn.itemId === row.itemId && settledBefore(turn, row),
      )
      .reduce((sum, turn) => sum + Number(turn.qty), 0);
    creditCost.set(
      row.id,
      out.worth === null || before === null
        ? null
        : (before ?? 0) + sliceOf(out.worth, out.pieces, taken, qty),
    );
  }
  for (const [id, amount] of creditOf) {
    const cost = creditCost.get(id) ?? 0;
    if (cost === null) continue;
    add(creditStore.get(id)!, 'stock', amount - cost);
    sink?.({
      storeId: creditStore.get(id)!,
      line: 'stock',
      amount: amount - cost,
      kind: 'credit',
      id,
      at: creditAt.get(id)!,
      itemId: null,
    });
  }

  // As one business, what another of the stores took in earned nothing yet; what a store outside
  // them took in did.
  for (const row of arrived) {
    if (combined && storeIds.includes(row.receiverId)) continue;
    // Titip jual sent on is still its supplier's: the sender earned nothing on it.
    if (folds.get(row.senderId)?.get(row.itemId)?.fold.consigned.has(row.sentId) === true) continue;
    const average = averageAt(folds, row.senderId, row.itemId, row.sentId);
    const qty = Number(row.qty);
    if (average === null || row.unitCost === null) unpriced(row.senderId, row.itemId, qty);
    else {
      const amount = qty * (Number(row.unitCost) - average);
      add(row.senderId, 'shipped', amount);
      sink?.({
        storeId: row.senderId,
        line: 'shipped',
        amount,
        kind: 'shipped',
        id: row.id,
        at: Number(row.at),
        itemId: row.itemId,
      });
    }
  }

  return profits;
}

/** A store's profit: the sum of its lines. */
export function profitTotal(profit: StoreProfit): number {
  return PROFIT_LINES.reduce((sum, line) => sum + profit.lines[line], 0);
}

/** One stock movement with what it cost the store at its moving average then. */
export interface CostedMovement {
  readonly storeId: string;
  readonly itemId: string;
  readonly useId: string | null;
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
    .select(['id', 'storeId', 'itemId', 'useId', 'qty'])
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
  const needed = new Map<string, Set<string>>();
  for (const row of moved) need(needed, row.storeId, row.itemId);
  const folds = await foldsOf(db, tenant.tenantId, needed);
  return moved.map((row) => ({
    storeId: row.storeId,
    itemId: row.itemId,
    useId: row.useId,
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

/**
 * Every part the stores held just before `beforeMs`, each at the moving average it stood at then:
 * what Laba rugi would count it at if it were used. Parts held at nothing are left out.
 */
export async function heldParts(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  options: HeldOptions = {},
): Promise<HeldPart[]> {
  return (await heldPartsAt(db, storeIds, [beforeMs], options))[0]!;
}

/** `heldParts` at several moments, each part's history read and folded once for all of them. */
export async function heldPartsAt(
  db: TenantDb,
  storeIds: readonly string[],
  moments: readonly number[],
  options: HeldOptions = {},
): Promise<HeldPart[][]> {
  if (storeIds.length === 0 || moments.length === 0) return moments.map(() => []);
  const folds = await wholeFolds(db, storeIds, options);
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

/**
 * What the stores owed suppliers just before `beforeMs` for parts already counted in whose bill was
 * not recorded yet: each delivery's pieces past what the order's standing bills billed by then, at
 * what they cost (their typed price, or the average they came in at). Bills pay
 * an order's earliest deliveries first. Neraca holds it as Utang, so goods bought on credit never
 * read as the owner's until the nota comes.
 */
export async function unbilledDeliveries(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  options: HeldOptions = {},
): Promise<number> {
  return (await unbilledDeliveriesAt(db, storeIds, [beforeMs], options))[0]!;
}

/** `unbilledDeliveries` at several moments, from the folds and one read of the receipts and bills. */
export async function unbilledDeliveriesAt(
  db: TenantDb,
  storeIds: readonly string[],
  moments: readonly number[],
  options: HeldOptions = {},
): Promise<number[]> {
  if (storeIds.length === 0 || moments.length === 0) return moments.map(() => 0);
  const last = Math.max(...moments);
  const receipts = new Map(
    (
      await db
        .selectFrom('purchasingReceipts')
        .select(['id', 'orderId', 'voidedAt'])
        .where('storeId', 'in', [...storeIds])
        .where((eb) => eb.or([eb('voidedAt', 'is', null), eb('voidedAt', '>=', String(last))]))
        .execute()
    ).map((row) => [row.id, row] as const),
  );
  if (receipts.size === 0) return moments.map(() => 0);
  const billed = await db
    .selectFrom('purchasingBills as b')
    .innerJoin('purchasingBillLines as l', 'l.billId', 'b.id')
    .select([
      'b.orderId',
      'b.billedOn',
      'l.itemId',
      sql<string>`SUM(l.qty * l.pack_size)`.as('pieces'),
    ])
    .where('b.storeId', 'in', [...storeIds])
    .where('b.status', '=', 'open')
    .where('b.billedOn', '<', String(last))
    .where('b.orderId', 'is not', null)
    .groupBy(['b.orderId', 'b.billedOn', 'l.itemId'])
    .execute();
  // Each delivery's pieces, from the parts' own movements, at what it cost.
  const folds = await wholeFolds(db, storeIds, options);
  const delivered: {
    orderId: string;
    itemId: string;
    id: string;
    at: number;
    voidedAt: number | null;
    qty: number;
    worth: number | null;
  }[] = [];
  for (const items of folds.values()) {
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
          id: row.id,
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
  // The newest deliveries first: those are the ones not billed yet.
  delivered.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return moments.map((beforeMs) => {
    // Pieces per order and part still unbilled.
    const unbilled = new Map<string, Map<string, number>>();
    const add = (orderId: string, itemId: string, pieces: number) => {
      const items = unbilled.get(orderId) ?? new Map<string, number>();
      unbilled.set(orderId, items);
      items.set(itemId, (items.get(itemId) ?? 0) + pieces);
    };
    const standing = delivered.filter(
      (row) => row.at < beforeMs && (row.voidedAt === null || row.voidedAt >= beforeMs),
    );
    for (const row of standing) add(row.orderId, row.itemId, row.qty);
    for (const bill of billed) {
      if (Number(bill.billedOn) < beforeMs) add(bill.orderId!, bill.itemId, -Number(bill.pieces));
    }
    let owed = 0;
    for (const row of standing) {
      const items = unbilled.get(row.orderId)!;
      const left = items.get(row.itemId)!;
      if (left <= 0) continue;
      const pieces = Math.min(left, row.qty);
      items.set(row.itemId, left - pieces);
      if (row.worth !== null) {
        owed += pieces === row.qty ? row.worth : shareOf(row.worth, pieces, row.qty);
      }
    }
    return owed;
  });
}

/**
 * What each return's pieces of a part left at, all together, and how many, by
 * `${returnId}:${itemId}`: null worth while one of them left with no cost.
 */
function returnedWorths(
  sent: readonly {
    readonly storeId: string;
    readonly returnId: string;
    readonly itemId: string;
    readonly id: string;
    readonly qty: number | string;
  }[],
  folds: Folded,
): Map<string, { worth: number | null; pieces: number }> {
  const out = new Map<string, { worth: number | null; pieces: number }>();
  for (const row of sent) {
    const k = `${row.returnId}:${row.itemId}`;
    const was = out.get(k) ?? { worth: 0, pieces: 0 };
    const left = folds.get(row.storeId)?.get(row.itemId)?.fold.moved.get(row.id) ?? null;
    out.set(k, {
      worth: was.worth === null || left === null ? null : was.worth - left,
      pieces: was.pieces + Math.abs(Number(row.qty)),
    });
  }
  return out;
}

/**
 * What the parts the stores sent back to suppliers were worth when they left, for the pieces whose
 * return was not settled yet just before `beforeMs`: no longer on a shelf or in Rusak, not yet a
 * credit, a replacement or back. Neraca holds them as Harta, so a return never reads as a loss.
 */
export async function partsOutOnReturns(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  options: HeldOptions = {},
): Promise<number> {
  if (storeIds.length === 0) return 0;
  const sent = await db
    .selectFrom('purchasingReturns as r')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'r.id')
        .onRef('m.storeId', '=', 'r.storeId')
        .on('m.useKind', '=', 'supplier_return')
        .on('m.kind', '=', 'sent'),
    )
    .select(['r.tenantId', 'r.storeId', 'r.id as returnId', 'm.id', 'm.itemId', 'm.qty'])
    .where('r.storeId', 'in', [...storeIds])
    .where('m.at', '<', String(beforeMs))
    .execute();
  const first = sent[0];
  if (first === undefined) return 0;
  const settled = await db
    .selectFrom('purchasingReturnSettlementLines as l')
    .innerJoin('purchasingReturnSettlements as s', 's.id', 'l.settlementId')
    .select(['s.returnId', 'l.itemId', sql<string>`SUM(l.qty)`.as('pieces')])
    .where('s.storeId', 'in', [...storeIds])
    .where('s.at', '<', String(beforeMs))
    .groupBy(['s.returnId', 'l.itemId'])
    .execute();
  const done = new Map<string, number>(
    settled.map((row) => [`${row.returnId}:${row.itemId}`, Number(row.pieces)]),
  );
  const needed = new Map<string, Set<string>>();
  for (const row of sent) need(needed, row.storeId, row.itemId);
  const folds = await foldsAs(db, first.tenantId, needed, options.combined ? storeIds : null);
  let out = 0;
  for (const [k, { worth, pieces }] of returnedWorths(sent, folds)) {
    if (worth === null) continue;
    out += shareOf(worth, Math.max(0, pieces - (done.get(k) ?? 0)), pieces);
  }
  return out;
}

/**
 * What the parts the stores sent to another store were worth when they left, for the pieces not
 * accounted for yet just before `beforeMs`: not counted in there, not back on the sender's shelf and
 * not written off (the transfer's "Belum sampai", transfers/state.ts). Still the sender's, so
 * Neraca holds them as Harta until they arrive. An arrival counted in before the sender settles
 * it reads below zero here, against the parts the receiver already holds.
 */
export async function partsInTransit(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  options: HeldOptions = {},
): Promise<number> {
  if (storeIds.length === 0) return 0;
  const at = String(beforeMs);
  const sent = await db
    .selectFrom('inventoryTransfers as t')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 't.id')
        .onRef('m.storeId', '=', 't.storeId')
        .on('m.useKind', '=', 'transfer')
        .on('m.kind', '=', 'sent'),
    )
    .select([
      't.tenantId',
      't.storeId',
      't.id as transferId',
      't.cancelledAt',
      'm.id',
      'm.itemId',
      'm.qty',
    ])
    .where('t.storeId', 'in', [...storeIds])
    .where('m.at', '<', at)
    .execute();
  const first = sent[0];
  if (first === undefined) return 0;
  const transferIds = [...new Set(sent.map((row) => row.transferId))];
  const key = (transferId: string, itemId: string) => `${transferId}:${itemId}`;
  // Pieces accounted for per transfer and part: arrived, back, lost less found, less taken back
  // and then arrived after all. A voided arrival counted until it was voided.
  const done = new Map<string, number>();
  const add = (transferId: string, itemId: string, qty: number) =>
    done.set(key(transferId, itemId), (done.get(key(transferId, itemId)) ?? 0) + qty);
  const arrivals = await db
    .selectFrom('inventoryTransferArrivalLines as l')
    .innerJoin('inventoryTransferArrivals as a', 'a.id', 'l.arrivalId')
    .select(['l.transferId', 'l.itemId', sql<string>`SUM(l.qty)`.as('qty')])
    .where('l.transferId', 'in', transferIds)
    .where('a.at', '<', at)
    .where((eb) => eb.or([eb('a.voidedAt', 'is', null), eb('a.voidedAt', '>=', at)]))
    .groupBy(['l.transferId', 'l.itemId'])
    .execute();
  for (const row of arrivals) add(row.transferId, row.itemId, Number(row.qty));
  const settled = await db
    .selectFrom('inventoryTransferSettlementLines as l')
    .innerJoin('inventoryTransferSettlements as s', 's.id', 'l.settlementId')
    .select(['l.transferId', 'l.itemId', 'l.outcome', sql<string>`SUM(l.qty)`.as('qty')])
    .where('l.transferId', 'in', transferIds)
    .where('s.at', '<', at)
    .groupBy(['l.transferId', 'l.itemId', 'l.outcome'])
    .execute();
  for (const row of settled) {
    const qty = Number(row.qty);
    add(row.transferId, row.itemId, row.outcome === 'back' || row.outcome === 'lost' ? qty : -qty);
  }
  const needed = new Map<string, Set<string>>();
  for (const row of sent) need(needed, row.storeId, row.itemId);
  const folds = await foldsAs(db, first.tenantId, needed, options.combined ? storeIds : null);
  let out = 0;
  for (const row of sent) {
    const qty = -Number(row.qty);
    // A cancel takes everything sent back to the shelf.
    const cancelled = row.cancelledAt !== null && Number(row.cancelledAt) < beforeMs;
    const k = key(row.transferId, row.itemId);
    const accounted = (cancelled ? qty : 0) + (done.get(k) ?? 0);
    done.delete(k);
    const open = qty - accounted;
    if (open === 0) continue;
    const fold = folds.get(row.storeId)?.get(row.itemId)?.fold;
    const left = fold?.moved.get(row.id) ?? null;
    if (left === null) continue;
    out += open === qty ? -left : shareOf(-left, open, qty);
  }
  return out;
}
