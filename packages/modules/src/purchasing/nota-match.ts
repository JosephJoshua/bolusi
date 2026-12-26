// Matching what AI read off a supplier's nota to the parts on the order being received (docs/ai.md).
// The model only copies the nota; which part each line is, is decided here, by the shared rule for
// two names being the same goods (core search/goods.ts): alike as the search boxes see it, with
// every model number and grade agreeing. Lines that are plainly one part add up on it. Nothing is
// saved from it: it fills the receive form, and every line it is not sure of is marked for the
// person to look at.
import { goodsRanker, likeliestGoods, namesOtherGoods, type GoodsCandidate } from '@bolusi/core';
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';

import type { OrderLineRow } from './queries.js';

/** The longest nota line kept as a supplier's word for a part, as the reading allows. */
export const MAX_NOTA_WORD = 200;

/** A nota line folded so the same words match however they were spaced or cased. */
export function foldNota(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The key a supplier's words are kept and looked up by; empty for a line without a letter or a
 * digit ("?" stands for words nobody could read), which is no word for anything.
 */
export function notaWord(text: string): string {
  const word = foldNota(text);
  return /[\p{L}\p{N}]/u.test(word) ? word : '';
}

/**
 * Whether lines from different pages say the same: a page photographed twice, or one fold over
 * another, counts its goods twice.
 */
export function repeatsPage(
  lines: readonly {
    readonly page: number;
    readonly text: string;
    readonly qty: number | null;
    readonly unitRp: number | null;
  }[],
): boolean {
  const said = new Map<string, number>();
  return lines.some((line) => {
    const { page } = line;
    const key = saidKey(line);
    if (key === null) return false;
    const first = said.get(key);
    if (first === undefined) said.set(key, page);
    return first !== undefined && first !== page;
  });
}

/** What a line says, its words, count and price, to tell it said again; null when nobody could read it. */
function saidKey({
  text,
  qty,
  unitRp,
}: {
  readonly text: string;
  readonly qty: number | null;
  readonly unitRp: number | null;
}): string | null {
  // Two photos of one line are seldom spaced or dotted the same.
  const words = notaWord(text).replace(/[^\p{L}\p{N}]/gu, '');
  return words === '' ? null : `${words}|${String(qty)}|${String(unitRp)}`;
}

/** A page that says what another says; both from 0. */
export interface RepeatedPage {
  readonly page: number;
  readonly of: number;
}

/**
 * The pages most of whose lines another page says too, each with that page. Of two, the one with
 * fewer lines read is the repeat, and the later one when they have as many.
 */
export function repeatedPages(pages: readonly (ReadNotaRes | null)[]): readonly RepeatedPage[] {
  const said = pages.map((read) =>
    (read?.reading.lines ?? []).flatMap((line) => {
      const key = saidKey({ ...line, unitRp: unitOf(line) });
      return key === null ? [] : [key];
    }),
  );
  const found = new Map<number, number>();
  for (let later = 1; later < said.length; later += 1) {
    for (let first = 0; first < later; first += 1) {
      if (found.has(first) || found.has(later)) continue;
      const [a, b] = [said[first]!, said[later]!];
      const left = [...a];
      const same = b.filter((key) => {
        const at = left.indexOf(key);
        if (at >= 0) left.splice(at, 1);
        return at >= 0;
      }).length;
      if (same * 2 <= Math.min(a.length, b.length)) continue;
      if (a.length < b.length) found.set(first, later);
      else found.set(later, first);
    }
  }
  return [...found].map(([page, of]) => ({ page, of })).sort((a, b) => a.page - b.page);
}

/** Words for a pack of several pieces: the count beside one may not be a count of pieces. */
const PACK_WORDS =
  /(?<![\p{L}\d])(?:lusin|lsn|dozen|pak|pack|pck|dus|box|boks|kotak|kodi|karton|bal|renceng|isi)(?!\p{L})/giu;

/** A pack and its number, as "2 lusin" or "isi 10". */
const PACK_COUNT = new RegExp(String.raw`(?:\d+\s*)?${PACK_WORDS.source}(?:\s*\d+)?`, 'giu');

/** Units that count single pieces; any other ("lsn", "roll") may hold several. */
const PIECES = /^(?:pcs?|pieces?|buah|bh|biji|bj|unit|ea|each)\.?$/i;

/**
 * Whether a line counts in packs: by the unit beside its count, or by words beyond what its part's
 * own name says ("Box HP").
 */
export function countsInPacks(
  { text, unit }: { readonly text: string; readonly unit?: string | null | undefined },
  partName: string | null,
): boolean {
  if (unit != null && !PIECES.test(unit.trim())) return true;
  const own = (partName ?? '').toLowerCase();
  return (text.match(PACK_WORDS) ?? []).some((word) => !own.includes(word.toLowerCase()));
}

/** One page's reading, with the photo it was read from. */
export interface NotaPageRead extends ReadNotaRes {
  readonly mediaId?: string;
}

/** A part a nota line may be, the likeliest first. */
export interface PartOffer {
  readonly id: string;
  /** The line is plainly this part. */
  readonly sure: boolean;
  readonly score: number;
}

/** Ranked goods as offers: only the first can be plainly it. */
export function partOffers(ranked: readonly GoodsCandidate[]): readonly PartOffer[] {
  const best = likeliestGoods(ranked);
  return ranked.map(({ id, score }) => ({
    id,
    sure: best?.sure === true && best.id === id,
    score,
  }));
}

/**
 * Which part each line is, or null. Every line that is plainly a part is put on it, so two lines of
 * one part add up. A part only guessed at goes to one line, or to lines written the same, and never
 * beside a line that is plainly it.
 */
export function shareParts(
  lines: readonly { readonly text: string; readonly offers: readonly PartOffer[] }[],
): readonly (PartOffer | null)[] {
  const taken = new Map<string, string | null>();
  const picked: (PartOffer | null)[] = lines.map(({ offers }) => {
    const best = offers[0];
    if (best?.sure !== true) return null;
    taken.set(best.id, null);
    return best;
  });
  const guesses = lines
    .flatMap(({ text, offers }, at) =>
      picked[at] === null ? offers.map((offer) => ({ at, word: notaWord(text), offer })) : [],
    )
    .sort((a, b) => b.offer.score - a.offer.score || a.at - b.at);
  for (const { at, word, offer } of guesses) {
    if (picked[at] !== null) continue;
    if (taken.has(offer.id) && (word === '' || taken.get(offer.id) !== word)) continue;
    taken.set(offer.id, word);
    picked[at] = { ...offer, sure: false };
  }
  return picked;
}

export interface NotaFill {
  /** Its photo and its place on it, so taking a page away never renames another page's lines. */
  readonly key: string;
  /** The photo it was read from, from 0 in the order the pages were taken. */
  readonly page: number;
  /** Its place on the page, from 0. */
  readonly line: number;
  /** The nota's line, as written. */
  readonly text: string;
  readonly qty: number | null;
  /** The unit written with the count, when one is. */
  readonly unit: string | null;
  /** A piece's price: the line's own, or its amount over its count when only that was read. */
  readonly unitRp: number | null;
  /** The line's amount as printed, or its count times its price. */
  readonly amountRp: number | null;
  /** The model could not read it, or how many, clearly. */
  readonly unclear: boolean;
  /** Its count times its price does not make its amount. */
  readonly sumsOff: boolean;
  /** Where it sits down its page, 0 at the top and 1 at the bottom, when the model said. */
  readonly top: number | null;
  /** Its part is only a loose match, not one a person or the supplier's words settled. */
  readonly loose: boolean;
  /** It counts in packs (lusin, dus): how many pieces that is, is the person's to say. */
  readonly packs: boolean;
}

export interface NotaMatch {
  /** Per part on the order, the nota lines that are it, in the nota's order; never empty. */
  readonly fills: Readonly<Record<string, readonly NotaFill[]>>;
  /** Nota lines that are no part on this order, as read. */
  readonly extra: readonly NotaFill[];
  /** The total printed on the nota (the last page that has one), or null. */
  readonly totalRp: number | null;
  /** The nota's lines added up, or null while any line's amount is unread. */
  readonly linesRp: number | null;
  /** The nota's lines do not make its total. */
  readonly totalOff: boolean;
  /** A discount taken off the whole nota, across its pages; 0 when none is printed. */
  readonly discountRp: number;
  /** An ongkir added to the nota, across its pages; 0 when none is printed. */
  readonly shippingRp: number;
  /** The order's parts by name, for what a line's words mean on the part it is put on. */
  readonly names: ReadonlyMap<string, string>;
}

/** What a part's lines say of it together: how many came and a piece's price. */
export function partOfLines(lines: readonly NotaFill[]): {
  /** Null while a line's count is unread. */
  readonly qty: number | null;
  /**
   * A piece's price, the average when the lines price it apart; null while one is unread or is a
   * pack's price.
   */
  readonly unitRp: number | null;
  /** The lines price it apart. */
  readonly pricesDiffer: boolean;
} {
  const qty = lines.some((line) => line.qty === null)
    ? null
    : lines.reduce((sum, line) => sum + line.qty!, 0);
  const units = new Set(lines.map((line) => (line.packs ? null : line.unitRp)));
  if (units.has(null)) return { qty, unitRp: null, pricesDiffer: false };
  if (units.size === 1) return { qty, unitRp: lines[0]!.unitRp, pricesDiffer: false };
  const worth = lines.reduce((sum, line) => sum + (line.qty ?? 0) * line.unitRp!, 0);
  return {
    qty,
    unitRp: qty === null || qty === 0 ? null : Math.round(worth / qty),
    pricesDiffer: true,
  };
}

/**
 * A piece's price of a part billed on one line by the pack, once its pieces are counted: the line's
 * amount over them. Null unless they are whole packs, more pieces than packs, and it divides exactly.
 */
export function piecePriceOfPacks(lines: readonly NotaFill[], pieces: number): number | null {
  const [line] = lines;
  if (line === undefined || lines.length > 1 || !line.packs) return null;
  if (line.amountRp === null || line.qty === null || line.qty === 0) return null;
  if (pieces <= line.qty || pieces % line.qty !== 0) return null;
  const unit = line.amountRp / pieces;
  return Number.isInteger(unit) ? unit : null;
}

/** Each page's lines, in page order, with where they came from. */
function pageLines(pages: readonly NotaPageRead[]): NotaFill[] {
  return pages.flatMap((read, page) =>
    read.reading.lines.map((line, index) => ({
      key: `${read.mediaId ?? page}.${index}`,
      page,
      line: index,
      text: line.text,
      qty: line.qty,
      unitRp: unitOf(line),
      amountRp:
        line.lineRp ?? (line.qty !== null && line.unitRp !== null ? line.qty * line.unitRp : null),
      unclear: !line.sure || line.qty === null,
      sumsOff: read.lineChecks[index] === false,
      top: line.top == null ? null : line.top / 1000,
      loose: false,
      unit: line.unit ?? null,
      packs: countsInPacks(line, null),
    })),
  );
}

function unitOf(line: NotaLine): number | null {
  if (line.unitRp !== null) return line.unitRp;
  if (line.lineRp !== null && line.qty !== null && line.qty > 0) {
    const unit = line.lineRp / line.qty;
    return Number.isInteger(unit) ? unit : null;
  }
  return null;
}

/**
 * The nota read from one photo per page (a long roll folded is a page per fold), matched to the
 * order's parts as one. `words` are the supplier's own words for parts, kept from earlier receipts:
 * a line written so is that part outright.
 */
export function matchNota(
  lines: readonly Pick<OrderLineRow, 'itemId' | 'name'>[],
  pages: readonly NotaPageRead[],
  words: readonly { readonly word: string; readonly itemId: string }[] = [],
): NotaMatch {
  const read = pageLines(pages);
  const known = new Map(
    words.filter(({ word }) => notaWord(word) !== '').map(({ word, itemId }) => [word, itemId]),
  );
  const names = new Map(lines.map((part) => [part.itemId, part.name]));
  const rank = goodsRanker(lines.map((part) => ({ id: part.itemId, name: part.name })));
  const picked = shareParts(
    read.map(({ text }) => {
      const part = known.get(notaWord(text));
      return {
        text,
        offers:
          part === undefined
            ? partOffers(rankedParts(rank, text))
            : offersOfWord(text, part, names.get(part), rank),
      };
    }),
  );
  const fills: Record<string, NotaFill[]> = {};
  const extra: NotaFill[] = [];
  read.forEach((line, at) => {
    const part = picked[at];
    if (part == null) extra.push(line);
    else {
      const packs = countsInPacks(line, names.get(part.id) ?? null);
      (fills[part.id] ??= []).push({ ...line, loose: !part.sure, packs });
    }
  });
  return { fills, extra, names, ...totalsOf(pages, read) };
}

/** A line's words without its pack and count ("lcd a15 1 lusin" is "lcd a15"). */
export const withoutPacks = (text: string): string => text.replace(PACK_COUNT, ' ').trim();

/** The goods a line may be; a pack's own words ("1 lusin") are no part of what it is. */
export function rankedParts(
  rank: (name: string) => readonly GoodsCandidate[],
  text: string,
): readonly GoodsCandidate[] {
  const ranked = rank(text);
  if (ranked.length > 0) return ranked;
  const bare = withoutPacks(text);
  return bare === text || bare === '' ? ranked : rank(bare);
}

/**
 * A line in words kept for a part is that part, unless it names another model: then a word was kept
 * wrongly, and the part it does name comes first. No name: the part is not among those looked at.
 */
export function offersOfWord(
  text: string,
  id: string,
  name: string | undefined,
  rank: (name: string) => readonly GoodsCandidate[],
): readonly PartOffer[] {
  if (name === undefined) return [];
  if (!namesOtherGoods(text, name)) return [{ id, sure: true, score: 1 }];
  const named = partOffers(rankedParts(rank, text));
  return named.length > 0 ? named : [{ id, sure: false, score: 1 }];
}

/** The printed total against the lines added up, across every page. */
function totalsOf(
  pages: readonly ReadNotaRes[],
  read: readonly NotaFill[],
): Pick<NotaMatch, 'totalRp' | 'linesRp' | 'totalOff' | 'discountRp' | 'shippingRp'> {
  const discountRp = pages.reduce((sum, page) => sum + (page.reading.discountRp ?? 0), 0);
  const shippingRp = pages.reduce((sum, page) => sum + (page.reading.shippingRp ?? 0), 0);
  const totalRp = pages.reduce<number | null>((last, page) => page.reading.totalRp ?? last, null);
  const linesRp = read.some((line) => line.amountRp === null)
    ? null
    : read.reduce((sum, line) => sum + line.amountRp!, 0);
  // One page: the server's own check. Several: the printed total against every page's lines.
  const totalOff =
    pages.length === 1
      ? pages[0]!.totalCheck === false
      : totalRp !== null && linesRp !== null && totalRp !== linesRp + shippingRp - discountRp;
  return { totalRp, linesRp, totalOff, discountRp, shippingRp };
}

/**
 * A person puts a nota line on a part, or on none (`null`), and it is no loose match any more; a
 * line read unclearly stays marked. Lines the part was only guessed for go back among the lines on
 * no part; one that is plainly the part stays, and the two add up. `kept` is a line said to be right
 * where it is: others written the same were guessed for the part along with it, and stay too.
 */
export function reassign(
  match: NotaMatch,
  key: string,
  itemId: string | null,
  kept = false,
): NotaMatch {
  const every = [...Object.values(match.fills).flat(), ...match.extra];
  const found = every.find((one) => one.key === key);
  if (found === undefined) return match;
  // Whether words such as "box" count packs depends on the name of the part the line is.
  const on = (one: NotaFill, part: string | null): NotaFill => ({
    ...one,
    packs: countsInPacks(one, part === null ? null : (match.names.get(part) ?? null)),
  });
  const line = { ...on(found, itemId), loose: false };
  const fills: Record<string, readonly NotaFill[]> = {};
  const extra = match.extra.filter((one) => one.key !== key);
  for (const [part, had] of Object.entries(match.fills)) {
    const others = had.filter((one) => one.key !== key);
    const stay =
      part === itemId
        ? others.filter((one) => !one.loose || (kept && notaWord(one.text) === notaWord(line.text)))
        : others;
    extra.push(...others.filter((one) => !stay.includes(one)).map((one) => on(one, null)));
    if (stay.length > 0) fills[part] = stay;
  }
  if (itemId === null) extra.push(line);
  else fills[itemId] = [...(fills[itemId] ?? []), line].sort(byPlace);
  return { ...match, fills, extra: extra.sort(byPlace) };
}

/** Lines in the order they are printed: page by page, top to bottom. */
export function byPlace(a: NotaFill, b: NotaFill): number {
  return a.page - b.page || a.line - b.line;
}

/**
 * What asking the server to read a nota photo came to. `notYet` is a photo the server does not have
 * yet (still on this device, or no connection): ask again later.
 */
export type NotaReadOutcome =
  | { readonly kind: 'read'; readonly result: ReadNotaRes }
  | { readonly kind: 'notYet' }
  | { readonly kind: 'budget' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' };
