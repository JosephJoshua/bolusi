// One search across the places a person may open: each module offers what it can find (servisan,
// customers, sales, items, orders, suppliers) as a source, and the app opens a hit where its record
// lives. The screens only draw the groups; which sources run is the app's choice, by the places shown.
import { useEffect, useRef, useState } from 'react';

import { plainNumber } from '../shared/record-number.js';

/** One thing found: the record it opens (by kind and id) and its lines. */
export interface SearchHit {
  /** The record kind the app opens it by ("repair.ticket", "sales.sale", ...). */
  readonly kind: string;
  readonly id: string;
  /** When the record happened, for places that open by day (Riwayat penjualan). */
  readonly at: number;
  readonly title: string;
  readonly detail: string | null;
  /** The detail's facts one by one, for a place that gives each its own line (a card in chat). */
  readonly facts?: readonly string[] | undefined;
}

/** What one module can find, under its group's name. */
export interface SearchSource {
  readonly key: string;
  readonly title: string;
  readonly find: (text: string) => Promise<readonly SearchHit[]>;
  /** The one record a scanned code names whole, null for a near one: `find` forgives typos. */
  readonly byCode?: ((code: string) => Promise<SearchHit | null>) | undefined;
}

/** What a scanned code names among the sources; null when that is nothing, or more than one. */
export async function hitByCode(
  sources: readonly SearchSource[],
  code: string,
): Promise<SearchHit | null> {
  const found = await Promise.all(
    sources.map((source) => source.byCode?.(code).catch(() => null) ?? null),
  );
  const hits = found.filter((hit) => hit !== null);
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * A search by a record's number, whole or in part ("0012"): `find` gets it as `plainNumber` writes
 * it. Words, and names with a space in them, are never asked of it.
 */
export function byNumber(
  find: (typed: string) => Promise<readonly SearchHit[]>,
): SearchSource['find'] {
  return (text) => {
    const typed = plainNumber(text);
    const number = typed.length >= EVERYWHERE_MIN && /\d/.test(typed) && !/\s/.test(text.trim());
    return number ? find(typed) : Promise.resolve([]);
  };
}

export interface SearchGroup {
  readonly key: string;
  readonly title: string;
  readonly hits: readonly SearchHit[];
}

/** Shorter than this, nothing is searched: one letter matches half the shop. */
export const EVERYWHERE_MIN = 2;
/** How many hits each group shows. */
export const EVERYWHERE_PER_GROUP = 5;
const PAUSE_MS = 250;

export type EverywhereState =
  | { readonly status: 'idle' }
  | { readonly status: 'searching' }
  | { readonly status: 'ready'; readonly groups: readonly SearchGroup[] };

/**
 * Every source searched for `text` once typing pauses. A source that fails (offline, not on this
 * device) leaves its group out rather than failing the rest.
 */
export function useEverywhereSearch(
  sources: readonly SearchSource[],
  text: string,
): EverywhereState {
  const wanted = text.trim();
  const [state, setState] = useState<EverywhereState>({ status: 'idle' });
  // The sources are rebuilt each render; their keys say when the set changed.
  const sourceKey = sources.map((source) => source.key).join(',');
  const current = useRef(sources);
  current.current = sources;
  useEffect(() => {
    if (wanted.length < EVERYWHERE_MIN) {
      setState({ status: 'idle' });
      return;
    }
    let live = true;
    setState({ status: 'searching' });
    const timer = setTimeout(() => {
      const sources = current.current;
      void Promise.allSettled(sources.map((source) => source.find(wanted))).then((results) => {
        if (!live) return;
        const groups = results.flatMap((result, index): SearchGroup[] => {
          const source = sources[index];
          if (source === undefined || result.status !== 'fulfilled') return [];
          const hits = result.value.slice(0, EVERYWHERE_PER_GROUP);
          return hits.length === 0 ? [] : [{ key: source.key, title: source.title, hits }];
        });
        setState({ status: 'ready', groups });
      });
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [wanted, sourceKey]);
  return state;
}
