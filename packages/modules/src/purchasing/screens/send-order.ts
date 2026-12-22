// Sending an order to its supplier from the phone, the same from its own page and from Tanya AI.
import { Platform } from 'react-native';

import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
import type { PurchasingKey } from '../i18n.js';
import { orderMessage, orderMessageUrl, type MessageOrder } from '../order-message.js';

/**
 * Opens WhatsApp on the supplier's number with the order written; without a number the message is
 * shared to whatever chat the supplier uses. Gives what to say after, if anything.
 */
export async function sendOrder(
  order: MessageOrder,
  storeName: string | null,
): Promise<PurchasingKey | null> {
  const url = orderMessageUrl(
    order,
    storeName,
    Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl,
  );
  const opened = url === null ? shareText(orderMessage(order, storeName)) : openLink(url);
  return opened.then(
    () => null,
    () => 'purchasing.message.sendFailed',
  );
}
