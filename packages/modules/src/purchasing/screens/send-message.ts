// Sending an order, a return or a statement to its supplier from the phone.
import { Platform } from 'react-native';

import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
import { whatsAppAppUrl, whatsAppLink, whatsAppUrl } from '../../shared/whatsapp.js';
import type { PurchasingKey } from '../i18n.js';

/**
 * Opens WhatsApp on the supplier's number with the message written; without a number it is shared
 * to whatever chat the supplier uses. A phone opens the app itself, so one without WhatsApp says so
 * instead of landing in a browser. Gives what to say after, if anything.
 */
export async function sendToSupplier(
  phone: string | null,
  text: string,
): Promise<PurchasingKey | null> {
  const url = whatsAppLink(phone, text, Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl);
  return (url === null ? shareText(text) : openLink(url)).then(
    () => null,
    () => 'purchasing.message.sendFailed',
  );
}
