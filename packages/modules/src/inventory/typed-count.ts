// What a count box says when what it holds is no count.
import { isBarcodeText } from '../screen-kit/limit-text.js';
import { MAX_TYPED_COUNT } from './constants.js';
import { ti } from './i18n.js';

export function notCountText(typed: string): string {
  return isBarcodeText(typed)
    ? ti('inventory.count.isBarcode')
    : ti('inventory.count.notNumber', { max: MAX_TYPED_COUNT });
}
