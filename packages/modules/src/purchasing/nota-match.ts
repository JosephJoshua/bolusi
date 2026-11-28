// Matching what AI read off a supplier's nota to the parts on the order being received (docs/ai.md).
// The model only copies the nota; which part each line is, is decided here, by the same fuzzy match
// the search boxes use, in both directions (the nota's shorthand against the part's name and the
// part's name against the nota), each part taken once, best match first. Nothing is saved from it:
// it fills the receive form, and every line it is not sure of is marked for the person to look at.
import { compileQuery, MIN_SCORE, scoreDocument } from '@bolusi/core';
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';

import type { OrderLineRow } from './queries.js';

/** Below this, a match fills the form but is marked to check. */
export const SURE_MATCH = 0.75;

export interface NotaFill {
  /** The nota's line, as written. */
  readonly text: string;
  readonly qty: number | null;
  /** A piece's price: the line's own, or its amount over its count when only that was read. */
  readonly unitRp: number | null;
  /** The model could not read it clearly, its sums do not add up, or the part is a loose match. */
  readonly doubtful: boolean;
}

export interface NotaMatch {
  /** Per part on the order, the nota line taken as it. */
  readonly fills: Readonly<Record<string, NotaFill>>;
  /** Nota lines that are no part on this order, as written. */
  readonly extra: readonly string[];
  /** The nota's lines do not make its total. */
  readonly totalOff: boolean;
}

function similarity(a: string, b: string): number {
  const one = (query: string, text: string): number => {
    const compiled = compileQuery(query);
    return compiled === null ? 0 : scoreDocument(compiled, { id: '', text: [text], rank: 0 });
  };
  return Math.max(one(a, b), one(b, a));
}

function unitOf(line: NotaLine): number | null {
  if (line.unitRp !== null) return line.unitRp;
  if (line.lineRp !== null && line.qty !== null && line.qty > 0) {
    const unit = line.lineRp / line.qty;
    return Number.isInteger(unit) ? unit : null;
  }
  return null;
}

export function matchNota(lines: readonly OrderLineRow[], read: ReadNotaRes): NotaMatch {
  const pairs: { readonly part: number; readonly line: number; readonly score: number }[] = [];
  lines.forEach((part, p) => {
    read.reading.lines.forEach((line, l) => {
      const score = similarity(line.text, part.name);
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
    const line = read.reading.lines[pair.line]!;
    fills[lines[pair.part]!.itemId] = {
      text: line.text,
      qty: line.qty,
      unitRp: unitOf(line),
      doubtful: !line.sure || read.lineChecks[pair.line] === false || pair.score < SURE_MATCH,
    };
  }
  return {
    fills,
    extra: read.reading.lines.filter((_, l) => !usedLines.has(l)).map((line) => line.text),
    totalOff: read.totalCheck === false,
  };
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
