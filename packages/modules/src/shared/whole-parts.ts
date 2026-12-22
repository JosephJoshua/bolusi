import { keepCodeWhole } from '@bolusi/i18n';

/** A phrase that only breaks between its parts, never inside one ("Jatuh tempo 19/07/2026"). */
const whole = (phrase: string): string => keepCodeWhole(phrase.replace(/ /g, '\u00a0'));

/**
 * Parts of a line joined with " · ", each kept whole so the line breaks only between them. The dot
 * holds to the part before it, so a broken line ends with it and the next never starts with one.
 */
export function wholeParts(parts: readonly (string | null)[]): string {
  return (
    parts
      .filter((part): part is string => part !== null)
      .flatMap((part) => part.split(' · '))
      // A part may break after its comma too ("Nota SJ-0912, 19/07/2026"), never inside a piece.
      .map((part) => part.split(', ').map(whole).join(', '))
      .join('\u00a0· ')
  );
}
