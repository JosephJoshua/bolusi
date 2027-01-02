// Every rupiah of stock, followed from place to place: the one record Laba rugi's stock lines and
// Neraca's stock, Kiriman and returns are both read from. An entry moves an amount out of one
// account into another, so nothing can leave a shelf without landing somewhere: what a store owns
// moves by exactly what its profit does. The entries are worked out from the stock movements and the
// average cost fold (cost.ts) each time they are asked for, never stored, so a price
// filled in late or a movement that synced late lands on its own day.
//
// Pieces on a Kiriman or a supplier return keep what they left at until they are accounted for
// (`sliceOf`, so the slices add up to it). Whatever they then come back or arrive at that differs
// from it is a difference the store's profit counts, on the day it came.
import type { ProfitLine } from '../money/profit.js';
import { SHOP_WORK_USE_KIND, type StockSourceKind } from './constants.js';
import { byTime, shareOf, type CostFold, type CostMovement } from './cost.js';

/**
 * Where a rupiah of stock can be. The store's own: on its `shelf` (usable or Rusak), in `transit`
 * to another store, out on `returns` to a supplier. Outside it: `suppliers`, `between` stores, the
 * `opening` stock, and `unpriced`, what waits for a price. The rest are Laba rugi's lines.
 */
export type StockAccount =
  'shelf' | 'transit' | 'returns' | 'suppliers' | 'between' | 'opening' | 'unpriced' | StockLine;

const STOCK_LINES = [
  'parts',
  'supplies',
  'goods',
  'stock',
  'shipped',
] as const satisfies readonly ProfitLine[];
export type StockLine = (typeof STOCK_LINES)[number];

/** Whether the account is one of Laba rugi's lines that stock moves. */
export function isStockLine(account: string): account is StockLine {
  return (STOCK_LINES as readonly string[]).includes(account);
}

export type StockEntryKind =
  | 'used'
  | 'sold'
  | 'counted'
  | 'repriced'
  | 'received'
  | 'sent'
  | 'lost'
  | 'found'
  | 'credit'
  | 'unbilled'
  | 'shipped';

export interface StockEntry {
  /** The movement's, settlement's or arrival's id. */
  readonly id: string;
  readonly kind: StockEntryKind;
  readonly storeId: string;
  /** Null for a supplier's credit, which covers a whole return. */
  readonly itemId: string | null;
  readonly at: number;
  readonly from: StockAccount;
  readonly to: StockAccount;
  /** Rupiah, above zero: what moved. */
  readonly amount: number;
}

/** Pieces whose cost is not known yet, so the line they belong to is not complete. */
export interface UnpricedPieces {
  readonly storeId: string;
  readonly itemId: string;
  readonly at: number;
  readonly pieces: number;
}

/** One part's movements in one store, with their fold. */
export interface JournalItem {
  readonly storeId: string;
  readonly itemId: string;
  readonly rows: readonly CostMovement[];
  readonly fold: CostFold;
}

/** One thing that accounted for pieces of a Kiriman or a return, or (below zero) opened them again. */
export type LotEvent = {
  readonly id: string;
  readonly at: number;
  readonly pieces: number;
} & (
  | {
      /**
       * Off or onto the store's own shelf again, by the movement filed under `source`; `undone`
       * (pieces below zero) takes back the one that put them there.
       */
      readonly kind: 'shelf';
      readonly undone?: boolean;
      readonly source: { readonly kind: StockSourceKind; readonly id: string };
    }
  | {
      /** Counted in at another store, or that arrival voided (pieces below zero). */
      readonly kind: 'arrival';
      readonly movementId: string;
      /** What the receiving store pays for them in all, or null while no price is known. */
      readonly price: number | null;
      /** Both stores read as one business: what one asks the other earns nothing. */
      readonly inside: boolean;
      readonly voided: boolean;
    }
  | { readonly kind: 'lost' | 'found' | 'credit' | 'unbilled' }
);

/** One part sent out on one Kiriman or supplier return, and what became of its pieces. */
export interface Lot {
  readonly account: 'transit' | 'returns';
  readonly storeId: string;
  readonly itemId: string;
  /** The movements that took the pieces off the shelf. */
  readonly sent: readonly string[];
  readonly events: readonly LotEvent[];
}

/** A supplier's credit for the pieces the `credit` events of its id name. */
export interface StockCredit {
  readonly id: string;
  readonly at: number;
  readonly storeId: string;
  readonly amount: number;
}

export interface StockJournal {
  readonly entries: readonly StockEntry[];
  readonly unpriced: readonly UnpricedPieces[];
}

/** The account on the other side of the shelf, for a movement that is not a sale, use or count. */
function otherSide(movement: CostMovement): StockAccount {
  switch (movement.useKind) {
    case 'transfer':
    case 'transfer_cancel':
    case 'transfer_settlement':
      return 'transit';
    case 'transfer_arrival':
      return 'between';
    case 'supplier_return':
    case 'return_refused':
    case 'return_cancelled':
    case 'return_replacement':
      return 'returns';
    default:
      return 'suppliers';
  }
}

/** Works out the stock entries of these parts, Kiriman, returns and credits. */
export function stockJournal(input: {
  readonly items: readonly JournalItem[];
  readonly lots: readonly Lot[];
  readonly credits: readonly StockCredit[];
}): StockJournal {
  const entries: StockEntry[] = [];
  const unpriced: UnpricedPieces[] = [];
  /** What each send, receipt and reversal put on its shelf (below zero: took off), by movement. */
  const onShelf = new Map<string, { readonly pieces: number; readonly amount: number | null }>();
  /** The same by the record it was filed under and the part. */
  const bySource = new Map<string, number>();
  const sourceKey = (way: 'in' | 'out', kind: string, id: string, itemId: string) =>
    `${way}:${kind}:${id}:${itemId}`;
  /**
   * Titip jual pieces sent on, and what a piece pays its supplier: still theirs, so no store pays
   * another for them, and one lost on the way is owed them.
   */
  const consigned = new Map<string, number>();

  /** Moves `amount` from one account to another; below zero it goes the other way. */
  const post = (
    about: Pick<StockEntry, 'id' | 'kind' | 'storeId' | 'itemId' | 'at'>,
    from: StockAccount,
    to: StockAccount,
    amount: number,
  ) => {
    if (amount > 0) entries.push({ ...about, from, to, amount });
    else if (amount < 0) entries.push({ ...about, from: to, to: from, amount: -amount });
  };

  for (const { storeId, itemId, rows, fold } of input.items) {
    let worth = 0;
    rows.forEach((movement, index) => {
      const { id, at } = movement;
      const entry = { id, storeId, itemId, at };
      const now = fold.worth.get(id) ?? worth;
      const added = now - worth;
      worth = now;
      const repriced = fold.repriced.get(id) ?? 0;
      const moved = fold.moved.get(id) ?? null;
      post({ ...entry, kind: 'repriced' }, 'stock', 'shelf', repriced);
      const rest = added - repriced;
      switch (movement.kind) {
        case 'taken':
        case 'put_back':
        case 'sold': {
          const line =
            movement.kind === 'sold'
              ? 'goods'
              : movement.useKind === SHOP_WORK_USE_KIND
                ? 'supplies'
                : 'parts';
          const kind = movement.kind === 'sold' ? 'sold' : 'used';
          if (moved === null) {
            const waiting = Math.abs(movement.qty) - (fold.pricedLater.get(id) ?? 0);
            if (waiting > 0) unpriced.push({ storeId, itemId, at, pieces: waiting });
            return;
          }
          post({ ...entry, kind }, 'shelf', line, -rest);
          // Titip jual pieces cost their payout, owed to their supplier.
          post({ ...entry, kind }, 'suppliers', line, rest - moved);
          return;
        }
        case 'counted': {
          const change = fold.counts.get(id) ?? movement.qty;
          // The first record of a part is where its stock starts, and a count that finds what the
          // book held only prices it (Modal awal): neither is a gain.
          if (index === 0 || change === 0) {
            post({ ...entry, kind: 'counted' }, 'opening', 'shelf', rest);
            return;
          }
          if (moved === null) {
            unpriced.push({ storeId, itemId, at, pieces: Math.abs(change) });
            return;
          }
          post({ ...entry, kind: 'counted' }, 'stock', 'shelf', rest);
          post({ ...entry, kind: 'counted' }, 'suppliers', 'stock', rest - moved);
          return;
        }
        case 'moved':
          return;
        case 'received':
        case 'sent':
        case 'reversed': {
          const other = otherSide(movement);
          const kind = movement.kind === 'sent' ? 'sent' : 'received';
          onShelf.set(id, { pieces: movement.qty, amount: moved === null ? null : rest });
          if (fold.consigned.has(id)) consigned.set(id, fold.at.get(id) ?? 0);
          const source = sourceKey(
            movement.kind === 'sent' ? 'out' : 'in',
            movement.useKind ?? '',
            movement.useId ?? id,
            itemId,
          );
          const before = bySource.get(source) ?? 0;
          if (movement.kind === 'reversed') {
            // A voided receipt gives back what it brought; what the shelf lost past that counts.
            post({ ...entry, kind }, 'shelf', other, before);
            post({ ...entry, kind: 'repriced' }, 'stock', 'shelf', before + rest);
          } else {
            bySource.set(source, before + rest);
            post({ ...entry, kind }, other, 'shelf', rest);
          }
          return;
        }
        default: {
          const unhandled: never = movement.kind;
          throw new Error(`no stock entry for movement kind ${String(unhandled)}`);
        }
      }
    });
  }

  /** What each credit's pieces had left at, or null while one of them left with no cost. */
  const creditCost = new Map<string, number | null>();
  for (const { account, storeId, itemId, sent, events } of input.lots) {
    let pieces = 0;
    let worth: number | null = 0;
    for (const id of sent) {
      const left = onShelf.get(id);
      pieces -= left?.pieces ?? 0;
      worth =
        worth === null || left === undefined || left.amount === null ? null : worth - left.amount;
    }
    const payout = sent.map((id) => consigned.get(id)).find((one) => one !== undefined);
    let open = pieces;
    for (const event of [...events].sort(byTime)) {
      const entry = { id: event.id, storeId, itemId, at: event.at };
      const after = open - event.pieces;
      // Slices of what the pieces left at: whatever the order, they add up to it to the rupiah.
      const slice =
        worth === null || pieces === 0
          ? null
          : shareOf(worth, open, pieces) - shareOf(worth, after, pieces);
      open = after;
      const uncosted = () =>
        unpriced.push({ storeId, itemId, at: event.at, pieces: Math.abs(event.pieces) });
      switch (event.kind) {
        case 'shelf': {
          // The movement has put them on the shelf; what they come back at past what they left at.
          const { kind, id } = event.source;
          const way = event.pieces < 0 && event.undone !== true ? 'out' : 'in';
          const brought = bySource.get(sourceKey(way, kind, id, itemId)) ?? 0;
          const back = event.undone === true ? -brought : brought;
          post(
            { ...entry, kind: 'repriced' },
            account,
            slice === null ? 'unpriced' : 'stock',
            (slice ?? 0) - back,
          );
          break;
        }
        case 'arrival': {
          const known = event.inside
            ? (onShelf.get(event.movementId)?.amount ?? null)
            : event.price;
          const price = payout === undefined ? known : 0;
          const whole = slice !== null && price !== null;
          if (!whole && !event.voided) uncosted();
          const paid = event.pieces < 0 ? -(price ?? 0) : (price ?? 0);
          post({ ...entry, kind: 'sent' }, account, 'between', paid);
          const line = event.inside ? 'stock' : 'shipped';
          post(
            { ...entry, kind: event.inside ? 'repriced' : 'shipped' },
            account,
            whole ? line : 'unpriced',
            (slice ?? 0) - paid,
          );
          break;
        }
        case 'lost':
        case 'found':
          if (payout !== undefined) {
            post({ ...entry, kind: event.kind }, 'suppliers', 'stock', event.pieces * payout);
          } else if (slice === null) uncosted();
          else post({ ...entry, kind: event.kind }, account, 'stock', slice);
          break;
        case 'credit': {
          const cost = creditCost.get(event.id);
          creditCost.set(event.id, cost === null || slice === null ? null : (cost ?? 0) + slice);
          if (slice === null) uncosted();
          else post({ ...entry, kind: 'credit' }, account, 'suppliers', slice);
          break;
        }
        // Gone back, and never billed: what the store owed for them on their delivery goes too.
        case 'unbilled':
          if (slice === null) uncosted();
          else post({ ...entry, kind: 'unbilled' }, account, 'suppliers', slice);
          break;
      }
    }
  }

  for (const { id, at, storeId, amount } of input.credits) {
    const cost = creditCost.get(id) ?? 0;
    const unknown = creditCost.get(id) === null;
    post(
      { id, at, storeId, itemId: null, kind: 'credit' },
      unknown ? 'unpriced' : 'stock',
      'suppliers',
      amount - cost,
    );
  }
  return { entries, unpriced };
}

/** What each account held just before `beforeMs`; a line of Laba rugi reads what it cost so far. */
export function heldIn(
  entries: readonly StockEntry[],
  account: StockAccount,
  beforeMs: number,
): number {
  let sum = 0;
  for (const entry of entries) {
    if (entry.at >= beforeMs) continue;
    if (entry.to === account) sum += entry.amount;
    if (entry.from === account) sum -= entry.amount;
  }
  return sum;
}
