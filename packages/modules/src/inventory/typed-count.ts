// What a count box says when what it holds is no count.
import { MAX_TYPED_COUNT } from './constants.js';
import { ti } from './i18n.js';

/** Whether a scanner most likely typed this: 8 digits or more, or a code with letters and digits. */
export function isBarcodeText(typed: string): boolean {
  const text = typed.trim();
  return (
    /^\d{8,}$/.test(text) || (/^[\w-]{5,}$/.test(text) && /\d/.test(text) && /[a-z]/i.test(text))
  );
}

export function notCountText(typed: string): string {
  return isBarcodeText(typed)
    ? ti('inventory.count.isBarcode')
    : ti('inventory.count.notNumber', { max: MAX_TYPED_COUNT });
}
