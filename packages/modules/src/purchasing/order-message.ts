// The order as a WhatsApp message to the supplier (owner decision, 2026-10-28). The app writes it
// and opens WhatsApp on the supplier's number (or the share sheet when it has none); the buyer
// checks it and presses send. Parts only, never prices: the supplier quotes those.
//
// Platform-free, so the phone and the counter PC write the same words.
import { tp, type PurchasingKey } from './i18n.js';
import { stillToCome, type OrderDetailRow } from './queries.js';

export type MessageOrder = Pick<
  OrderDetailRow,
  'orderNumber' | 'supplierName' | 'note' | 'lines' | 'supplierPhone'
>;

/** Puts a message in the supplier's chat, as each app can; gives what to say after, if anything. */
export type SendToSupplier = (phone: string | null, text: string) => Promise<PurchasingKey | null>;

/**
 * "Halo Sumber Jaya, kami mau pesan:", the numbered parts, the note, and who is asking. Once some
 * of it came, it asks for what is still to come instead, so the supplier never sends the rest twice.
 */
export function orderMessage(order: MessageOrder, storeName: string | null): string {
  const started = order.lines.some((line) => line.received > 0);
  const asked = order.lines
    .map((line) => ({ ...line, qty: stillToCome(line) }))
    .filter((line) => line.qty > 0);
  const lines = [
    tp(started ? 'purchasing.message.waiting' : 'purchasing.message.greeting', {
      supplier: order.supplierName,
    }),
    ...asked.map((line, i) =>
      line.inPack === null || line.qty % line.inPack.size !== 0
        ? tp('purchasing.message.line', { n: i + 1, name: line.name, qty: line.qty })
        : tp('purchasing.message.linePack', {
            n: i + 1,
            name: line.name,
            packs: line.qty / line.inPack.size,
            pack: line.inPack.name,
            qty: line.qty,
          }),
    ),
  ];
  if (order.note !== null) lines.push('', tp('purchasing.message.note', { note: order.note }));
  lines.push('', tp('purchasing.message.thanks'));
  lines.push(
    storeName === null || storeName.trim() === ''
      ? order.orderNumber
      : `${storeName.trim()} (${order.orderNumber})`,
  );
  return lines.join('\n');
}
