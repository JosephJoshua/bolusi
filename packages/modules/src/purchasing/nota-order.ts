// "Pesanan dari foto nota" (docs/ai.md): goods bought on the spot come with a nota and no order in
// the app. What AI read off the nota's pages becomes the order's lines here, each nota line matched
// to a part of Barang: the supplier's own words kept from earlier receipts first, else the parts
// list's search, both held to the shared rule for two names being the same goods (nota-match.ts).
// Lines that are plainly one part add up. Nothing is saved from it: the person checks every line,
// and the order then goes through Terima barang like any other, where counts and prices are checked
// against the same pages.
import { compileQuery, goodsRanker, scoreDocument } from '@bolusi/core';
import type { ReadNotaRes } from '@bolusi/schemas';

import type { ItemPack } from '../inventory/item-pack.js';
import { MAX_LINE_QTY, MAX_ORDER_LINES } from './constants.js';
import {
  countsInPacks,
  notaWord,
  offersOfWord,
  partOffers,
  rankedParts,
  repeatedPages,
  withoutPacks,
  repeatsPage,
  shareParts,
  type PartOffer,
} from './nota-match.js';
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
  /** Where it sits down its page, 0 at the top and 1 at the bottom, when the model said. */
  readonly top: number | null;
  /** The nota's line, as written. */
  readonly text: string;
  /** How many the nota says came; 1 when it could not be read. */
  readonly qty: number;
  /** A piece's price as printed, to tell a line read twice. */
  readonly unitRp: number | null;
  /** The part it is ordered as; null when none was found or the person left it out. */
  readonly item: NotaOrderItem | null;
  /** Other parts the search offered, best first, to change to. */
  readonly choices: readonly NotaOrderItem[];
  /** How its part was found: the supplier's kept words, the search, or not at all. */
  readonly found: 'words' | 'search' | 'none';
  /** The model could not read the line, or how many, clearly. */
  readonly unclear: boolean;
  /** Its part is only the likeliest, not plainly it nor picked by a person. */
  readonly loose: boolean;
  /** It counts in packs (lusin, dus): how many pieces that is, is the person's to say. */
  readonly packs: boolean;
  /** Its whole page repeats another, which is said of the page and not of each line. */
  readonly pageRepeats: boolean;
  /** Its part's lines say the same on two pages: said on the first of them. */
  readonly repeats: boolean;
  /** A person picked its part while it was marked so: both lines did come. */
  readonly bothCame: boolean;
  /** Wants a look: said twice, read unclearly, counted in packs, no part found, or its part only a guess. */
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

/** The nota's lines, page by page, each with the part it most likely is. */
export async function matchNotaOrder(
  pages: readonly ReadNotaRes[],
  sources: NotaOrderSources,
): Promise<NotaOrderLine[]> {
  const repeated = new Set(repeatedPages(pages).map(({ page }) => page));
  const read = pages.flatMap((page, at) =>
    page.reading.lines.map((line, index) => ({
      key: `${at}.${index}`,
      page: at,
      top: line.top == null ? null : line.top / 1000,
      text: line.text,
      qty: Math.min(MAX_LINE_QTY, line.qty ?? 1),
      unit: line.unit ?? null,
      unitRp: line.unitRp,
      unclear: !line.sure || line.qty === null,
      pageRepeats: repeated.has(at),
    })),
  );
  // What each line could be, before any part is given out.
  const offers = await Promise.all(read.map((line) => offersFor(line.text, sources)));
  const picked = shareParts(read.map((line, at) => ({ text: line.text, ...offers[at]! })));
  const lines = read.map((line, at) => {
    const { found, known } = offers[at]!;
    const offer = picked[at] ?? null;
    const item = found.find((one) => one.id === offer?.id) ?? null;
    const packs = countsInPacks(line, item?.name ?? null);
    const loose = offer !== null && !offer.sure;
    return {
      ...line,
      item,
      choices: found.filter((one) => one.id !== item?.id),
      found:
        item === null
          ? ('none' as const)
          : offer!.sure && item.id === known
            ? ('words' as const)
            : ('search' as const),
      repeats: false,
      bothCame: false,
      loose,
      packs,
      check: line.unclear || packs || item === null || loose,
    };
  });
  return markRepeats(lines);
}

/** The one part each line's words plainly are, by those words; a guess, or none, is left out. */
export async function plainItems(
  texts: readonly string[],
  sources: NotaOrderSources,
): Promise<ReadonlyMap<string, NotaOrderItem>> {
  const found = await Promise.all(
    texts.map(async (text) => {
      const { offers, found } = await offersFor(text, sources);
      const [best] = offers;
      const item = best?.sure === true ? found.find((one) => one.id === best.id) : undefined;
      return item === undefined ? null : ([text, item] as const);
    }),
  );
  return new Map(found.filter((one) => one !== null));
}

/** Marks the first line of each part whose lines say the same on two pages, until it is settled. */
function markRepeats(lines: readonly NotaOrderLine[]): NotaOrderLine[] {
  return lines.map((line) => {
    if (line.item === null) return line.repeats ? { ...line, repeats: false } : line;
    const same = lines.filter((one) => one.item?.id === line.item!.id);
    const repeats =
      same[0] === line && !line.bothCame && repeatsPage(same.filter((one) => !one.pageRepeats));
    // One no longer said twice is left as it was read.
    const check = repeats || (line.repeats ? line.unclear || line.packs || line.loose : line.check);
    return repeats !== line.repeats || check !== line.check ? { ...line, repeats, check } : line;
  });
}

/** What the search finds for a line; a pack's own words ("1 lusin") are no part of what it is. */
async function searchedFor(
  text: string,
  sources: NotaOrderSources,
): Promise<readonly NotaOrderItem[]> {
  const found = await sources.search(text);
  const bare = withoutPacks(text);
  return found.length > 0 || bare === '' || bare === text ? found : sources.search(bare);
}

/** The parts one line may be: `found` is what the search and the supplier's words gave, best first. */
async function offersFor(
  text: string,
  sources: NotaOrderSources,
): Promise<{
  readonly offers: readonly PartOffer[];
  readonly found: readonly NotaOrderItem[];
  readonly known: string | null;
}> {
  const word = notaWord(text);
  const kept = word === '' ? undefined : sources.words.get(word);
  const [known, searched] = await Promise.all([
    kept === undefined ? null : sources.item(kept),
    searchedFor(text, sources),
  ]);
  const found =
    known === null ? searched : [known, ...searched.filter((one) => one.id !== known.id)];
  const rank = goodsRanker(found);
  const offers =
    known === null
      ? partOffers(rankedParts(rank, text))
      : offersOfWord(text, known.id, known.name, rank);
  return { offers, found, known: known?.id ?? null };
}

/**
 * The person changes a line's part, or leaves the line out (null); it is no longer to check. A line
 * the part was only guessed for is left to pick again; one that is plainly it stays and adds up.
 * `bothCame` is whether the line was marked as said on two pages when they picked, which settles it.
 */
export function chooseNotaOrderItem(
  lines: readonly NotaOrderLine[],
  key: string,
  item: NotaOrderItem | null,
  bothCame = lines.some((line) => line.key === key && line.repeats),
): NotaOrderLine[] {
  const chosen = lines.map((line) => {
    if (line.key === key) {
      return { ...line, item, loose: false, repeats: false, bothCame, check: false };
    }
    if (item !== null && line.item?.id === item.id && line.loose) {
      return { ...line, item: null, loose: false, check: true };
    }
    return line;
  });
  return markRepeats(chosen);
}

/** The order's lines from the reviewed nota: each part once, in the nota's order, in pieces. */
export function notaOrderLines(lines: readonly NotaOrderLine[]): DraftLine[] {
  const draft: DraftLine[] = [];
  for (const line of lines) {
    if (line.item === null) continue;
    const at = draft.findIndex((one) => one.itemId === line.item!.id);
    if (at >= 0) {
      const had = draft[at]!;
      draft[at] = { ...had, qty: Math.min(MAX_LINE_QTY, had.qty + line.qty) };
    } else if (draft.length < MAX_ORDER_LINES) {
      draft.push({
        itemId: line.item.id,
        name: line.item.name,
        qty: line.qty,
        // The nota counts what came; Terima barang reads packs off it when it prints them.
        pack: line.item.pack,
        inPacks: false,
      });
    }
  }
  return draft;
}

/** A supplier's name this close to the printed one is it. */
const SURE_SUPPLIER = 0.75;

/** How well a printed name and a kept one fit: `score` either way round, `both` when each holds the other. */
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

/** The supplier the nota names, when one on the list clearly is it. */
export function notaSupplier<T extends { readonly id: string; readonly name: string }>(
  pages: readonly ReadNotaRes[],
  suppliers: readonly T[],
): T | null {
  const printed = pages.map((page) => page.reading.supplier).find((name) => name != null);
  if (printed == null) return null;
  const scored = suppliers
    .map((supplier) => ({ supplier, ...fitOf(printed, supplier.name) }))
    .filter((one) => one.score >= SURE_SUPPLIER)
    .sort(byFit);
  // Two suppliers that fit equally well are not a clear match.
  if (scored.length === 0 || (scored.length > 1 && byFit(scored[0]!, scored[1]!) === 0)) {
    return null;
  }
  return scored[0]!.supplier;
}
