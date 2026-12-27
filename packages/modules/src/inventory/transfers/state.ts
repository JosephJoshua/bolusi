// Where a transfer's parts are, read from its lines, arrivals and settlements. Nothing here is
// stored: the rules, the queries and the screens all read it through this one fold, so a screen never
// offers what the rules refuse.
//
// Per part: what was sent (what left the sender's stock, not merely what was listed), less what arrived, less what the sender took back (a cancel, or an owner
// settling it as back on the shelf), less what was written off, plus what an owner settled as having
// arrived after all (a write-off undone, or a take-back undone). What is left is "Belum sampai". It goes below zero only when an arrival recorded
// offline crossed a cancel or a settlement: more is then accounted for than was sent, and the sending
// owner settles the difference as arrived.
//
// Pieces the receiver reported broken stay among the missing until the sending owner decides who
// pays (damage.ts): `damaged` ones came back into the sender's Rusak, `charged` ones arrived.
import type { Kysely } from 'kysely';

import type { SettlementOutcome, StockPlace, TransferStage } from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';

export interface TransferLineState {
  readonly itemId: string;
  readonly name: string;
  /** What the sender listed. */
  readonly listed: number;
  /**
   * What actually left the sender's stock for it (its `inventory.stock_sent`): the listed qty, or 0
   * when the movement never came. Only what was sent can arrive or come back.
   */
  readonly sent: number;
  readonly arrived: number;
  /** Back on the sender's shelf: cancelled, or settled as back. */
  readonly back: number;
  readonly lost: number;
  /** Written off, then counted in by the receiver after all. */
  readonly found: number;
  /** Taken back by the sender, then counted in by the receiver after all. */
  readonly arrivedLate: number;
  /** "Belum sampai": below zero when more is accounted for than was sent. */
  readonly missing: number;
  /** Of the missing: reported broken by the receiver, waiting for the sending owner's decision. */
  readonly broken: number;
  /** Came in broken and borne by the sender: in its Rusak. */
  readonly damaged: number;
  /** Came in broken and paid for by the receiver: in its Rusak, among the arrived. */
  readonly charged: number;
}

export interface TransferState {
  readonly id: string;
  readonly fromStoreId: string;
  readonly toStoreId: string;
  readonly transferNumber: string;
  /** Where the parts left the sender from, and come in at the receiver: its stock, or Rusak. */
  readonly place: StockPlace;
  readonly cancelled: boolean;
  readonly cancelledAt: number | null;
  readonly sentAt: number;
  readonly sentBy: string;
  readonly lines: readonly TransferLineState[];
  readonly stage: TransferStage;
}

/** Who pays for broken pieces is the sending owner's word: the arrival it wrote is never voided. */
export function damageByOwner(arrivalId: string): Error {
  return INVENTORY_REFUSALS.refuse('damageByOwner', {
    code: 'VALIDATION_FAILED',
    details: { field: 'arrivalId', issue: `${arrivalId} was decided by the sending owner` },
  });
}

/** How a transfer reads, from its lines. */
export function transferStage(
  cancelled: boolean,
  lines: readonly Pick<TransferLineState, 'arrived' | 'missing' | 'broken' | 'damaged'>[],
): TransferStage {
  if (lines.some((line) => line.missing < 0)) return 'over';
  // Broken pieces wait for the sending owner, also on a part written off in full meanwhile.
  if (lines.some((line) => line.broken > 0)) return 'partial';
  // An arrival settled on a cancelled transfer and then voided leaves its parts to place again.
  if (lines.every((line) => line.missing === 0)) {
    // A cancel that crossed an arrival, settled as arrived: the goods are at the other store.
    return cancelled && lines.every((line) => line.arrived === 0) ? 'cancelled' : 'done';
  }
  return lines.some((line) => line.arrived > 0 || line.damaged > 0) ? 'partial' : 'sent';
}

/** What may still be done: the sender cancels or settles, the receiving store records an arrival. */
export function transferActions(state: Pick<TransferState, 'stage' | 'lines' | 'cancelled'>): {
  readonly cancel: boolean;
  readonly settleMissing: boolean;
  readonly settleOver: boolean;
  readonly receive: boolean;
  /** The sending owner says who pays for pieces reported broken. */
  readonly decideBroken: boolean;
} {
  const untouched = state.lines.every(
    (line) =>
      line.arrived === 0 &&
      line.back === 0 &&
      line.lost === 0 &&
      line.broken === 0 &&
      line.damaged === 0,
  );
  const open = state.stage === 'sent' || state.stage === 'partial';
  return {
    cancel: state.stage === 'sent' && untouched,
    settleMissing: open && state.lines.some((line) => unanswered(line) > 0),
    settleOver: state.stage === 'over',
    // Parts written off or taken back can still turn up: the receiver records them, and the
    // transfer then reads as over for the sender to settle as arrived.
    receive: state.lines.some(
      (line) => stillToCome(line) > 0 && (!state.cancelled || unanswered(line) > 0),
    ),
    decideBroken: state.lines.some((line) => line.broken > 0),
  };
}

/** Of a part, how many are at the other store, whole or broken. */
export const cameIn = (line: Pick<TransferLineState, 'arrived' | 'broken' | 'damaged'>): number =>
  line.arrived + Math.max(0, line.broken) + line.damaged;

/** Of a part, how many are missing with nothing said about them: not those reported broken. */
export const unanswered = (line: Pick<TransferLineState, 'missing' | 'broken'>): number =>
  Math.max(0, line.missing - line.broken);

/** A report of broken pieces that was not taken back. */
export interface StandingReport {
  readonly id: string;
  readonly at: number;
  readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
}

/**
 * How far the sending owner's decisions got through the reports of broken pieces. A decision covers
 * so many pieces of a part, not one report, so the oldest report is answered first. `open`: none of
 * its pieces are decided, so it can be taken back; `waits`: some still wait for the owner.
 */
export function reportProgress(
  reports: readonly StandingReport[],
  lines: readonly Pick<TransferLineState, 'itemId' | 'damaged' | 'charged'>[],
): ReadonlyMap<string, { readonly open: boolean; readonly waits: boolean }> {
  const decided = new Map(lines.map((line) => [line.itemId, line.damaged + line.charged]));
  const oldestFirst = [...reports].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return new Map(
    oldestFirst.map((report) => {
      let open = true;
      let waits = false;
      for (const { itemId, qty } of report.lines) {
        const answered = Math.min(qty, decided.get(itemId) ?? 0);
        decided.set(itemId, (decided.get(itemId) ?? 0) - answered);
        if (answered > 0) open = false;
        if (answered < qty) waits = true;
      }
      return [report.id, { open, waits }] as const;
    }),
  );
}

/** What can still be counted in of a part: sent, less what arrived whole or broken. */
export const stillToCome = (
  line: Pick<TransferLineState, 'sent' | 'arrived' | 'broken' | 'damaged'>,
): number => Math.max(0, line.sent - line.arrived - line.broken - line.damaged);

/** Of a part, how many stay written off: less those the receiver counted in after all. */
export const stillLost = (line: Pick<TransferLineState, 'lost' | 'found'>): number =>
  line.lost - line.found;

/** Of a part, how many stay back on the sender's shelf: less those that had arrived after all. */
export const stillBack = (line: Pick<TransferLineState, 'back' | 'arrivedLate'>): number =>
  line.back - line.arrivedLate;

/**
 * Whether nothing of it is at the other store or still awaited there: all of it came back or was
 * written off.
 */
export const transferUndone = (lines: readonly TransferLineState[]): boolean =>
  lines.every(
    (line) => line.arrived === 0 && stillBack(line) + stillLost(line) + line.damaged >= line.sent,
  );

/** One part's state from what was sent and what its arrivals and settlements add up to. */
export function lineState(
  line: Pick<TransferLineState, 'itemId' | 'name' | 'listed' | 'sent'>,
  totals: Pick<
    TransferLineState,
    'arrived' | 'back' | 'lost' | 'found' | 'arrivedLate' | 'broken' | 'damaged' | 'charged'
  >,
  cancelled: boolean,
): TransferLineState {
  // A cancel takes back everything sent: it is only allowed before anything moved.
  const back = (cancelled ? line.sent : 0) + totals.back;
  return {
    ...line,
    ...totals,
    back,
    missing:
      line.sent -
      totals.arrived -
      back -
      totals.lost -
      totals.damaged +
      totals.found +
      totals.arrivedLate,
  };
}

type Db = Pick<Kysely<InventoryDatabase>, 'selectFrom'>;

function key(transferId: string, itemId: string): string {
  return `${transferId}:${itemId}`;
}

function sums(rows: readonly { transferId: string; itemId: string; qty: number | string }[]) {
  const map = new Map<string, number>();
  for (const row of rows) {
    const k = key(row.transferId, row.itemId);
    map.set(k, (map.get(k) ?? 0) + Number(row.qty));
  }
  return map;
}

/** Transfers of this business and where their parts are, by id; unknown ids are left out. */
export async function loadTransferStates(
  db: Db,
  tenantId: string,
  transferIds: readonly string[],
): Promise<Map<string, TransferState>> {
  const out = new Map<string, TransferState>();
  if (transferIds.length === 0) return out;
  const transfers = await db
    .selectFrom('inventoryTransfers')
    .select([
      'id',
      'storeId',
      'toStoreId',
      'transferNumber',
      'place',
      'cancelledAt',
      'sentAt',
      'sentBy',
    ])
    .where('tenantId', '=', tenantId)
    .where('id', 'in', transferIds)
    .execute();
  if (transfers.length === 0) return out;
  const ids = transfers.map((row) => row.id);
  const lines = await db
    .selectFrom('inventoryTransferLines')
    .select(['transferId', 'itemId', 'itemName', 'qty'])
    .where('tenantId', '=', tenantId)
    .where('transferId', 'in', ids)
    .orderBy('transferId')
    .orderBy('position')
    .execute();
  // The sender's movements reach the receiving store with the transfer (`otherStore`).
  const moved = await db
    .selectFrom('inventoryMovements')
    .select(['useId', 'storeId', 'itemId', 'qty'])
    .where('tenantId', '=', tenantId)
    .where('kind', '=', 'sent')
    .where('useKind', '=', 'transfer')
    .where('useId', 'in', ids)
    .execute();
  const left = new Map<string, number>();
  const fromOf = new Map(transfers.map((row) => [row.id, row.storeId]));
  for (const row of moved) {
    if (row.useId === null || fromOf.get(row.useId) !== row.storeId) continue;
    const k = key(row.useId, row.itemId);
    left.set(k, (left.get(k) ?? 0) - Number(row.qty));
  }
  const arrived = sums(
    await db
      .selectFrom('inventoryTransferArrivalLines as l')
      .innerJoin('inventoryTransferArrivals as a', 'a.id', 'l.arrivalId')
      .select(['l.transferId', 'l.itemId', 'l.qty'])
      .where('l.tenantId', '=', tenantId)
      .where('l.transferId', 'in', ids)
      // An arrival an owner voided no longer counts: the transfer waits for its parts again.
      .where('a.voidedAt', 'is', null)
      // Broken pieces charged to the receiver count from the decision itself (`charged` below): the
      // server writes their arrival, which a sender still offline has not heard of.
      .where('a.settlementId', 'is', null)
      .execute(),
  );
  const reported = sums(
    await db
      .selectFrom('inventoryTransferDamageLines as l')
      .innerJoin('inventoryTransferDamages as d', 'd.id', 'l.damageId')
      .select(['l.transferId', 'l.itemId', 'l.qty'])
      .where('l.tenantId', '=', tenantId)
      .where('l.transferId', 'in', ids)
      .where('d.withdrawnAt', 'is', null)
      .execute(),
  );
  const settled = await db
    .selectFrom('inventoryTransferSettlementLines')
    .select(['transferId', 'itemId', 'qty', 'outcome'])
    .where('tenantId', '=', tenantId)
    .where('transferId', 'in', ids)
    .execute();
  const by = (outcome: SettlementOutcome) => sums(settled.filter((row) => row.outcome === outcome));
  const back = by('back');
  const lost = by('lost');
  const late = by('arrived');
  const found = by('found');
  const damaged = by('damaged');
  const charged = by('charged');
  const linesOf = new Map<string, (typeof lines)[number][]>();
  for (const line of lines) {
    const own = linesOf.get(line.transferId);
    if (own === undefined) linesOf.set(line.transferId, [line]);
    else own.push(line);
  }
  for (const transfer of transfers) {
    const cancelled = transfer.cancelledAt !== null;
    const states = (linesOf.get(transfer.id) ?? []).map((line) => {
      const k = key(transfer.id, line.itemId);
      return lineState(
        {
          itemId: line.itemId,
          name: line.itemName,
          listed: Number(line.qty),
          sent: left.get(k) ?? 0,
        },
        {
          arrived: (arrived.get(k) ?? 0) + (charged.get(k) ?? 0),
          back: back.get(k) ?? 0,
          lost: lost.get(k) ?? 0,
          found: found.get(k) ?? 0,
          arrivedLate: late.get(k) ?? 0,
          damaged: damaged.get(k) ?? 0,
          charged: charged.get(k) ?? 0,
          broken: (reported.get(k) ?? 0) - (damaged.get(k) ?? 0) - (charged.get(k) ?? 0),
        },
        cancelled,
      );
    });
    out.set(transfer.id, {
      id: transfer.id,
      fromStoreId: transfer.storeId,
      sentAt: Number(transfer.sentAt),
      toStoreId: transfer.toStoreId,
      transferNumber: transfer.transferNumber,
      place: transfer.place as StockPlace,
      cancelled,
      cancelledAt: transfer.cancelledAt === null ? null : Number(transfer.cancelledAt),
      sentBy: transfer.sentBy,
      lines: states,
      stage: transferStage(cancelled, states),
    });
  }
  return out;
}

/** The transfer and where its parts are, or undefined when this business has no such transfer. */
export async function loadTransferState(
  db: Db,
  tenantId: string,
  transferId: string,
): Promise<TransferState | undefined> {
  return (await loadTransferStates(db, tenantId, [transferId])).get(transferId);
}

/**
 * Whether one part's settlement lines fit what is open on it: missing parts close down to zero
 * (back or written off), an excess up to zero (a write-off or a take-back undone, each only as far
 * as one was recorded), never both at once. Pieces reported broken close only by the decision on who
 * pays for them, and that decision only covers those.
 */
export function settlementFits(
  current: TransferLineState,
  lines: readonly { readonly outcome: SettlementOutcome; readonly qty: number }[],
): boolean {
  const qty = (outcome: SettlementOutcome) =>
    lines.filter((line) => line.outcome === outcome).reduce((sum, line) => sum + line.qty, 0);
  const decided = qty('damaged') + qty('charged');
  if (decided > Math.max(0, current.broken)) return false;
  // Both would bring this part onto the sender's books under one record.
  if (qty('damaged') > 0 && qty('back') > 0) return false;
  const closing = qty('back') + qty('lost');
  const found = qty('found');
  const arrived = qty('arrived');
  const opening = found + arrived;
  if (closing > 0 && opening > 0) return false;
  if (closing > 0) return closing <= unanswered(current);
  return (
    opening <= Math.max(0, -current.missing) &&
    found <= stillLost(current) &&
    arrived <= stillBack(current)
  );
}

/**
 * An excess of `qty` on one part as the lines that settle it: write-offs undone first (no stock
 * moves, the parts never came back), then take-backs (they leave the sender's stock again).
 */
export function excessLines(
  current: TransferLineState,
  qty: number,
): { readonly outcome: 'found' | 'arrived'; readonly qty: number }[] {
  const found = Math.min(qty, Math.max(0, stillLost(current)));
  const lines: { outcome: 'found' | 'arrived'; qty: number }[] = [];
  if (found > 0) lines.push({ outcome: 'found', qty: found });
  if (qty - found > 0) lines.push({ outcome: 'arrived', qty: qty - found });
  return lines;
}
