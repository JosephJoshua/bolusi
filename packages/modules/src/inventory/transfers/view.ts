// How one transfer reads on the phone and the PC alike: the line beside each part, the sender line,
// the hint under the summary, what happened since, and which step leads. Each screen only draws it.
import { formatDayTime } from '@bolusi/i18n';

import type { RecordEvent } from '../../screen-kit/record-page.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import { awaitedOf, transferSteps, type TransferStep } from './form.js';
import type { TransferArrivalRow, TransferDetailRow } from './queries.js';
import { excessLines, stillBack, stillLost, type TransferLineState } from './state.js';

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
    ...(line.missing > 0 && stage !== 'sent'
      ? [ti('inventory.transfer.detail.missing', { count: line.missing })]
      : []),
    ...(line.missing < 0 ? [ti('inventory.transfer.detail.extra', { count: -line.missing })] : []),
    ...(stillLost(line) > 0
      ? [ti('inventory.transfer.detail.lostCount', { count: stillLost(line) })]
      : []),
  ];
  return parts.length === 0 ? null : parts.join(' · ');
}

/** "3 dari 4 sampai · 1 kembali ke stok": where a part's pieces are, on one muted line. */
export function lineProgress(line: TransferLineState): string {
  return [
    ti('inventory.transfer.detail.arrivedOf', { arrived: line.arrived, sent: line.sent }),
    ...(stillBack(line) > 0
      ? [ti('inventory.transfer.detail.backCount', { count: stillBack(line) })]
      : []),
  ].join(' · ');
}

/**
 * Under a part being received: what was sent (or what is still awaited after an earlier arrival),
 * so the person counts against it, what the count leaves short, and what the sender already wrote
 * off or took back, which can still be counted in when it turns up.
 */
export function receiveCaption(line: TransferLineState, count: number): string {
  const awaited = awaitedOf(line);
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

/**
 * Under an excess being settled as arrived: what it does to this store's stock. Parts that were
 * written off never came back into it, so only the rest leave it.
 */
export function overSettleCaption(line: TransferLineState, qty: number): string {
  const count = (outcome: 'found' | 'arrived') =>
    excessLines(line, qty).find((one) => one.outcome === outcome)?.qty ?? 0;
  const leaves = count('arrived');
  if (leaves === 0 && stillLost(line) > 0) return ti('inventory.transfer.settle.overLost');
  return count('found') === 0
    ? ti('inventory.transfer.settle.overCaption')
    : ti('inventory.transfer.settle.overPart', { count: leaves });
}

/** A name that never breaks between its words, so "Andi Pratama" never splits over two lines. */
const unbroken = (name: string): string => name.replace(/ /g, '\u00a0');

/** "Catatan: titipan untuk servisan Pak Daniel"; null with none. */
export function noteLine(note: string | null): string | null {
  return note === null ? null : ti('inventory.transfer.detail.note', { note });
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
  readonly primary: 'receive' | 'settle' | null;
  /**
   * Nothing is awaited any more, but parts written off or taken back can still turn up: receiving
   * them waits in the menu.
   */
  readonly receiveQuietly: boolean;
  /** Settling while the parts are still on their way: offered quietly, beside the parts. */
  readonly settleQuietly: boolean;
  /** What settling is called here: recording what never came, or closing one that came over. */
  readonly settleLabel: InventoryKey;
}

/**
 * What the person may do, and what leads: receiving, or settling once something is known to be
 * short or over. While the parts are still on their way settling waits quietly beside them.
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
  const receiveLeads = receives && transfer.lines.some((line) => awaitedOf(line) > 0);
  const settleLeads = steps.includes('settle') && transfer.stage !== 'sent';
  return {
    steps,
    primary: receiveLeads ? 'receive' : settleLeads ? 'settle' : null,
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
 * whoever may void one (owners). Older ones are voided in turn. Null when there is none.
 */
export function voidableArrival(
  transfer: TransferDetailRow,
  reader: { hasPermission(permissionId: string): boolean },
): TransferArrivalRow | null {
  if (transfer.direction !== 'in' || !reader.hasPermission(INVENTORY_PERMISSION.voidReceipt)) {
    return null;
  }
  return transfer.arrivals.find((arrival) => arrival.voidedAt === null) ?? null;
}

/** Its arrivals, settlements and cancel, newest first, down to its sending. */
export function transferHistory(row: TransferDetailRow): readonly RecordEvent[] {
  const entries: (RecordEvent & { readonly at: number })[] = [];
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
  for (const arrival of row.arrivals) {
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
        title: title(ti(`inventory.transfer.outcome.${group.label}`), group.lines),
        meta: meta(settlement.at, settlement.userName),
        detail: detail(
          group.lines,
          group.label === reasonOn && settlement.reason !== null
            ? ti('inventory.transfer.detail.voidReason', { reason: settlement.reason })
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
