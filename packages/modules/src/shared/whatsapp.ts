// WhatsApp links: the counter messaging a customer (repair customer-message.ts), a customer messaging
// the store from their status page (customer-page.ts), and an order sent to a supplier (purchasing).
// On its own so the status page loads only this.

/**
 * The number as WhatsApp links want it: country code first, digits only (`6281234567890`). A number
 * written with `+` or `00` keeps its own country; one without is Indonesian (`0812…`, `812…`,
 * `62812…`). Null when it cannot be a full number.
 */
export function whatsAppNumber(phone: string | null): string | null {
  if (phone === null) return null;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  const international = trimmed.startsWith('+')
    ? digits
    : digits.startsWith('00')
      ? digits.slice(2)
      : digits.startsWith('0')
        ? `62${digits.slice(1)}`
        : digits.startsWith('8')
          ? `62${digits}`
          : digits.startsWith('62')
            ? digits
            : '';
  // "+62 0812…": the trunk 0 is not dialled after the country code.
  const number = international.startsWith('620') ? `62${international.slice(3)}` : international;
  // 62 8xx… is at least 10 digits; the longest numbers anywhere are 15.
  return number.length >= 10 && number.length <= 15 ? number : null;
}

/**
 * The number of a store as its owner typed it for the slips, where two may stand beside each other
 * (`0812… / 0813…`): the first one WhatsApp takes.
 */
export function storeWhatsAppNumber(phone: string): string | null {
  const whole = whatsAppNumber(phone);
  if (whole !== null) return whole;
  for (const part of phone.split(/[/,;|&\n]|\s(?:atau|dan)\s|\s(?=(?:\+?62|0)\s?8)/i)) {
    const number = whatsAppNumber(part);
    if (number !== null) return number;
  }
  return null;
}

/** A message as plain text for another app: the screen's non-breaking spaces become spaces. */
function plain(text: string): string {
  return encodeURIComponent(text.replace(/\u00A0/g, ' '));
}

/** The web link: WhatsApp's app when one is installed, else its site (the PC, the status page). */
export function whatsAppUrl(number: string, text: string): string {
  return `https://wa.me/${number}?text=${plain(text)}`;
}

/**
 * The app link, for a phone. Unlike wa.me it never falls back to a browser: with no WhatsApp (or
 * WhatsApp Business) installed, opening it fails, so the screen can say so.
 */
export function whatsAppAppUrl(number: string, text: string): string {
  return `whatsapp://send?phone=${number}&text=${plain(text)}`;
}

/** The link that opens `text` to `phone`'s WhatsApp, or null without a usable number. */
export function whatsAppLink(
  phone: string | null,
  text: string,
  /** The web link on the PC and the web; a phone opens the app itself (`whatsAppAppUrl`). */
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(phone);
  return number === null ? null : link(number, text);
}

/** What came of writing to a customer: it did not open, it opened but was not recorded, or both went well. */
export type SendOutcome = 'unopened' | 'unrecorded' | 'sent';
