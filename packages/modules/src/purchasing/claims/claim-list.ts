// "Siap diklaim" as the phone and the PC both show it: the claimable lots grouped by supplier, each
// with its deadline chip, the return a group starts, and the message about a return for WhatsApp.
// Platform-free; the lots themselves come from the `claimable` query (claimable.ts works them out).
import { formatDayInText } from '@bolusi/i18n';

import { whatsAppNumber, whatsAppUrl } from '../../shared/whatsapp.js';
import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
import type { ReturnDetailRow } from '../returns/queries.js';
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
  /** Soonest deadline first, as the query orders them. */
  readonly lots: readonly ClaimLotRow[];
}

/** The lots by supplier, the supplier whose deadline is soonest first; lots with no supplier last. */
export function claimGroups(lots: readonly ClaimLotRow[]): ClaimGroup[] {
  const groups = new Map<string, ClaimLotRow[]>();
  for (const lot of lots) {
    const key = lot.supplierId ?? 'unknown';
    groups.set(key, [...(groups.get(key) ?? []), lot]);
  }
  return [...groups.entries()]
    .map(([key, rows]) => ({
      key,
      supplierId: rows[0]!.supplierId,
      supplierName: rows[0]!.supplierName,
      pieces: rows.reduce((sum, lot) => sum + lot.qty, 0),
      lots: rows,
    }))
    .sort((a, b) => Number(a.supplierId === null) - Number(b.supplierId === null));
}

const CHIP_TONE = { ok: 'neutral', soon: 'warning', late: 'danger' } as const;

/**
 * A lot's deadline as its chip says it: how long is left in warning colour from two days out, red
 * once it has passed (the lot can still be sent), the date while there is time, and nothing when
 * the supplier gives no days.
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
      : urgency === 'ok'
        ? tp('purchasing.claim.chip.until', { date: formatDayInText(lot.deadline) })
        : left <= 0
          ? tp('purchasing.claim.chip.today')
          : tp('purchasing.claim.chip.left', { count: left });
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

/** The WhatsApp link that opens the message to the supplier, or null without a usable number. */
export function returnMessageUrl(
  text: string,
  supplierPhone: string | null,
  /** wa.me on the PC and the web; a phone opens the app itself (`whatsAppAppUrl`). */
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(supplierPhone);
  return number === null ? null : link(number, text);
}
