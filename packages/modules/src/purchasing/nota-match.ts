// Matching what AI read off a supplier's nota to the parts on the order being received (docs/ai.md).
// The model only copies the nota; which part each line is, is decided here, by the same fuzzy match
// the search boxes use, in both directions (the nota's shorthand against the part's name and the
// part's name against the nota), each part taken once, best match first. Nothing is saved from it:
// it fills the receive form, and every line it is not sure of is marked for the person to look at.
import { compileQuery, MIN_SCORE, scoreDocument } from '@bolusi/core';
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';

import type { OrderLineRow } from './queries.js';

/** The longest nota line kept as a supplier's word for a part, as the reading allows. */
export const MAX_NOTA_WORD = 200;

/**
 * A nota line folded so the same words match however they were spaced or cased: the key a
 * supplier's words are kept and looked up by.
 */
export function notaWord(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Below this, a match fills the form but is marked to check. */
export const SURE_MATCH = 0.75;

export interface NotaFill {
  /** Where the line is: its page and its place on that page, as `page.line`, both from 0. */
  readonly key: string;
  /** The photo it was read from, from 0 in the order the pages were taken. */
  readonly page: number;
  /** The nota's line, as written. */
  readonly text: string;
  readonly qty: number | null;
  /** A piece's price: the line's own, or its amount over its count when only that was read. */
  readonly unitRp: number | null;
  /** The line's amount as printed, or its count times its price. */
  readonly amountRp: number | null;
  /** The model could not read it clearly. */
  readonly unclear: boolean;
  /** Its count times its price does not make its amount. */
  readonly sumsOff: boolean;
  /** Where it sits down its page, 0 at the top and 1 at the bottom, when the model said. */
  readonly top: number | null;
  /** Its part is only a loose match, not one a person or the supplier's words settled. */
  readonly loose: boolean;
}

export interface NotaMatch {
  /** Per part on the order, the nota line taken as it. */
  readonly fills: Readonly<Record<string, NotaFill>>;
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
}

/** Whether a line needs a person's look before saving. */
export function doubtful(fill: NotaFill): boolean {
  return fill.unclear || fill.sumsOff || fill.loose;
}

/** Each page's lines, in page order, with where they came from. */
function pageLines(pages: readonly ReadNotaRes[]): NotaFill[] {
  return pages.flatMap((read, page) =>
    read.reading.lines.map((line, index) => ({
      key: `${page}.${index}`,
      page,
      text: line.text,
      qty: line.qty,
      unitRp: unitOf(line),
      amountRp:
        line.lineRp ?? (line.qty !== null && line.unitRp !== null ? line.qty * line.unitRp : null),
      unclear: !line.sure,
      sumsOff: read.lineChecks[index] === false,
      top: line.top == null ? null : line.top / 1000,
      loose: false,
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
  pages: readonly ReadNotaRes[],
  words: readonly { readonly word: string; readonly itemId: string }[] = [],
): NotaMatch {
  const read = pageLines(pages);
  const known = new Map(words.map(({ word, itemId }) => [word, itemId]));
  // Each text compiled once: a nota of hundreds of lines against an order of hundreds of parts.
  const partQueries = lines.map((part) => compileQuery(part.name));
  const pairs: { readonly part: number; readonly line: number; readonly score: number }[] = [];
  read.forEach((line, l) => {
    const word = known.get(notaWord(line.text));
    const lineQuery = compileQuery(line.text);
    lines.forEach((part, p) => {
      let score: number;
      if (word !== undefined) {
        if (word !== part.itemId) return;
        score = 1;
      } else {
        score = Math.max(
          lineQuery === null ? 0 : scoreDocument(lineQuery, documentOf(part.name)),
          partQueries[p] == null ? 0 : scoreDocument(partQueries[p]!, documentOf(line.text)),
        );
      }
      if (score >= MIN_SCORE) pairs.push({ part: p, line: l, score });
    });
  });
  pairs.sort((a, b) => b.score - a.score || a.line - b.line);

  const fills: Record<string, NotaFill> = {};
  const usedParts = new Set<number>();
  const usedLines = new Set<number>();
  for (const pair of pairs) {
    if (usedParts.has(pair.part) || usedLines.has(pair.line)) continue;
    usedParts.add(pair.part);
    usedLines.add(pair.line);
    fills[lines[pair.part]!.itemId] = { ...read[pair.line]!, loose: pair.score < SURE_MATCH };
  }
  const totals = totalsOf(pages, read);
  return { fills, extra: read.filter((_, l) => !usedLines.has(l)), ...totals };
}

function documentOf(text: string) {
  return { id: '', text: [text], rank: 0 };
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
 * A person puts a nota line on a part, or on none (`null`): what the part had goes back among the
 * lines on no part, and the line is no loose match any more. A line read unclearly stays marked.
 */
export function reassign(match: NotaMatch, key: string, itemId: string | null): NotaMatch {
  const fills: Record<string, NotaFill> = { ...match.fills };
  let line: NotaFill | undefined = match.extra.find((one) => one.key === key);
  let extra = match.extra.filter((one) => one.key !== key);
  for (const [part, fill] of Object.entries(fills)) {
    if (fill.key !== key) continue;
    line = fill;
    delete fills[part];
  }
  if (line === undefined) return match;
  if (itemId === null) {
    extra = [...extra, { ...line, loose: false }];
  } else {
    const before = fills[itemId];
    if (before !== undefined) extra = [...extra, before];
    fills[itemId] = { ...line, loose: false };
  }
  return { ...match, fills, extra: extra.sort(byPlace) };
}

/** Lines in the order they are printed: page by page, top to bottom. */
export function byPlace(a: NotaFill, b: NotaFill): number {
  return a.page - b.page || lineOf(a) - lineOf(b);
}

function lineOf(fill: NotaFill): number {
  return Number(fill.key.slice(fill.key.indexOf('.') + 1));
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
