// "Paket" in Pengaturan, the same on the phone and the PC: a few items sold together at one price,
// for the whole business. The main owner sets them, beside the sell prices. The form's rules and its
// save live here; each app only draws them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { MAX_SALE_QTY, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import { MAX_PAKET_ITEMS, MAX_PAKET_NAME } from './paket.js';
import type { CartPick } from './order-match.js';
import type { CategoryPrice, PaketRow, PriceCategoryRow } from './queries.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** Whether this person sets the business's pakets (the main owner, who sets the sell prices). */
export function managesPakets(runtime: Pick<SalesRuntime, 'hasPermission'>): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setPrices);
}

/** "Tempered glass 9D ×2 · Softcase": a paket's items in one line, a count only above one. */
export function paketItemsText(
  items: readonly { readonly name: string; readonly qty: number }[],
): string {
  return items
    .map((item) =>
      item.qty === 1
        ? item.name
        : tsales('sales.paket.times', { name: item.name, count: item.qty }),
    )
    .join(' · ');
}

export interface PaketList {
  readonly query: QueryState<readonly PaketRow[]>;
  /** On the list now, by name. */
  readonly active: readonly PaketRow[];
  /** Taken off the list, by name. */
  readonly archived: readonly PaketRow[];
}

export function usePaketList(retry = 0): PaketList {
  const query = useSalesQuery(
    async (rt) => (await rt.query('pakets', { withArchived: true })).rows as readonly PaketRow[],
    `paketSettings:${String(retry)}`,
  );
  const rows = query.status === 'ready' ? query.data : [];
  return {
    query,
    active: rows.filter((row) => !row.archived),
    archived: rows.filter((row) => row.archived),
  };
}

/** One item in the paket being set, with what it sells for alone at Umum. */
export interface PaketFormItem {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  /** Null while read, or when it has no Umum price. */
  readonly price: number | null;
}

export interface PaketForm {
  /** Null for a new paket. */
  readonly paketId: string | null;
  readonly archived: boolean;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly items: readonly PaketFormItem[];
  /** One more of a picked item, or the item in the paket. */
  readonly addItem: (pick: CartPick) => void;
  readonly setQty: (itemId: string, qty: number) => void;
  readonly removeItem: (itemId: string) => void;
  /** No more different items fit. */
  readonly full: boolean;
  readonly price: number | null;
  readonly setPrice: (price: number | null) => void;
  /** The items alone at Umum; null while read or when one has no Umum price. */
  readonly normal: number | null;
  /** "Harga satuan Rp 45.000 · hemat Rp 10.000", or why the price does not work. */
  readonly priceLine: { readonly text: string; readonly tone: 'muted' | 'warning' } | null;
  /** The price takes more than half off its items: said beside the field and asked again on save. */
  readonly steep: string | null;
  /** The ask before a steep price is saved. */
  readonly confirming: { readonly title: string; readonly message: string } | null;
  readonly confirm: () => void;
  readonly keep: () => void;
  readonly nameError: string | null;
  readonly itemsError: string | null;
  readonly priceError: string | null;
  readonly dirty: boolean;
  readonly canSave: boolean;
  readonly runner: ActionRunner;
  /** Saves it; `onDone` with the note to show. */
  readonly save: (onDone: (notice: string) => void) => void;
  /** Takes it off the list, or puts it back; `onDone` with the note to show. */
  readonly setArchived: (archived: boolean, onDone: (notice: string) => void) => void;
}

/** The form for `paket`, or a new one when null. */
export function usePaketForm(paket: PaketRow | null): PaketForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [name, setName] = useState(paket?.name ?? '');
  const [items, setItems] = useState<readonly Omit<PaketFormItem, 'price'>[]>(
    paket?.items.map(({ itemId, name: itemName, qty }) => ({ itemId, name: itemName, qty })) ?? [],
  );
  const [price, setPrice] = useState<number | null>(paket?.price ?? null);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<((notice: string) => void) | null>(null);

  const umum = useSalesQuery(
    async (rt) =>
      ((await rt.query('priceCategories', {})).rows as readonly PriceCategoryRow[]).find(
        (row) => row.isUmum,
      )?.id ?? null,
    'paketUmum',
  );
  const ids = items.map((item) => item.itemId);
  const prices = useSalesQuery(
    async (rt) =>
      ids.length === 0
        ? new Map<string, readonly CategoryPrice[]>()
        : new Map(
            (await rt.query('itemPrices', { itemIds: ids })).rows.map(
              (row: { itemId: string; prices: readonly CategoryPrice[] }) => [
                row.itemId,
                row.prices,
              ],
            ),
          ),
    `paketPrices:${[...ids].sort().join(',')}`,
  );
  const umumId = umum.status === 'ready' ? umum.data : null;
  const read = prices.status === 'ready' && umumId !== null ? prices.data : null;
  const priced: readonly PaketFormItem[] = items.map((item) => ({
    ...item,
    price: read?.get(item.itemId)?.find((one) => one.categoryId === umumId)?.price ?? null,
  }));
  const pricesKnown = read !== null && ids.every((id) => read.has(id));
  const normal =
    pricesKnown && priced.every((item) => item.price !== null)
      ? priced.reduce((sum, item) => sum + (item.price ?? 0) * item.qty, 0)
      : null;

  const pieces = items.reduce((sum, item) => sum + item.qty, 0);
  const trimmed = name.trim();
  const nameError = trimmed === '' ? tsales('sales.pakets.nameMissing') : null;
  const itemsError = pieces < 2 ? tsales('sales.pakets.needItems') : null;
  const priceError =
    price === null || price <= 0
      ? tsales('sales.pakets.priceMissing')
      : normal !== null && price >= normal
        ? tsales('sales.pakets.tooHigh', { amount: formatMoney(normal) })
        : null;
  // More than half off the items alone: likely a typo (Rp 1.000 for Rp 700.000), so it is said
  // in the warning colour and asked again before it is saved.
  const steep =
    priceError === null && normal !== null && price !== null && (normal - price) * 2 > normal
      ? tsales('sales.pakets.steep', {
          normal: formatMoney(normal),
          // Floored: Rp 1.000 for Rp 650.000 is 99% off, never "100%".
          percent: Math.floor(((normal - price) / normal) * 100),
        })
      : null;
  const unpriced = pricesKnown ? priced.find((item) => item.price === null) : undefined;
  const priceLine =
    steep !== null
      ? null
      : unpriced !== undefined
        ? {
            text: tsales('sales.pakets.noPrice', { name: unpriced.name }),
            tone: 'warning' as const,
          }
        : normal === null || items.length === 0
          ? null
          : price !== null && price > 0 && price < normal
            ? {
                text: tsales('sales.pakets.saving', {
                  normal: formatMoney(normal),
                  saving: formatMoney(normal - price),
                }),
                tone: 'muted' as const,
              }
            : {
                text: tsales('sales.pakets.normal', { normal: formatMoney(normal) }),
                tone: 'muted' as const,
              };

  const sameItems =
    paket !== null &&
    paket.items.length === items.length &&
    paket.items.every((one, at) => items[at]?.itemId === one.itemId && items[at]?.qty === one.qty);
  const dirty =
    paket === null
      ? trimmed !== '' || items.length > 0 || price !== null
      : trimmed !== paket.name || !sameItems || price !== paket.price;
  const valid = nameError === null && itemsError === null && priceError === null;
  const saveNow = (onDone: (notice: string) => void): void => {
    send(
      { name: trimmed, items, price: price ?? 0, archived: paket?.archived ?? false },
      tsales('sales.pakets.saved'),
      onDone,
    );
  };

  const send = (
    set: {
      readonly name: string;
      readonly items: readonly { readonly itemId: string; readonly qty: number }[];
      readonly price: number;
      readonly archived: boolean;
    },
    notice: string,
    onDone: (notice: string) => void,
  ): void => {
    void runner.run(async () => {
      await runtime.run('setPaket', {
        paketId: paket?.id ?? null,
        name: set.name.slice(0, MAX_PAKET_NAME),
        items: set.items.map(({ itemId, qty }) => ({ itemId, qty })),
        price: set.price,
        archived: set.archived,
      });
      onDone(notice);
    });
  };

  return {
    paketId: paket?.id ?? null,
    archived: paket?.archived ?? false,
    name,
    setName,
    items: priced,
    addItem: (pick) =>
      setItems((all) => {
        const found = all.find((item) => item.itemId === pick.itemId);
        if (found !== undefined) {
          return all.map((item) =>
            item === found ? { ...item, qty: Math.min(MAX_SALE_QTY, item.qty + 1) } : item,
          );
        }
        if (all.length >= MAX_PAKET_ITEMS) return all;
        return [...all, { itemId: pick.itemId, name: pick.name, qty: 1 }];
      }),
    setQty: (itemId, qty) =>
      setItems((all) =>
        all.map((item) =>
          item.itemId === itemId
            ? { ...item, qty: Math.max(1, Math.min(MAX_SALE_QTY, qty)) }
            : item,
        ),
      ),
    removeItem: (itemId) => setItems((all) => all.filter((item) => item.itemId !== itemId)),
    full: items.length >= MAX_PAKET_ITEMS,
    price,
    setPrice,
    normal,
    priceLine,
    steep,
    confirming:
      asking === null || price === null || normal === null
        ? null
        : {
            title: tsales('sales.pakets.steepTitle', { price: formatMoney(price) }),
            message: tsales('sales.pakets.steepMessage', {
              normal: formatMoney(normal),
              saving: formatMoney(normal - price),
            }),
          },
    confirm: () => {
      if (asking === null) return;
      setAsking(null);
      saveNow(asking);
    },
    keep: () => setAsking(null),
    // Said once a save was tried, so a new form does not open in red.
    nameError: tried ? nameError : null,
    itemsError: tried ? itemsError : null,
    priceError: tried || (price !== null && normal !== null) ? priceError : null,
    dirty,
    canSave: dirty && !runner.busy,
    runner,
    save: (onDone) => {
      setTried(true);
      if (!valid) return;
      if (steep !== null) {
        setAsking(() => onDone);
        return;
      }
      saveNow(onDone);
    },
    setArchived: (archived, onDone) => {
      if (paket === null) return;
      // As it was saved: an edit not saved is not taken off or put back with it.
      send(
        { name: paket.name, items: paket.items, price: paket.price, archived },
        tsales(archived ? 'sales.pakets.archivedNote' : 'sales.pakets.restoredNote'),
        onDone,
      );
    },
  };
}
