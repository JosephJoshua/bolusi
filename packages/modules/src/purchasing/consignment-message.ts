// The Titip jual statement as a WhatsApp message to the supplier ("Kirim laporan", owner decision
// 2026-12-16): per item the pieces sold at the payout, what is left at the store, then what it all
// comes to, what was paid and what is still owed. The app writes it and opens WhatsApp on the
// supplier's number; whoever sends it reads it first. As the order message (order-message.ts).
//
// Platform-free, so the phone and the counter PC write the same words.
import { formatMoney } from '@bolusi/i18n';

import { paperDate } from '../screen-kit/paper-dates.js';

import type { ConsignmentItemRow, SupplierConsignmentRow } from './consignment/queries.js';
import { tp } from './i18n.js';

export interface StatementInput {
  readonly supplierName: string;
  readonly supplierPhone: string | null;
  readonly storeName: string | null;
  /** The day the message is written. */
  readonly today: number;
  /** As `supplierConsignment` read it, by someone who reads costs and bills (`money` is set). */
  readonly statement: SupplierConsignmentRow;
}

/**
 * The money lines under the items, the same on the screen and in the message: what the period's
 * pieces come to (or what came back, when customers returned more than was sold), what else counts
 * toward it (still unpaid from before, or everything paid beyond what stood before), and what is
 * left to pay or was paid too much, so the lines always add up. "Lunas" when neither is left.
 */
export function statementMoneyLines(money: NonNullable<SupplierConsignmentRow['money']>): {
  readonly key: 'period' | 'returned' | 'before' | 'paid' | 'ahead' | 'owed' | 'settled';
  readonly text: string;
}[] {
  const line = (
    key: 'period' | 'returned' | 'before' | 'paid' | 'ahead' | 'owed',
    amount: number,
  ): { key: typeof key; text: string } => ({
    key,
    text: tp(`purchasing.consignment.message.${key}`, { amount: formatMoney(amount) }),
  });
  return [
    money.period < 0 ? line('returned', -money.period) : line('period', money.period),
    ...(money.carried > 0 ? [line('before', money.carried)] : []),
    ...(money.carried < 0 ? [line('paid', -money.carried)] : []),
    money.owed > 0
      ? line('owed', money.owed)
      : money.ahead > 0
        ? line('ahead', money.ahead)
        : { key: 'settled' as const, text: tp('purchasing.consignment.message.settled') },
  ];
}

/** Pieces gone, by how: missing ones (at a count, or on a Kiriman) are never called sold. */
export function piecesGone(item: Pick<ConsignmentItemRow, 'gone' | 'missing'>): {
  readonly sold: number;
  readonly lost: number;
} {
  const gone = item.gone ?? 0;
  const lost = Math.min(gone, Math.max(0, item.missing ?? 0));
  return { sold: gone - lost, lost };
}

/** What the pieces gone come to: sold, or lost at the store, which it owes for as well. */
function goneLine(item: ConsignmentItemRow, rupiah: number): string {
  const { sold, lost } = piecesGone(item);
  const amount = formatMoney(rupiah);
  if (sold > 0 && lost > 0) {
    return tp('purchasing.consignment.message.soldLost', { qty: sold, lost, amount });
  }
  const qty = sold + lost;
  // Pieces that went at more than one payout: the sum says it.
  if (item.payout === null || qty * item.payout !== rupiah) {
    return tp(
      lost > 0
        ? 'purchasing.consignment.message.lostMixed'
        : 'purchasing.consignment.message.soldMixed',
      { qty, amount },
    );
  }
  return tp(
    lost > 0 ? 'purchasing.consignment.message.lost' : 'purchasing.consignment.message.sold',
    { qty, price: formatMoney(item.payout), amount },
  );
}

export function statementMessage(input: StatementInput): string {
  const { statement } = input;
  const store = input.storeName?.trim() ?? '';
  const lines = [
    store === ''
      ? tp('purchasing.consignment.message.greetingNoStore', { supplier: input.supplierName })
      : tp('purchasing.consignment.message.greeting', { supplier: input.supplierName, store }),
    statement.since === null
      ? tp('purchasing.consignment.message.periodAll', { to: paperDate(input.today) })
      : tp('purchasing.consignment.message.periodSince', {
          from: paperDate(statement.since),
          to: paperDate(input.today),
        }),
    '',
  ];
  statement.items.forEach((item, i) => {
    const gone = item.gone ?? 0;
    const amount = item.amount ?? 0;
    if (i > 0) lines.push('');
    lines.push(tp('purchasing.consignment.message.item', { n: i + 1, name: item.name }));
    if (item.received > 0) {
      lines.push(tp('purchasing.consignment.message.received', { qty: item.received }));
    }
    lines.push(
      gone === 0 && amount === 0
        ? tp('purchasing.consignment.message.soldNone')
        : gone < 0
          ? tp('purchasing.consignment.message.cameBack', {
              qty: -gone,
              amount: formatMoney(-amount),
            })
          : goneLine(item, amount),
    );
    if (item.takenBack > 0) {
      lines.push(tp('purchasing.consignment.message.takenBack', { qty: item.takenBack }));
    }
    // Nothing of theirs is left of an item that is no longer their Titip jual.
    if (!item.theirs) return;
    lines.push(
      item.rusak === 0
        ? tp('purchasing.consignment.message.left', { qty: item.onHand })
        : tp('purchasing.consignment.message.leftRusak', {
            qty: item.onHand + item.rusak,
            rusak: item.rusak,
          }),
    );
  });
  lines.push('');
  if (statement.money !== null) {
    lines.push(...statementMoneyLines(statement.money).map((line) => line.text));
  }
  lines.push('', tp('purchasing.consignment.message.thanks'));
  return lines.join('\n');
}
