// Stok di toko lain on a part, on the phone and the PC (elsewhere.ts): read live each time the part
// opens, with what to say when the server cannot be asked, and the Minta barang it starts. The
// screens only draw it.
import { useEffect, useState } from 'react';

import { INVENTORY_PERMISSION } from './constants.js';
import { otherStoresStock, type StoreStock } from './elsewhere.js';
import { ti } from './i18n.js';
import { stockText } from './labels.js';
import type { ItemRow } from './queries.js';
import { useInventoryRuntime } from './runtime.js';
import { EMPTY_SEND, gudangsOf, sendRusakDraft, type SendDraft } from './transfers/form.js';
import { useStores } from './transfers/stores.js';
import { useWaitedItem } from './waited-item.js';

/**
 * What a part's page starts: a Minta barang asking that store for one of the part, or a Kirim barang
 * rusak sending what it has in Rusak back to a Gudang.
 */
export type StockAsk = SendDraft;

/** Sends a part's broken pieces back to a Gudang; null with none here, no Gudang, or no right to. */
export function useSendRusak(): (part: Pick<ItemRow, 'id' | 'name' | 'rusak'>) => StockAsk | null {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const may = runtime.hasPermission(INVENTORY_PERMISSION.transfer) && gudangsOf(stores).length > 0;
  return (part) => (may && part.rusak > 0 ? sendRusakDraft(part, stores) : null);
}

export type ElsewhereState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly stores: readonly StoreStock[] }
  | { readonly kind: 'offline' | 'unavailable' };

export interface StockElsewhere {
  /** False where the device cannot ask (no server) or for a Jasa: the section is left out. */
  readonly shown: boolean;
  readonly state: ElsewhereState;
  /** The line under the heading when there is no store to list, or null. */
  readonly empty: string | null;
  readonly retry: () => void;
  /** Whether this person may ask a store for parts. */
  readonly asks: boolean;
  readonly label: (store: StoreStock) => string;
  readonly value: (store: StoreStock) => string;
  /** The Minta barang draft asking that store for one of the part. */
  readonly askOf: (store: StoreStock) => StockAsk;
}

export function useStockElsewhere(part: {
  readonly id: string;
  readonly name: string;
  readonly onHand: number;
  readonly service: boolean;
}): StockElsewhere {
  const runtime = useInventoryRuntime();
  // A Jasa keeps no stock anywhere: nothing to read, and the section is left out.
  const read = part.service ? undefined : runtime.stockElsewhere;
  const [state, setState] = useState<ElsewhereState>({ kind: 'loading' });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (read === undefined) return;
    let live = true;
    setState({ kind: 'loading' });
    void read([part.id])
      .then((outcome) => {
        if (!live) return;
        setState(
          outcome.kind === 'listed'
            ? { kind: 'listed', stores: otherStoresStock(outcome.res, part.id) }
            : { kind: outcome.kind === 'offline' ? 'offline' : 'unavailable' },
        );
      })
      .catch(() => {
        if (live) setState({ kind: 'unavailable' });
      });
    return () => {
      live = false;
    };
  }, [read, part.id, nonce]);
  return {
    shown: read !== undefined,
    state,
    empty: emptyLine(state),
    retry: () => setNonce((n) => n + 1),
    asks: runtime.hasPermission(INVENTORY_PERMISSION.transfer),
    label: (store) =>
      store.warehouse ? ti('inventory.elsewhere.warehouse', { store: store.name }) : store.name,
    value: (store) => stockText(store.onHand),
    askOf: (store) => ({
      ...EMPTY_SEND,
      toStoreId: store.storeId,
      lines: [{ itemId: part.id, name: part.name, onHand: part.onHand, qty: 1 }],
    }),
  };
}

/**
 * What archiving an item asks, a line each: how many pieces are still in stock, here and in the other stores this
 * device can read, and how many servisan and bookings here wait for it, so nobody takes an item off the list
 * without knowing it is on a shelf or spoken for.
 */
export function useArchiveMessage(
  part: ArchivePart | undefined,
  /** The question is on screen: only then are the other stores read. */
  asking: boolean,
): readonly string[] {
  const elsewhere = useStockElsewhere(asking && part !== undefined ? part : NOTHING_ASKED);
  const here = part === undefined ? 0 : part.onHand + part.rusak;
  const waiting = useWaitedItem(part?.id ?? '')?.lines.length ?? 0;
  const stores = [
    ...(here > 0 ? [ti('inventory.archive.here', { count: here })] : []),
    ...(elsewhere.state.kind === 'listed'
      ? elsewhere.state.stores.map((store) =>
          ti('inventory.archive.there', { count: store.onHand, store: store.name }),
        )
      : []),
  ];
  return [
    ...(waiting === 0 ? [] : [ti('inventory.archive.waited', { count: waiting })]),
    ...(stores.length === 0 ? [] : [ti('inventory.archive.stock', { stores: stores.join(', ') })]),
    ...(elsewhere.shown &&
    (elsewhere.state.kind === 'offline' || elsewhere.state.kind === 'unavailable')
      ? [ti('inventory.archive.unread')]
      : []),
    ti('inventory.archive.message'),
  ];
}

interface ArchivePart {
  readonly id: string;
  readonly name: string;
  readonly onHand: number;
  readonly rusak: number;
  readonly service: boolean;
}

/** Nothing is read for a part that keeps no stock. */
const NOTHING_ASKED: ArchivePart = { id: '', name: '', onHand: 0, rusak: 0, service: true };

/** The same for several items at once: how many of them still have stock in this store. */
export function archiveManyMessage(
  items: readonly { readonly onHand: number; readonly rusak: number }[],
): string {
  const held = items.map((item) => item.onHand + item.rusak).filter((pieces) => pieces > 0);
  const base = ti('inventory.archive.message');
  return held.length === 0
    ? base
    : `${ti('inventory.archive.many', {
        count: held.length,
        pieces: held.reduce((sum, pieces) => sum + pieces, 0),
      })} ${base}`;
}

function emptyLine(state: ElsewhereState): string | null {
  switch (state.kind) {
    case 'loading':
      return ti('inventory.elsewhere.loading');
    case 'offline':
      return ti('inventory.elsewhere.offline');
    case 'unavailable':
      return ti('inventory.elsewhere.unavailable');
    case 'listed':
      return state.stores.length === 0 ? ti('inventory.elsewhere.none') : null;
  }
}
