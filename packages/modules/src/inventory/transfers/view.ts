// How one transfer reads on the phone and the PC alike: the line beside each part, the sender line,
// the hint under the summary, what happened since, and which step leads. Each screen only draws it.
import { formatDayInText, formatDayTime } from '@bolusi/i18n';

import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import { stillToCome, transferSteps, type TransferStep } from './form.js';
import type { TransferArrivalRow, TransferDetailRow } from './queries.js';
import type { TransferLineState } from './state.js';

/**
 * "1 belum sampai", "Lebih 1" or "Tidak terkirim" beside a part, or null when it is settled or the
 * parts are simply still on their way (nothing has arrived yet, so nothing is short).
 */
export function lineStatus(
  line: TransferLineState,
  stage: TransferDetailRow['stage'],
): { readonly text: string; readonly tone: 'warning' | 'danger' } | null {
  if (line.sent === 0) return { text: ti('inventory.transfer.detail.notSent'), tone: 'danger' };
  if (line.missing > 0 && stage !== 'sent') {
    return {
      text: ti('inventory.transfer.detail.missing', { count: line.missing }),
      tone: 'warning',
    };
  }
  if (line.missing < 0) {
    return {
      text: ti('inventory.transfer.detail.extra', { count: -line.missing }),
      tone: 'warning',
    };
  }
  return null;
}

/** "3 dari 4 sampai · 1 kembali ke stok · 1 hilang": what came of a part, on one muted line. */
export function lineProgress(line: TransferLineState): string {
  return [
    ti('inventory.transfer.detail.arrivedOf', { arrived: line.arrived, sent: line.sent }),
    ...(line.back > 0 ? [ti('inventory.transfer.detail.backCount', { count: line.back })] : []),
    ...(line.lost > 0 ? [ti('inventory.transfer.detail.lostCount', { count: line.lost })] : []),
  ].join(' · ');
}

/**
 * Under a part being received: what was sent (or what is still to come after an earlier arrival),
 * so the person counts against it, and what the count leaves short.
 */
export function receiveCaption(line: TransferLineState, count: number): string {
  const toCome = stillToCome(line);
  return [
    line.arrived === 0
      ? ti('inventory.transfer.receive.sent', { count: line.sent })
      : ti('inventory.transfer.receive.waiting', { count: toCome }),
    ...(count < toCome ? [ti('inventory.transfer.detail.missing', { count: toCome - count })] : []),
  ].join(' · ');
}

/** A name that never breaks between its words, so "Andi Pratama" never splits over two lines. */
const unbroken = (name: string): string => name.replace(/ /g, '\u00a0');

/** "Dikirim 20/07/2026 oleh Andi Pratama". */
export function sentLine(row: TransferDetailRow): string {
  return row.sentByName === null
    ? ti('inventory.transfer.detail.sentAt', { date: formatDayInText(row.sentAt) })
    : ti('inventory.transfer.detail.sent', {
        date: formatDayInText(row.sentAt),
        name: unbroken(row.sentByName),
      });
}

/** The lasting warning on a transfer whose arrivals add up to more than was sent. */
export function overWarning(row: TransferDetailRow): InventoryKey | null {
  return row.stage === 'over' ? 'inventory.transfer.detail.overHint' : null;
}

export interface TransferLead {
  readonly steps: readonly TransferStep[];
  /** The step the screen offers first, or none. */
  readonly primary: 'receive' | 'settle' | null;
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
  const settleLeads = steps.includes('settle') && transfer.stage !== 'sent';
  return {
    steps,
    primary: steps.includes('receive') ? 'receive' : settleLeads ? 'settle' : null,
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

/**
 * What "Lainnya" holds on a transfer, the same on phone and PC: voiding the newest arrival here (an
 * owner's correction). A transfer with an arrival can no longer be cancelled.
 */
export function transferMoreMoves(
  transfer: TransferDetailRow,
  reader: { hasPermission(permissionId: string): boolean },
): readonly { readonly key: 'voidArrival'; readonly arrival: TransferArrivalRow }[] {
  const arrival = voidableArrival(transfer, reader);
  return arrival === null ? [] : [{ key: 'voidArrival', arrival }];
}

export interface HistoryEntry {
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly detail?: string;
  /** "Dibatalkan" after an arrival an owner voided since. */
  readonly badge?: string;
  /** The void itself, its dot in red. */
  readonly tone?: 'danger';
}

/** Arrivals, settlements and a cancel, newest first. */
export function transferHistory(row: TransferDetailRow): readonly HistoryEntry[] {
  const entries: (HistoryEntry & { readonly at: number })[] = [];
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
        .join(', '),
      ...(note === null ? [] : [note]),
    ].join('\n');
  for (const arrival of row.arrivals) {
    // A voided arrival keeps its entry, marked; the void is an entry of its own, when it was made.
    entries.push({
      at: arrival.at,
      key: arrival.id,
      title: title(ti('inventory.transfer.detail.arrival'), arrival.lines),
      meta: meta(arrival.at, arrival.userName),
      detail: detail(arrival.lines, arrival.note),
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
        detail: detail(group.lines, group.label === reasonOn ? settlement.reason : null),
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
