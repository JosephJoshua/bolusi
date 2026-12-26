// "Siap diklaim" as the phone and the PC both show it: the claimable lots grouped by supplier, each
// with its deadline chip, the return a group starts, and the message about a return for WhatsApp.
// Platform-free; the lots themselves come from the `claimable` query (claimable.ts works them out).
import { formatDayInText } from '@bolusi/i18n';

import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
import { returnAllows, returnStage } from '../returns/machine.js';
import type { ReturnDetailRow, ReturnRow } from '../returns/queries.js';
import type { ReturnDraft, ReturnLine } from '../returns/return-form.js';
import { claimDaysLeft, claimUrgency, type ClaimUrgency } from './claimable.js';
import type { ClaimLotRow, ReturnShippingRow } from './queries.js';

/** One supplier's claimable lots, or the lots no delivery names a supplier for. */
export interface ClaimGroup {
  /** The supplier's id; `unknown` for lots with none. */
  readonly key: string;
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly pieces: number;
  /**
   * The lots still within their warranty first, soonest deadline first, then those with no
   * deadline, then those whose warranty has passed. The first is the one the group's chip shows.
   */
  readonly lots: readonly ClaimLotRow[];
  /** How many of its lots are past their warranty: the supplier may refuse those. */
  readonly late: 'none' | 'some' | 'all';
}

/** What Perlu dicek opens on Retur: a return, or the claimable parts of a group (`ClaimGroup.key`). */
export type OpenedReturn = { readonly returnId: string } | { readonly claimsOf: string };

/** Where a lot stands in a list: within its warranty (0), no deadline (1), past it (2). */
function standing(lot: Pick<ClaimLotRow, 'deadline'>, now: number): 0 | 1 | 2 {
  const urgency = claimUrgency(lot.deadline, now);
  return urgency === 'late' ? 2 : urgency === 'none' ? 1 : 0;
}

/**
 * The lots by supplier. What can still be claimed comes first, the soonest deadline on top; lots
 * with no supplier follow, and a supplier whose every lot is past its warranty comes last.
 */
export function claimGroups(lots: readonly ClaimLotRow[], now: number): ClaimGroup[] {
  const groups = new Map<string, ClaimLotRow[]>();
  for (const lot of lots) {
    const key = lot.supplierId ?? 'unknown';
    groups.set(key, [...(groups.get(key) ?? []), lot]);
  }
  const last = Number.MAX_SAFE_INTEGER;
  const byStanding = (a: ClaimLotRow, b: ClaimLotRow): number =>
    standing(a, now) - standing(b, now) || (a.deadline ?? last) - (b.deadline ?? last);
  return [...groups.entries()]
    .map(([key, unordered]): ClaimGroup => {
      const rows = [...unordered].sort(byStanding);
      const late = rows.filter((lot) => standing(lot, now) === 2).length;
      return {
        key,
        supplierId: rows[0]!.supplierId,
        supplierName: rows[0]!.supplierName,
        pieces: rows.reduce((sum, lot) => sum + lot.qty, 0),
        lots: rows,
        late: late === 0 ? 'none' : late === rows.length ? 'all' : 'some',
      };
    })
    .sort(
      (a, b) =>
        Number(a.late === 'all') - Number(b.late === 'all') ||
        Number(a.supplierId === null) - Number(b.supplierId === null) ||
        byStanding(a.lots[0]!, b.lots[0]!),
    );
}

/** What a return made from the group should know first: its warranty has passed; null when none has. */
export function claimLateNote(group: Pick<ClaimGroup, 'late'>): string | null {
  return group.late === 'none'
    ? null
    : tp(group.late === 'all' ? 'purchasing.claim.lateAll' : 'purchasing.claim.lateSome');
}

const CHIP_TONE = { ok: 'neutral', soon: 'warning', late: 'danger' } as const;

/** Past this many days a deadline is said as its day ("Sampai 14 Agu"), not counted. */
const COUNTED_DAYS = 7;

/**
 * A lot's deadline as its chip says it, the way people say a day: "Hari ini terakhir", "Besok
 * terakhir", "4 hari lagi", and the day itself when it is further off. In warning colour from two
 * days out, red once it has passed (the lot can still be sent), and nothing when the supplier
 * gives no days.
 */
export function claimChip(
  lot: Pick<ClaimLotRow, 'deadline'>,
  now: number,
): { readonly label: string; readonly tone: 'neutral' | 'warning' | 'danger' } | null {
  const urgency: ClaimUrgency = claimUrgency(lot.deadline, now);
  if (lot.deadline === null || urgency === 'none') return null;
  const left = claimDaysLeft(lot.deadline, now);
  const label =
    urgency === 'late'
      ? tp('purchasing.claim.chip.late')
      : left <= 0
        ? tp('purchasing.claim.chip.today')
        : left === 1
          ? tp('purchasing.claim.chip.tomorrow')
          : left <= COUNTED_DAYS
            ? tp('purchasing.claim.chip.left', { count: left })
            : tp('purchasing.claim.chip.until', { date: formatDayInText(lot.deadline, now) });
  return { label, tone: CHIP_TONE[urgency] };
}

/** "Servisan A-0012" or "Penjualan J-0031": where a lot came from; null when from stock. */
export function claimSourceLine(lot: Pick<ClaimLotRow, 'source'>): string | null {
  if (lot.source === null) return null;
  return tp(
    lot.source.kind === 'repair_ticket'
      ? 'purchasing.claim.source.repair'
      : 'purchasing.claim.source.sale',
    { label: lot.source.label },
  );
}

/**
 * The return a group starts: its supplier (none for lots without one, which the person picks), every
 * part once with all its claimable pieces from Rusak, and "Klaim garansi" as the reason. The form
 * it opens in lets any of it be changed.
 */
export function claimDraft(group: ClaimGroup): ReturnDraft {
  const lines = new Map<string, ReturnLine>();
  for (const lot of group.lots) {
    const known = lines.get(lot.itemId);
    const rusak = Math.max(0, lot.rusak);
    lines.set(lot.itemId, {
      itemId: lot.itemId,
      name: lot.itemName,
      qty: Math.min(MAX_LINE_QTY, rusak, (known?.qty ?? 0) + lot.qty),
      place: 'rusak',
      stock: Math.max(0, lot.onHand),
      rusak,
    });
  }
  return {
    supplierId: group.supplierId,
    lines: [...lines.values()],
    reason: tp('purchasing.claim.reason'),
  };
}

type MessageReturn = Pick<ReturnDetailRow, 'returnNumber' | 'supplierName' | 'reason' | 'lines'>;
type MessageShipping = Pick<ReturnShippingRow, 'courier' | 'resi'> | null;

/** "Halo Sumber Jaya, kami mengirim retur RT-…:", the numbered parts, why, and how it travels. */
export function returnMessage(
  row: MessageReturn,
  shipping: MessageShipping,
  storeName: string | null,
): string {
  const lines = [
    tp('purchasing.claim.message.greeting', {
      supplier: row.supplierName,
      number: row.returnNumber,
    }),
    ...row.lines.map((line, i) =>
      tp('purchasing.message.line', { n: i + 1, name: line.name, qty: line.sent }),
    ),
    '',
    tp('purchasing.claim.message.reason', { reason: row.reason }),
  ];
  if (shipping?.courier != null) {
    lines.push(tp('purchasing.claim.message.courier', { courier: shipping.courier }));
  }
  if (shipping?.resi != null) {
    lines.push(tp('purchasing.claim.message.resi', { resi: shipping.resi }));
  }
  lines.push('', tp('purchasing.message.thanks'));
  if (storeName !== null && storeName.trim() !== '') lines.push(storeName.trim());
  return lines.join('\n');
}

/**
 * Whether the return's shipping can still be noted: its courier and resi while the parts are out,
 * or its cost while none is paid (machine.ts).
 */
export function shippingEditable(
  row: Pick<ReturnRow, 'open'>,
  shipping: Pick<ReturnShippingRow, 'paid'>,
): boolean {
  const stage = returnStage(row);
  return (
    returnAllows(stage, 'track') || (returnAllows(stage, 'payShipping') && shipping.paid === null)
  );
}

/** Whether the supplier can be sent the return's WhatsApp text: while it still holds parts. */
export function returnMessageOffered(row: Pick<ReturnRow, 'open'>): boolean {
  return returnAllows(returnStage(row), 'message');
}
