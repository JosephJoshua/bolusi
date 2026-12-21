/**
 * A message's text as drawn: a code ("SRV-0412") and an amount ("Rp 50.000") stay on one line
 * where the text wraps. Copying and changing a message use what was typed.
 */
export function drawnText(body: string): string {
  return body
    .replace(/(?<=[A-Za-z0-9])-(?=[A-Za-z0-9])/g, '\u2011')
    .replace(/\bRp (?=\d)/g, 'Rp\u00A0');
}
