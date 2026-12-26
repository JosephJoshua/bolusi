// What a transfer says about stock moving, checked by the movement rules on the device and on the
// server: a part leaves or enters a store's stock only as the transfer's own records list it, in its
// quantity, recorded by the same person in the same save. Each movement comes once (the movement
// rules refuse a second one for the same record and part).
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import {
  FROZEN_SEND_KINDS,
  shippingPrice,
  type SettlementOutcome,
  type StockSinkKind,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import type { StockSourceTarget, SystemCostInput } from '../stock-source.js';
import { costedItems } from '../use-costs.js';
import { markupsAt } from './markups-at.js';
import { damageByOwner, loadTransferState } from './state.js';

const { refuse } = INVENTORY_REFUSALS;

type Db = Kysely<InventoryDatabase>;

interface LineCheck {
  readonly op: SignedOperation;
  readonly sourceId: string;
  readonly itemId: string;
  readonly qty: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  readonly db: Kysely<any>;
  /** The server writing it itself: what an owner decided about broken pieces (damage.ts). */
  readonly bySystem?: boolean;
}

/** The place a movement op names: Rusak, or the usable stock. */
const placeOf = (op: SignedOperation): string =>
  (op.payload as { readonly place?: string }).place ?? 'stock';

function mismatch(): Error {
  return refuse('transferMismatch', {
    code: 'VALIDATION_FAILED',
    details: { field: 'qty', issue: 'not as the transfer lists it' },
  });
}

/**
 * The transfer's number, when this store sent it, by this person, with this part: leaving in the
 * qty the transfer lists, to the store it names; or, on a cancel, coming back in the qty that left.
 */
async function sentLine(
  { op, sourceId, itemId, qty, db }: LineCheck,
  cancelled: boolean,
): Promise<{ readonly label: string }> {
  const row = await (db as Db)
    .selectFrom('inventoryTransfers as t')
    .leftJoin('inventoryTransferLines as l', (join) =>
      join.onRef('l.transferId', '=', 't.id').on('l.itemId', '=', itemId),
    )
    .select(['t.transferNumber', 't.toStoreId', 't.place', 't.sentBy', 't.cancelledBy', 'l.qty'])
    .where('t.id', '=', sourceId)
    .where('t.tenantId', '=', op.tenantId)
    .where('t.storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (row === undefined || row.qty === null || row.place !== placeOf(op)) throw mismatch();
  if (cancelled) {
    const line = (await loadTransferState(db as Db, op.tenantId, sourceId))?.lines.find(
      (candidate) => candidate.itemId === itemId,
    );
    if (row.cancelledBy !== op.userId || line?.sent !== qty) throw mismatch();
  } else {
    const { sink } = op.payload as { sink: { toStoreId?: string } };
    if (row.sentBy !== op.userId || Number(row.qty) !== qty || sink.toStoreId !== row.toStoreId) {
      throw mismatch();
    }
  }
  return { label: row.transferNumber };
}

async function arrivalLine({
  op,
  sourceId,
  itemId,
  qty,
  db,
}: LineCheck): Promise<{ readonly label: string }> {
  const row = await (db as Db)
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .leftJoin('inventoryTransferArrivalLines as l', (join) =>
      join.onRef('l.arrivalId', '=', 'a.id').on('l.itemId', '=', itemId),
    )
    .select(['t.transferNumber', 't.place', 'a.settlementId', 'a.userId', 'l.qty'])
    .where('a.id', '=', sourceId)
    .where('a.tenantId', '=', op.tenantId)
    .where('a.storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (
    row === undefined ||
    row.qty === null ||
    Number(row.qty) !== qty ||
    row.userId !== op.userId ||
    // Broken pieces this store pays for come into its Rusak, whatever place the Kiriman left from.
    placeOf(op) !== (row.settlementId === null ? row.place : 'rusak')
  ) {
    throw mismatch();
  }
  return { label: row.transferNumber };
}

async function settlementLine(
  { op, sourceId, itemId, qty, db }: LineCheck,
  outcome: SettlementOutcome,
): Promise<{ readonly label: string }> {
  const row = await (db as Db)
    .selectFrom('inventoryTransferSettlements as s')
    .innerJoin('inventoryTransfers as t', 't.id', 's.transferId')
    .leftJoin('inventoryTransferSettlementLines as l', (join) =>
      join
        .onRef('l.settlementId', '=', 's.id')
        .on('l.itemId', '=', itemId)
        .on('l.outcome', '=', outcome),
    )
    .select(['t.transferNumber', 't.place', 's.userId', 'l.qty'])
    .where('s.id', '=', sourceId)
    .where('s.tenantId', '=', op.tenantId)
    .where('s.storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (
    row === undefined ||
    row.qty === null ||
    Number(row.qty) !== qty ||
    // The server moves what an owner decided about broken pieces; every other move is the owner's.
    (outcome !== 'damaged' && row.userId !== op.userId) ||
    placeOf(op) !== (outcome === 'damaged' ? 'rusak' : row.place)
  ) {
    throw mismatch();
  }
  return { label: row.transferNumber };
}

/**
 * What a piece of an arrival cost: the sending store's average when the part left it, as a cancel
 * brings it back at, or a Gudang's harga kirim. Read where the sender's costs are held (the server);
 * null where they are not, or while neither prices it.
 */
async function arrivalCost({
  db,
  tenantId,
  storeId,
  sourceId,
  itemId,
}: SystemCostInput): Promise<number | null> {
  const arrival = await (db as Db)
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .select(['t.id as transferId', 't.storeId as fromStoreId'])
    .where('a.id', '=', sourceId)
    .where('a.tenantId', '=', tenantId)
    .where('a.storeId', '=', storeId)
    .executeTakeFirst();
  if (arrival === undefined) return null;
  const sent = await (db as Db)
    .selectFrom('inventoryMovements')
    .select(['id', 'at'])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', arrival.fromStoreId)
    .where('kind', '=', 'sent')
    .where('useKind', '=', 'transfer')
    .where('useId', '=', arrival.transferId)
    .where('itemId', '=', itemId)
    .executeTakeFirst();
  if (sent === undefined) return null;
  const sender = await costedItems(db as never, { tenantId, storeId: arrival.fromStoreId }, [
    itemId,
  ]);
  // Titip jual sent on is still its supplier's: it arrives with no price, and nothing is owed
  // the sender for it.
  if (sender.get(itemId)?.fold.consigned.has(sent.id) === true) return null;
  const average = sender.get(itemId)?.fold.at.get(sent.id) ?? null;
  return harga(
    db as Db,
    {
      tenantId,
      storeId: arrival.fromStoreId,
      transferId: arrival.transferId,
      itemId,
      sentAt: Number(sent.at),
    },
    average,
  );
}

/**
 * Harga kirim (shipping-price.ts): the owner's price for the part on this Kiriman, else the sender's
 * average when it sent the part plus its category's markup as it stood then. Only a Gudang has either (the server
 * refuses them written elsewhere), so a shop's Kiriman come in at its average.
 */
async function harga(
  db: Db,
  line: {
    tenantId: string;
    storeId: string;
    transferId: string;
    itemId: string;
    sentAt: number;
  },
  average: number | null,
): Promise<number | null> {
  const set = await db
    .selectFrom('inventoryTransferPrices')
    .select('unitPrice')
    .where('tenantId', '=', line.tenantId)
    .where('transferId', '=', line.transferId)
    .where('itemId', '=', line.itemId)
    .executeTakeFirst();
  if (set !== undefined) return Number(set.unitPrice);
  if (average === null) return null;
  const markups = await markupsAt(db, {
    tenantId: line.tenantId,
    storeId: line.storeId,
    itemIds: [line.itemId],
    at: line.sentAt,
  });
  return shippingPrice(average, markups.get(line.itemId) ?? 0);
}

/** Arrivals of one part not voided, on the transfers `where` picks, that have no price yet. */
function unpricedArrivals(
  db: Kysely<never>,
  tenantId: string,
  itemId: string,
  where: { readonly fromStoreId: string } | { readonly transferId: string },
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  let query = (db as unknown as Db)
    .selectFrom('inventoryTransfers as t')
    .innerJoin('inventoryTransferArrivals as a', (join) =>
      join.onRef('a.transferId', '=', 't.id').onRef('a.tenantId', '=', 't.tenantId'),
    )
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'a.id')
        .onRef('m.storeId', '=', 'a.storeId')
        .onRef('m.tenantId', '=', 'a.tenantId')
        .on('m.useKind', '=', 'transfer_arrival')
        .on('m.kind', '=', 'received'),
    )
    .leftJoin('inventoryCosts as c', (join) =>
      join.onRef('c.movementId', '=', 'm.id').onRef('c.tenantId', '=', 'm.tenantId'),
    )
    .select(['m.storeId', 'm.id as movementId'])
    .where('t.tenantId', '=', tenantId)
    .where('m.itemId', '=', itemId)
    .where('a.voidedAt', 'is', null)
    .where('c.movementId', 'is', null);
  query =
    'transferId' in where
      ? query.where('t.id', '=', where.transferId)
      : query.where('t.storeId', '=', where.fromStoreId);
  return query.orderBy('m.id').execute();
}

/**
 * Arrivals of one part, on transfers sent from `storeId`, still waiting for a price: the sender had
 * no average for it when they came in, and a price it gets later prices them.
 */
export function unpricedArrivalsFrom(
  /** The judging side's projection. */
  db: Kysely<never>,
  sender: { readonly tenantId: string; readonly storeId: string; readonly itemId: string },
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  return unpricedArrivals(db, sender.tenantId, sender.itemId, { fromStoreId: sender.storeId });
}

/**
 * Kiriman and return sends of one part from `storeId` whose cost is not frozen yet: the store had no average
 * for it when they left, and a price it gets later freezes them.
 */
export function unfrozenSendsFrom(
  /** The judging side's projection. */
  db: Kysely<never>,
  sender: { readonly tenantId: string; readonly storeId: string; readonly itemId: string },
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  return (db as unknown as Db)
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select(['m.storeId', 'm.id as movementId'])
    .where('m.tenantId', '=', sender.tenantId)
    .where('m.storeId', '=', sender.storeId)
    .where('m.itemId', '=', sender.itemId)
    .where('m.kind', '=', 'sent')
    .where('m.useKind', 'in', [...FROZEN_SEND_KINDS])
    .where('c.movementId', 'is', null)
    .orderBy('m.id')
    .execute();
}

/**
 * Arrivals of one part on one Kiriman still waiting for a price: a Gudang owner's harga kirim for
 * the line (shipping-price.ts) prices them.
 */
export function unpricedArrivalsOf(
  /** The judging side's projection. */
  db: Kysely<never>,
  line: { readonly tenantId: string; readonly transferId: string; readonly itemId: string },
): Promise<{ readonly storeId: string; readonly movementId: string }[]> {
  return unpricedArrivals(db, line.tenantId, line.itemId, { transferId: line.transferId });
}

/** Parts coming in from a transfer: at the receiving store, or back at the sender. */
export const TRANSFER_STOCK_SOURCES: Readonly<
  Record<'transfer_arrival' | 'transfer_cancel' | 'transfer_settlement', StockSourceTarget>
> = {
  transfer_arrival: {
    check: (input) => arrivalLine(input),
    async systemCost(input) {
      const unitCost = await arrivalCost(input);
      return unitCost === null ? null : { unitCost, totalCost: null };
    },
    async voidedBy({ db, tenantId, storeId, sourceId }) {
      const arrival = await (db as Db)
        .selectFrom('inventoryTransferArrivals')
        .select('voidedBy')
        .where('id', '=', sourceId)
        .where('tenantId', '=', tenantId)
        .where('storeId', '=', storeId)
        .executeTakeFirst();
      return arrival?.voidedBy ?? null;
    },
    async checkVoid({ db, tenantId, sourceId }) {
      const arrival = await (db as Db)
        .selectFrom('inventoryTransferArrivals')
        .select('settlementId')
        .where('id', '=', sourceId)
        .where('tenantId', '=', tenantId)
        .executeTakeFirst();
      if (arrival !== undefined && arrival.settlementId !== null) throw damageByOwner(sourceId);
    },
  },
  transfer_cancel: { check: (input) => sentLine(input, true) },
  transfer_settlement: {
    check: (input) => settlementLine(input, input.bySystem === true ? 'damaged' : 'back'),
  },
};

/** Parts leaving a store's stock: sent on a transfer, or settled as arrived after being taken back. */
export const STOCK_SINKS: Readonly<
  Record<StockSinkKind, { check(input: LineCheck): Promise<{ readonly label: string }> }>
> = {
  transfer: { check: (input) => sentLine(input, false) },
  transfer_settlement: { check: (input) => settlementLine(input, 'arrived') },
};
