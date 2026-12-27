// A Kiriman's broken pieces as the phone and the PC show them: what the photo is, and what each of
// the owner's two answers does.
import type { MediaRef } from '@bolusi/schemas';
import { formatDayInText, formatMoney } from '@bolusi/i18n';

import {
  capturedThumbnailRef,
  useThumbnailState,
  type ThumbnailState,
} from '../../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { BROKEN_PAYERS, type BrokenPayer } from './damage.js';
import { brokenLines, storeName, type BrokenPayers, type StoreChoice } from './form.js';
import type { TransferDamageRow, TransferDetailRow } from './queries.js';
import type { TransferLineState } from './state.js';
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

/** What a part's broken pieces come to: at the sender's cost, and at what the receiver pays. */
export interface BrokenWorth {
  readonly cost: number | null;
  readonly price: number | null;
}

export interface PayerChoice {
  readonly value: BrokenPayer;
  readonly label: string;
  readonly hint: string;
}

/** The two answers: which store loses and how much, where known, then where the pieces go. */
export function payerChoices(
  transfer: Pick<TransferDetailRow, 'toStoreId'>,
  stores: readonly StoreChoice[],
  atGudang: boolean,
  { cost, price }: BrokenWorth,
): readonly PayerChoice[] {
  const store = storeName(stores, transfer.toStoreId);
  return BROKEN_PAYERS.map((value) =>
    value === 'sender'
      ? {
          value,
          label: ti('inventory.transfer.broken.here'),
          hint:
            cost === null
              ? ti('inventory.transfer.broken.hereHint', { store })
              : ti('inventory.transfer.broken.hereHintAmount', {
                  store,
                  amount: formatMoney(cost),
                }),
        }
      : {
          value,
          label: store,
          hint:
            price === null
              ? ti('inventory.transfer.broken.thereHint', { store })
              : ti(
                  atGudang
                    ? 'inventory.transfer.broken.thereHintPriced'
                    : 'inventory.transfer.broken.thereHintAmount',
                  { store, amount: formatMoney(price) },
                ),
        },
  );
}

/** The answers for each part of a Kiriman reported broken, by its id. */
export function usePayerChoices(
  transfer: TransferDetailRow,
): (line: Pick<TransferLineState, 'itemId' | 'broken'>) => readonly PayerChoice[] {
  const stores = useStores();
  const atGudang = useAtGudang();
  const sees = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.readCost);
  const prices = useInventoryQuery(
    async (rt) =>
      sees ? (await rt.query('shippingPrices', { transferId: transfer.id })).rows : [],
    `brokenWorth:${transfer.id}:${String(sees)}`,
  );
  // Without them (offline on a device holding no costs) the answers still say which store loses.
  const byItem = new Map(
    prices.status === 'ready' ? prices.data.map((row) => [row.itemId, row]) : [],
  );
  return ({ itemId, broken }) => {
    const row = byItem.get(itemId);
    const times = (each: number | null | undefined): number | null =>
      each == null ? null : each * broken;
    return payerChoices(transfer, stores, atGudang, {
      cost: times(row?.average),
      price: times(row?.price),
    });
  };
}

/** "Toko ini menanggung LCD × 1. Toko Manokwari menanggung Charger × 2.": what is about to stand. */
export function decisionText(
  transfer: TransferDetailRow,
  payers: BrokenPayers,
  stores: readonly StoreChoice[],
): string {
  const said = BROKEN_PAYERS.flatMap((payer) => {
    const lines = brokenLines(transfer).filter((line) => payers[line.itemId] === payer);
    if (lines.length === 0) return [];
    return [
      ti('inventory.transfer.broken.confirmLine', {
        store:
          payer === 'sender'
            ? ti('inventory.transfer.broken.here')
            : storeName(stores, transfer.toStoreId),
        lines: lines
          .map((line) =>
            ti('inventory.transfer.detail.line', { name: line.name, qty: line.broken }),
          )
          .join(', '),
      }),
    ];
  });
  return [...said, ti('inventory.transfer.broken.confirmFinal')].join(' ');
}
