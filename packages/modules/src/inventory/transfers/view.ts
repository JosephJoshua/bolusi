// How one transfer reads on the phone and the PC alike: the line beside each part, the sender line,
// the hint under the summary, what happened since, and which step leads. Each screen only draws it.
import { formatDayTime } from '@bolusi/i18n';

import type { RecordEvent } from '../../screen-kit/record-page.js';
import { INVENTORY_PERMISSION, type StockPlace } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import {
  placeWord,
  storeName,
  transferSteps,
  type StoreChoice,
  type TransferStep,
} from './form.js';
import type { TransferArrivalRow, TransferDamageRow, TransferDetailRow } from './queries.js';
import {
  cameIn,
  excessLines,
  stillBack,
  stillLost,
  unanswered,
  type TransferLineState,
} from './state.js';
import type { TransferMove } from './transfer-page.js';

/**
 * What needs a look on a part: "1 belum sampai", "Lebih 1", "1 hilang" or "Tidak terkirim". Null when
 * it all came or came back, or is simply still on its way (nothing has arrived, so nothing is short).
 */
export function lineStatus(
  line: TransferLineState,
  stage: TransferDetailRow['stage'],
): string | null {
  if (line.sent === 0) return ti('inventory.transfer.detail.notSent');
  const parts = [
    ...(line.broken > 0
      ? [ti('inventory.transfer.detail.brokenCount', { count: line.broken })]
      : []),
    ...(unanswered(line) > 0 && stage !== 'sent'
      ? [ti('inventory.transfer.detail.missing', { count: unanswered(line) })]
      : []),
    ...(line.missing < 0 ? [ti('inventory.transfer.detail.extra', { count: -line.missing })] : []),
    ...(stillLost(line) > 0
      ? [ti('inventory.transfer.detail.lostCount', { count: stillLost(line) })]
      : []),
  ];
  return parts.length === 0 ? null : parts.join(' · ');
}

/** "4 dari 4 sampai · 1 rusak, ditanggung Toko Manokwari": where a part's pieces are, on one line. */
export function lineProgress(
  line: TransferLineState,
  row: Pick<TransferDetailRow, 'place' | 'direction' | 'fromStoreId' | 'toStoreId'>,
  stores: readonly StoreChoice[],
): string {
  const { place } = row;
  const paid = (payer: 'from' | 'to', count: number): string[] => {
    if (count === 0) return [];
    if ((payer === 'from') === (row.direction === 'out')) {
      return [ti('inventory.transfer.detail.paidHere', { count })];
    }
    const store = storeName(stores, payer === 'from' ? row.fromStoreId : row.toStoreId);
    return [ti('inventory.transfer.detail.paidBy', { count, store })];
  };
  return [
    ti('inventory.transfer.detail.arrivedOf', { arrived: cameIn(line), sent: line.sent }),
    ...paid('from', line.damaged),
    ...paid('to', line.charged),
    ...(stillBack(line) > 0
      ? [
          ti('inventory.transfer.detail.backCount', {
            count: stillBack(line),
            place: placeWord(place),
          }),
        ]
      : []),
  ].join(' · ');
}

/**
 * Under a part being received: what was sent (or what is still awaited after an earlier arrival),
 * so the person counts against it, what the count leaves short, and what the sender already wrote
 * off or took back, which can still be counted in when it turns up.
 */
export function receiveCaption(line: TransferLineState, count: number): string {
  const awaited = unanswered(line);
  return [
    ...(line.arrived === 0
      ? [ti('inventory.transfer.receive.sent', { count: line.sent })]
      : awaited > 0
        ? [ti('inventory.transfer.receive.waiting', { count: awaited })]
        : []),
    ...(count < awaited
      ? [ti('inventory.transfer.detail.missing', { count: awaited - count })]
      : []),
    ...(stillLost(line) > 0
      ? [ti('inventory.transfer.receive.lost', { count: stillLost(line) })]
      : []),
    ...(stillBack(line) > 0
      ? [ti('inventory.transfer.receive.back', { count: stillBack(line) })]
      : []),
  ].join(' · ');
}

/** Under how many of what came is broken: what still goes into stock. */
export const brokenCaption = (came: number, broken: number): string | undefined =>
  broken === 0
    ? undefined
    : broken >= came
      ? ti('inventory.transfer.broken.all')
      : ti('inventory.transfer.broken.rest', { count: came - broken });

/**
 * Under an excess being settled as arrived: what it does to this store's stock. Parts that were
 * written off never came back into it, so only the rest leave it.
 */
export function overSettleCaption(line: TransferLineState, qty: number, place: StockPlace): string {
  const of = { place: placeWord(place) };
  const count = (outcome: 'found' | 'arrived') =>
    excessLines(line, qty).find((one) => one.outcome === outcome)?.qty ?? 0;
  const leaves = count('arrived');
  if (leaves === 0 && stillLost(line) > 0) return ti('inventory.transfer.settle.overLost', of);
  return count('found') === 0
    ? ti('inventory.transfer.settle.overCaption', of)
    : ti('inventory.transfer.settle.overPart', { ...of, count: leaves });
}

/** A name that never breaks between its words, so "Andi Pratama" never splits over two lines. */
const unbroken = (name: string): string => name.replace(/ /g, '\u00a0');

/** "Catatan: titipan untuk servisan Pak Daniel"; null with none. */
export function noteLine(note: string | null): string | null {
  return note === null ? null : ti('inventory.transfer.detail.note', { note });
}

/**
 * Pieces that came in broken, waiting for the sending owner: what the person looking is told of it,
 * or null when there are none.
 */
export function brokenWarning(
  row: TransferDetailRow,
  stores: readonly StoreChoice[],
  decides: boolean,
): string | null {
  if (row.brokenQty === 0) return null;
  if (row.direction === 'in') {
    return ti('inventory.transfer.broken.waitsOn', {
      count: row.brokenQty,
      store: storeName(stores, row.fromStoreId),
    });
  }
  return ti(
    decides ? 'inventory.transfer.broken.toDecide' : 'inventory.transfer.broken.ownerDecides',
    {
      count: row.brokenQty,
    },
  );
}

/** The lasting warning on a transfer with more accounted for than was sent, and how that came. */
export function overWarning(row: TransferDetailRow): InventoryKey | null {
  if (row.stage !== 'over') return null;
  if (row.lines.some((line) => line.arrived > line.sent)) {
    return 'inventory.transfer.detail.overHint';
  }
  return row.cancelledAt !== null
    ? 'inventory.transfer.detail.overCancelled'
    : 'inventory.transfer.detail.overClosed';
}

export interface TransferLead {
  readonly steps: readonly TransferStep[];
  /** The step the screen offers first, or none. */
  readonly primary: 'receive' | 'decide' | 'settle' | null;
  /**
   * Nothing is awaited any more, but parts written off or taken back can still turn up: receiving
   * them waits in the menu.
   */
  readonly receiveQuietly: boolean;
  /** Settling while something else leads, or the parts are still on their way: beside the parts. */
  readonly settleQuietly: boolean;
  /** What settling is called here: recording what never came, or closing one that came over. */
  readonly settleLabel: InventoryKey;
}

/**
 * What the person may do, and what leads: receiving, saying who pays for broken pieces, or settling
 * once something is known to be short or over. While the parts are still on their way settling
 * waits quietly beside them.
 */
export function transferLead(
  transfer: TransferDetailRow,
  reader: { hasPermission(permissionId: string): boolean },
): TransferLead {
  const steps = transferSteps(transfer, {
    receive: reader.hasPermission(INVENTORY_PERMISSION.receive),
    transfer: reader.hasPermission(INVENTORY_PERMISSION.transfer),
    settle: reader.hasPermission(INVENTORY_PERMISSION.settleTransfer),
  });
  const receives = steps.includes('receive');
  const receiveLeads = receives && transfer.lines.some((line) => unanswered(line) > 0);
  const decides = steps.includes('decide');
  const settleLeads = steps.includes('settle') && !decides && transfer.stage !== 'sent';
  return {
    steps,
    primary: receiveLeads ? 'receive' : decides ? 'decide' : settleLeads ? 'settle' : null,
    receiveQuietly: receives && !receiveLeads,
    settleQuietly: steps.includes('settle') && !settleLeads,
    settleLabel:
      transfer.stage === 'over'
        ? 'inventory.transfer.action.settleOver'
        : 'inventory.transfer.action.settle',
  };
}

/**
 * The arrival "Batalkan penerimaan terakhir" voids: the newest that still stands at this store, for
 * whoever may void one (owners). Older ones are voided in turn; what the sending owner decided this
 * store pays for is not voided here. Null when there is none.
 */
export function voidableArrival(
  transfer: TransferDetailRow,
  reader: { hasPermission(permissionId: string): boolean },
): TransferArrivalRow | null {
  if (transfer.direction !== 'in' || !reader.hasPermission(INVENTORY_PERMISSION.voidReceipt)) {
    return null;
  }
  return (
    transfer.arrivals.find(
      (arrival) => arrival.voidedAt === null && arrival.settlementId === null,
    ) ?? null
  );
}

/** The newest report of broken pieces this store may still take back, or null. */
export function openDamage(
  transfer: TransferDetailRow,
  reader: { hasPermission(permissionId: string): boolean },
): TransferDamageRow | null {
  if (transfer.direction !== 'in' || !reader.hasPermission(INVENTORY_PERMISSION.receive)) {
    return null;
  }
  return transfer.damages.find((damage) => damage.open) ?? null;
}

/** What became of settled parts; for broken ones, the store that pays. */
function outcomeLabel(
  row: TransferDetailRow,
  label: 'back' | 'lost' | 'arrived' | 'damaged' | 'charged',
  stores: readonly StoreChoice[],
): string {
  switch (label) {
    case 'back':
      return ti('inventory.transfer.outcome.back', { place: placeWord(row.place) });
    case 'damaged':
    case 'charged':
      return (label === 'damaged') === (row.direction === 'out')
        ? ti('inventory.transfer.broken.paidHere')
        : ti('inventory.transfer.broken.paidBy', {
            store: storeName(stores, label === 'damaged' ? row.fromStoreId : row.toStoreId),
          });
    case 'lost':
    case 'arrived':
      return ti(`inventory.transfer.outcome.${label}`);
  }
}

/** Its arrivals, settlements and cancel, newest first, down to its sending. */
export function transferHistory(
  row: TransferDetailRow,
  stores: readonly StoreChoice[],
): readonly RecordEvent<TransferMove>[] {
  const entries: (RecordEvent<TransferMove> & { readonly at: number })[] = [];
  const meta = (at: number, name: string | null) =>
    [formatDayTime(at), name === null ? null : unbroken(name)]
      .filter((part) => part !== null)
      .join(' · ');
  type Lines = readonly { readonly name: string; readonly qty: number }[];
  // A short title ("Diterima: 6 pcs"); the parts and any note read below it.
  const title = (label: string, lines: Lines) =>
    ti('inventory.transfer.detail.entry', {
      label,
      count: lines.reduce((sum, line) => sum + line.qty, 0),
    });
  const detail = (lines: Lines, note: string | null) =>
    [
      lines
        .map((line) => ti('inventory.transfer.detail.line', { name: line.name, qty: line.qty }))
        .join('\n'),
      ...(note === null ? [] : [note]),
    ].join('\n');
  entries.push({
    at: row.sentAt,
    key: 'sent',
    title: ti('inventory.transfer.detail.entry', {
      label: ti('inventory.transfer.detail.sending'),
      count: row.sentQty,
    }),
    meta: meta(row.sentAt, row.sentByName),
  });
  for (const damage of row.damages) {
    entries.push({
      at: damage.at,
      key: damage.id,
      title: title(ti('inventory.transfer.broken.reported'), damage.lines),
      meta: meta(damage.at, damage.userName),
      detail: detail(damage.lines, noteLine(damage.note)),
      ...(damage.withdrawnAt === null
        ? {}
        : { badge: ti('inventory.transfer.detail.voidedBadge') }),
      ...(damage.photo === null
        ? {}
        : { open: { kind: 'damagePhoto' as const, photo: damage.photo } }),
    });
    if (damage.withdrawnAt !== null) {
      entries.push({
        at: damage.withdrawnAt,
        key: `${damage.id}:withdrawn`,
        title: ti('inventory.transfer.broken.withdrawn'),
        meta: meta(damage.withdrawnAt, damage.withdrawnByName),
        tone: 'danger',
      });
    }
  }
  for (const arrival of row.arrivals) {
    // The server counted it in for the owner's decision, which has its own entry below.
    if (arrival.settlementId !== null) continue;
    // A voided arrival keeps its entry, marked; the void is an entry of its own, when it was made.
    entries.push({
      at: arrival.at,
      key: arrival.id,
      title: title(ti('inventory.transfer.detail.arrival'), arrival.lines),
      meta: meta(arrival.at, arrival.userName),
      detail: detail(arrival.lines, noteLine(arrival.note)),
      ...(arrival.voidedAt === null ? {} : { badge: ti('inventory.transfer.detail.voidedBadge') }),
    });
    if (arrival.voidedAt !== null) {
      entries.push({
        at: arrival.voidedAt,
        key: `${arrival.id}:void`,
        title: ti('inventory.transfer.detail.arrivalVoided'),
        meta: meta(arrival.voidedAt, arrival.voidedByName),
        ...(arrival.voidReason === null
          ? {}
          : { detail: ti('inventory.transfer.detail.voidReason', { reason: arrival.voidReason }) }),
        tone: 'danger',
      });
    }
  }
  for (const settlement of row.settlements) {
    // Parts that turned up after all read as one row, however the store's stock undid them (a
    // write-off or a take-back). The reason belongs to the write-off when there is one.
    const groups = (
      [
        ['back', ['back']],
        ['lost', ['lost']],
        ['arrived', ['found', 'arrived']],
        ['damaged', ['damaged']],
        ['charged', ['charged']],
      ] as const
    )
      .map(([label, outcomes]) => {
        const qty = new Map<string, { name: string; qty: number }>();
        for (const line of settlement.lines) {
          if (!(outcomes as readonly string[]).includes(line.outcome)) continue;
          const sum = qty.get(line.itemId) ?? { name: line.name, qty: 0 };
          qty.set(line.itemId, { name: line.name, qty: sum.qty + line.qty });
        }
        return { label, lines: [...qty.values()] };
      })
      .filter((group) => group.lines.length > 0);
    const reasonOn = groups.some((group) => group.label === 'lost') ? 'lost' : groups[0]?.label;
    for (const group of groups) {
      entries.push({
        at: settlement.at,
        key: `${settlement.id}:${group.label}`,
        title: title(outcomeLabel(row, group.label, stores), group.lines),
        meta: meta(settlement.at, settlement.userName),
        detail: detail(
          group.lines,
          group.label === reasonOn && settlement.reason !== null
            ? group.label === 'damaged' || group.label === 'charged'
              ? noteLine(settlement.reason)
              : ti('inventory.transfer.detail.voidReason', { reason: settlement.reason })
            : null,
        ),
      });
    }
  }
  if (row.cancelledAt !== null) {
    entries.push({
      at: row.cancelledAt,
      key: 'cancelled',
      title: ti('inventory.transfer.stage.cancelled'),
      meta: meta(row.cancelledAt, row.cancelledByName),
      ...(row.cancelReason === null ? {} : { detail: row.cancelReason }),
    });
  }
  return entries.sort((a, b) => b.at - a.at);
}
