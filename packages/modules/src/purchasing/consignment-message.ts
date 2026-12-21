// The Titip jual statement as a WhatsApp message to the supplier ("Kirim laporan", owner decision
// 2026-12-16): per item the pieces sold at the payout, what is left at the store, then what it all
// comes to, what was paid and what is still owed. The app writes it and opens WhatsApp on the
// supplier's number; whoever sends it reads it first. As the order message (order-message.ts).
//
// Platform-free, so the phone and the counter PC write the same words.
import { formatMoney } from '@bolusi/i18n';

import { paperDate } from '../screen-kit/paper-dates.js';

import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import type { SupplierConsignmentRow } from './consignment/queries.js';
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
 * pieces come to, what stood before it (still unpaid, or already paid toward it), and what is left
 * to pay. "Lunas" when nothing is.
 */
export function statementMoneyLines(money: NonNullable<SupplierConsignmentRow['money']>): {
  readonly key: 'period' | 'before' | 'paid' | 'ahead' | 'owed' | 'settled';
  readonly text: string;
}[] {
  const line = (
    key: 'period' | 'before' | 'paid' | 'ahead' | 'owed',
    amount: number,
  ): { key: typeof key; text: string } => ({
    key,
    text: tp(`purchasing.consignment.message.${key}`, { amount: formatMoney(amount) }),
  });
  return [
    line('period', money.period),
    ...(money.carried > 0 ? [line('before', money.carried)] : []),
    ...(money.carried < 0 ? [line('paid', Math.min(-money.carried, money.period))] : []),
    ...(money.ahead > 0 ? [line('ahead', money.ahead)] : []),
    money.owed > 0
      ? line('owed', money.owed)
      : { key: 'settled' as const, text: tp('purchasing.consignment.message.settled') },
  ];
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
        : item.payout !== null && gone * item.payout === amount
          ? tp('purchasing.consignment.message.sold', {
              qty: gone,
              price: formatMoney(item.payout),
              amount: formatMoney(amount),
            })
          : // Pieces went at more than one payout: the sum says it.
            tp('purchasing.consignment.message.soldMixed', {
              qty: gone,
              amount: formatMoney(amount),
            }),
    );
    if (item.takenBack > 0) {
      lines.push(tp('purchasing.consignment.message.takenBack', { qty: item.takenBack }));
    }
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

/** The WhatsApp link that opens the statement to the supplier, or null without a usable number. */
export function statementMessageUrl(
  input: StatementInput,
  /** wa.me on the PC and the web; a phone opens the app itself (`whatsAppAppUrl`). */
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(input.supplierPhone);
  return number === null ? null : link(number, statementMessage(input));
}
