// Sending an order to its supplier from the PC, the same from its own page and from Tanya AI.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import type { PurchasingKey } from '../i18n.js';
import { orderMessage, orderMessageUrl, type MessageOrder } from '../order-message.js';

/**
 * Opens WhatsApp on the supplier's number with the order written; without a number the message is
 * copied, to paste into whatever chat the supplier uses. Gives what to say after, if anything.
 */
export async function sendOrder(
  order: MessageOrder,
  storeName: string | null,
): Promise<PurchasingKey | null> {
  const url = orderMessageUrl(order, storeName);
  if (url !== null) {
    openLink(url);
    return null;
  }
  return navigator.clipboard.writeText(orderMessage(order, storeName)).then(
    () => 'purchasing.desk.copied',
    () => 'purchasing.desk.copyFailed',
  );
}
