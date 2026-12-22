// Sending an order, a return or a statement to its supplier from the PC.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { whatsAppLink } from '../../shared/whatsapp.js';
import type { PurchasingKey } from '../i18n.js';

/**
 * Opens WhatsApp on the supplier's number with the message written; without a number it is copied,
 * to paste into whatever chat the supplier uses. Gives what to say after, if anything.
 */
export async function sendToSupplier(
  phone: string | null,
  text: string,
): Promise<PurchasingKey | null> {
  const url = whatsAppLink(phone, text);
  if (url !== null) {
    openLink(url);
    return null;
  }
  return navigator.clipboard.writeText(text).then(
    () => 'purchasing.desk.copied',
    () => 'purchasing.desk.copyFailed',
  );
}
