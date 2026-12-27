// How a refused change names what it was about in the sync problems list.
import { ti } from './i18n.js';

/** "Kiriman TR-K7Q-0018" */
export const refusedTransferSubject = (number: string): string =>
  ti('inventory.refused.transfer', { number });

/** "Stok opname SO-K7Q-0003" */
export const refusedOpnameSubject = (number: string): string =>
  ti('inventory.refused.opname', { number });

/** "LCD Redmi 9", or with more parts "LCD Redmi 9 + 2 lainnya"; at least one name. */
export const refusedItemsSubject = (names: readonly string[]): string =>
  names.length === 1
    ? names[0]!
    : ti('inventory.refused.items', { name: names[0] ?? '', count: names.length - 1 });
