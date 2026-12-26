// What a count field says about a number it was given, the same on the phone and the PC.
import { formatNumber, t } from '@bolusi/i18n';

export function limitText(limit: number, kind: 'most' | 'least'): string {
  return t(kind === 'most' ? 'core.count.most' : 'core.count.least', {
    count: formatNumber(limit),
  });
}

/** Whether a scanner most likely typed this: 8 digits or more, or a code with letters and digits. */
export function isBarcodeText(typed: string): boolean {
  const text = typed.trim();
  return (
    /^\d{8,}$/.test(text) || (/^[\w-]{5,}$/.test(text) && /\d/.test(text) && /[a-z]/i.test(text))
  );
}

/** Why a typed text is no count up to `max`; null when it is one. */
export function countProblem(typed: string, max: number): string | null {
  const text = typed.trim();
  if (isBarcodeText(text)) return t('core.count.barcode');
  if (!/^\d+$/.test(text)) return t('core.count.notNumber', { max: formatNumber(max) });
  return Number(text) > max ? limitText(max, 'most') : null;
}
