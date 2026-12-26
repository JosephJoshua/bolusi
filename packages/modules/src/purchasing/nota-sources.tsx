// The device's own lists a supplier's nota line is matched against when no order says what it may
// be: the supplier's kept words, and the parts list's search (nota-order.ts). Shared by "Isi dari
// foto nota" on Pesanan baru and by Terima barang, for a line that was never ordered.
import { useCallback, useEffect, useMemo, useState } from 'react';

import { itemOwnership, ownershipAllows } from '../inventory/ownership-machine.js';
import { OWN_GOODS, type ItemRow } from '../inventory/queries.js';
import { useInventoryRuntime } from '../inventory/runtime.js';
import { MAX_ORDER_LINES } from './constants.js';
import { notaWord } from './nota-match.js';
import { plainItems, type NotaOrderItem, type NotaOrderSources } from './nota-order.js';
import { usePurchasingRuntime } from './runtime.js';

/** Parts the search offers for a nota line; the best is taken, the rest are there to change to. */
const NOTA_SEARCH_LIMIT = 8;

const ofRow = (row: ItemRow): NotaOrderItem => ({ id: row.id, name: row.name, pack: row.pack });

/** Parts to change a nota line to, as the person types: the parts list's own search. */
export function useNotaPartSearch(): (typed: string) => Promise<readonly NotaOrderItem[]> {
  const inventory = useInventoryRuntime();
  return useCallback(
    async (typed: string) =>
      typed.trim() === ''
        ? []
        : (
            await inventory.query('listItems', {
              text: typed,
              filter: 'active',
              stockOnly: true,
              // Titip jual is never ordered: its supplier leaves it at the store.
              owner: OWN_GOODS,
              limit: NOTA_SEARCH_LIMIT,
            })
          ).rows.map(ofRow),
    [inventory],
  );
}

/** What matching these nota lines needs; `supplierId` null while no supplier is known. */
export function useNotaSources(): (
  supplierId: string | null,
  texts: readonly string[],
) => Promise<NotaOrderSources> {
  const runtime = usePurchasingRuntime();
  const inventory = useInventoryRuntime();
  const search = useNotaPartSearch();
  return useCallback(
    async (supplierId, texts) => {
      const asked = [...new Set(texts.map(notaWord).filter((word) => word !== ''))];
      const words =
        supplierId === null
          ? []
          : (
              await runtime.query('supplierWords', {
                supplierId,
                words: asked.slice(0, MAX_ORDER_LINES),
              })
            ).rows;
      return {
        words: new Map(words.map((row) => [row.word, row.itemId])),
        item: async (itemId) => {
          const row = (await inventory.query('getItem', { itemId })).rows[0];
          return row === undefined || row.archived || !ownershipAllows(itemOwnership(row), 'buy')
            ? null
            : ofRow(row);
        },
        search,
      };
    },
    [runtime, inventory, search],
  );
}

const NO_ITEMS: ReadonlyMap<string, NotaOrderItem> = new Map();

/** The one part of the list each of these nota lines plainly is, by the line's words. */
export function usePlainItems(
  supplierId: string,
  texts: readonly string[],
): ReadonlyMap<string, NotaOrderItem> {
  const sources = useNotaSources();
  const [found, setFound] = useState(NO_ITEMS);
  const key = JSON.stringify([...new Set(texts)].sort());
  const asked = useMemo(() => JSON.parse(key) as readonly string[], [key]);
  useEffect(() => {
    if (asked.length === 0) return;
    let live = true;
    void sources(supplierId, asked)
      .then((from) => plainItems(asked, from))
      .then(
        (items) => {
          if (live) setFound(items);
        },
        // Not found out: the person picks the part.
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [asked, sources, supplierId]);
  return found;
}
