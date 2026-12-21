// "Pesanan dari foto nota" (docs/ai.md): goods bought on the spot come with a nota and no order in
// the app. What AI read off the nota's pages becomes the order's lines here, each nota line matched
// to a part of Barang: the supplier's own words kept from earlier receipts first, else the parts
// list's search, both checked by the same fuzzy match the search boxes use. Each part is taken
// once, by the line that fits it best. Nothing is saved from it: the person checks every line, and
// the order then goes through Terima barang like any other, where counts and prices are checked
// against the same pages.
import { compileQuery, MIN_SCORE, scoreDocument } from '@bolusi/core';
import type { ReadNotaRes } from '@bolusi/schemas';

import type { ItemPack } from '../inventory/item-pack.js';
import { MAX_LINE_QTY, MAX_ORDER_LINES } from './constants.js';
import { notaWord, SURE_MATCH } from './nota-match.js';
import type { DraftLine } from './order-form.js';

/** A part of Barang a nota line may be. */
export interface NotaOrderItem {
  readonly id: string;
  readonly name: string;
  readonly pack: ItemPack | null;
}

/** One line of the nota as the review shows it. */
export interface NotaOrderLine {
  /** Where the line is: its page and its place on that page, as `page.line`, both from 0. */
  readonly key: string;
  readonly page: number;
  /** The nota's line, as written. */
  readonly text: string;
  /** How many the nota says came; 1 when it could not be read. */
  readonly qty: number;
  /** The part it is ordered as; null when none was found or the person left it out. */
  readonly item: NotaOrderItem | null;
  /** Other parts the search offered, best first, to change to. */
  readonly choices: readonly NotaOrderItem[];
  /** How its part was found: the supplier's kept words, the search, or not at all. */
  readonly found: 'words' | 'search' | 'none';
  /** The model could not read the line, or how many, clearly. */
  readonly unclear: boolean;
  /** Wants a look: read unclearly, no part found, or its part only a loose match. */
  readonly check: boolean;
}

/** What matching needs from the device's lists. */
export interface NotaOrderSources {
  /** The supplier's own words for parts, keyed by `notaWord`; empty while no supplier is known. */
  readonly words: ReadonlyMap<string, string>;
  /** A part by id, if it is still on the list. */
  readonly item: (itemId: string) => Promise<NotaOrderItem | null>;
  /** The parts list's search, best first. */
  readonly search: (text: string) => Promise<readonly NotaOrderItem[]>;
}

/** How well a nota line and a name fit: `score` either way round, `both` when each holds the other. */
interface Fit {
  readonly score: number;
  readonly both: number;
}

function fitOf(text: string, name: string): Fit {
  const doc = (one: string) => ({ id: '', text: [one], rank: 0 });
  const line = compileQuery(text);
  const part = compileQuery(name);
  const lineInName = line === null ? 0 : scoreDocument(line, doc(name));
  const nameInLine = part === null ? 0 : scoreDocument(part, doc(text));
  return { score: Math.max(lineInName, nameInLine), both: Math.min(lineInName, nameInLine) };
}

/** Best fit first; of two that fit equally, the one whose words are all there. */
function byFit(a: Fit, b: Fit): number {
  return b.score - a.score || b.both - a.both;
}

/** The nota's lines, page by page, each with the part it most likely is. */
export async function matchNotaOrder(
  pages: readonly ReadNotaRes[],
  sources: NotaOrderSources,
): Promise<NotaOrderLine[]> {
  const read = pages.flatMap((page, at) =>
    page.reading.lines.map((line, index) => ({
      key: `${at}.${index}`,
      page: at,
      text: line.text,
      qty: Math.min(MAX_LINE_QTY, line.qty ?? 1),
      unclear: !line.sure || line.qty === null,
    })),
  );
  // What each line could be, scored, before any part is given out.
  const offers = await Promise.all(
    read.map(async (line) => {
      const kept = sources.words.get(notaWord(line.text));
      const known = kept === undefined ? null : await sources.item(kept);
      if (known !== null) return { known, found: [] as (Fit & { item: NotaOrderItem })[] };
      const found = (await sources.search(line.text))
        .map((item) => ({ item, ...fitOf(line.text, item.name) }))
        .filter((one) => one.score >= MIN_SCORE)
        .sort(byFit);
      return { known: null, found };
    }),
  );
  // Each part once: the supplier's words outright, then the best-scoring lines first.
  const taken = new Map<string, number>();
  offers.forEach((offer, l) => {
    if (offer.known !== null && !taken.has(offer.known.id)) taken.set(offer.known.id, l);
  });
  const pairs = offers
    .flatMap((offer, l) => offer.found.map((one) => ({ l, ...one })))
    .sort((a, b) => byFit(a, b) || a.l - b.l);
  const picked = new Map<number, Fit & { item: NotaOrderItem }>();
  for (const pair of pairs) {
    if (offers[pair.l]!.known !== null || picked.has(pair.l) || taken.has(pair.item.id)) continue;
    taken.set(pair.item.id, pair.l);
    picked.set(pair.l, pair);
  }
  return read.map((line, l) => {
    const offer = offers[l]!;
    const byWords = offer.known !== null && taken.get(offer.known.id) === l ? offer.known : null;
    const bySearch = picked.get(l) ?? null;
    const item = byWords ?? bySearch?.item ?? null;
    return {
      key: line.key,
      page: line.page,
      text: line.text,
      qty: line.qty,
      item,
      choices: offer.found.map((one) => one.item).filter((one) => one.id !== item?.id),
      found: byWords !== null ? 'words' : bySearch !== null ? 'search' : 'none',
      unclear: line.unclear,
      check: line.unclear || item === null || (bySearch !== null && bySearch.score < SURE_MATCH),
    };
  });
}

/** The person changes a line's part, or leaves the line out (null); it is no longer to check. */
export function chooseNotaOrderItem(
  lines: readonly NotaOrderLine[],
  key: string,
  item: NotaOrderItem | null,
): NotaOrderLine[] {
  return lines.map((line) => {
    if (line.key === key) return { ...line, item, check: false };
    // The part moved here: the line that had it is left to pick again.
    if (item !== null && line.item?.id === item.id) return { ...line, item: null, check: true };
    return line;
  });
}

/** The order's lines from the reviewed nota: each part once, in the nota's order, in pieces. */
export function notaOrderLines(lines: readonly NotaOrderLine[]): DraftLine[] {
  const draft: DraftLine[] = [];
  for (const line of lines) {
    if (line.item === null || draft.length >= MAX_ORDER_LINES) continue;
    if (draft.some((one) => one.itemId === line.item!.id)) continue;
    draft.push({
      itemId: line.item.id,
      name: line.item.name,
      qty: line.qty,
      // The nota counts what came; Terima barang reads packs off it when it prints them.
      pack: line.item.pack,
      inPacks: false,
    });
  }
  return draft;
}

/** The supplier the nota names, when one on the list clearly is it. */
export function notaSupplier<T extends { readonly id: string; readonly name: string }>(
  pages: readonly ReadNotaRes[],
  suppliers: readonly T[],
): T | null {
  const printed = pages.map((page) => page.reading.supplier).find((name) => name != null);
  if (printed == null) return null;
  const scored = suppliers
    .map((supplier) => ({ supplier, ...fitOf(printed, supplier.name) }))
    .filter((one) => one.score >= SURE_MATCH)
    .sort(byFit);
  // Two suppliers that fit equally well are not a clear match.
  if (scored.length === 0 || (scored.length > 1 && byFit(scored[0]!, scored[1]!) === 0)) {
    return null;
  }
  return scored[0]!.supplier;
}
