// A Kiriman's broken pieces as the phone and the PC show them: what the photo is, and what each of
// the owner's two answers does.
import type { MediaRef } from '@bolusi/schemas';
import { formatDayInText } from '@bolusi/i18n';

import {
  capturedThumbnailRef,
  useThumbnailState,
  type ThumbnailState,
} from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import { useInventoryRuntime } from '../runtime.js';
import { BROKEN_PAYERS, type BrokenPayer } from './damage.js';
import { storeName, type StoreChoice } from './form.js';
import type { TransferDamageRow, TransferDetailRow } from './queries.js';
import { useAtGudang, useStores } from './stores.js';

const NO_PHOTO = (): Promise<ThumbnailState> => Promise.resolve({ kind: 'unavailable' });

/** A photo of broken pieces, checked against its signed hash before it shows. */
export function useDamagePhoto(photo: MediaRef | null): ThumbnailState {
  const runtime = useInventoryRuntime();
  return useThumbnailState(
    runtime.loadPhoto ?? NO_PHOTO,
    photo === null ? null : capturedThumbnailRef(photo),
  );
}

/** "LCD Redmi Note 10 × 2, Baterai × 1": the pieces a report names. */
export const damageLines = (damage: Pick<TransferDamageRow, 'lines'>): string =>
  damage.lines
    .map((line) => ti('inventory.transfer.detail.line', { name: line.name, qty: line.qty }))
    .join(', ');

/** Who reported it and when; the day alone for someone this device does not know. */
export const damageBy = (damage: Pick<TransferDamageRow, 'at' | 'userName'>): string =>
  damage.userName === null
    ? formatDayInText(damage.at)
    : ti('inventory.transfer.broken.by', {
        name: damage.userName,
        date: formatDayInText(damage.at),
      });

/** The two answers, each with what it does to the stores' stock and to what is owed. */
export function payerChoices(
  transfer: TransferDetailRow,
  stores: readonly StoreChoice[],
  atGudang: boolean,
): readonly { readonly value: BrokenPayer; readonly label: string; readonly hint: string }[] {
  const store = storeName(stores, transfer.toStoreId);
  return BROKEN_PAYERS.map((value) =>
    value === 'sender'
      ? {
          value,
          label: ti('inventory.transfer.broken.here'),
          hint: ti('inventory.transfer.broken.hereHint', { store }),
        }
      : {
          value,
          label: store,
          hint: ti(
            atGudang
              ? 'inventory.transfer.broken.thereHintPriced'
              : 'inventory.transfer.broken.thereHint',
          ),
        },
  );
}

export function usePayerChoices(transfer: TransferDetailRow) {
  const stores = useStores();
  const atGudang = useAtGudang();
  return payerChoices(transfer, stores, atGudang);
}
