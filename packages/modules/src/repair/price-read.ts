// A shop's own price list read from a photo (docs/ai.md), turned into rows of the price sheet. The
// model only copied the paper; here each line's repair and part quality are put on the business's
// own repair types and grades by the search's fuzzy match, and anything that fits none is kept as
// written, so the sheet marks the cell and the person picks. Nothing is saved from it: the rows
// land on the sheet as if typed, to check and save as usual. Platform-free and pure.
import { compileQuery, scoreDocument, type SynonymLookup } from '@bolusi/core';
import type { PriceListLine, ReadPriceListRes } from '@bolusi/schemas';

import type { PaperReadOutcome } from '../screen-kit/paper-read.js';
import { compactModel } from '../shared/model-key.js';
import { amountCell, type PriceColumn } from './price-sheet.js';
import type { PriceType } from './price-terms.js';

/** What asking the server to read a photo of a price list came to. */
export type PriceListReadOutcome = PaperReadOutcome<ReadPriceListRes>;

/** Below this, written words are not taken as one of the business's own names. */
export const SURE_NAME = 0.75;

/** Why a read row wants a look before it is saved. */
export type PriceReadDoubt = 'unclear' | 'price';

/** One line of the paper as a row of the sheet. */
export interface PriceReadRow {
  readonly cells: Readonly<Record<Exclude<PriceColumn, 'store'>, string>>;
  /**
   * The line could not be read clearly, or its price is not what a shop writes; null when fine. A
   * row in doubt has no price in its cell: the person types it from the paper, so a price read
   * wrong is never saved by one press.
   */
  readonly doubt: PriceReadDoubt | null;
  /** The price as read, in rupiah, to say beside a row in doubt; null when none could be read. */
  readonly readAmount: number | null;
  /** The price as the paper has it ("450", "1,2jt"), to check the cell against. */
  readonly priceText: string;
  /** The whole line as the paper has it ("LCD · A12 · kw · 450"), to find it on the paper. */
  readonly written: string;
}

function fit(written: string, name: string, synonyms: SynonymLookup | undefined): number {
  const doc = (text: string) => ({ id: '', text: [text], rank: 0 });
  const a = compileQuery(written, synonyms);
  const b = compileQuery(name, synonyms);
  return Math.max(
    a === null ? 0 : scoreDocument(a, doc(name)),
    b === null ? 0 : scoreDocument(b, doc(written)),
  );
}

/**
 * The one of `names` the written words clearly are: its own name in any case, else the single best
 * fuzzy match, the shop's words counted ("LCD" on paper is "Ganti layar"). Two that fit equally
 * well are no match, so the person picks.
 */
export function nameFromWritten(
  names: readonly PriceType[],
  written: string,
  synonyms?: SynonymLookup,
): PriceType | null {
  const key = written.trim().replace(/\s+/g, ' ').toLowerCase();
  if (key === '') return null;
  const exact = names.find((name) => name.label.toLowerCase() === key);
  if (exact !== undefined) return exact;
  const scored = names
    .map((name) => ({ name, score: fit(written, name.label, synonyms) }))
    .filter((one) => one.score >= SURE_NAME)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0 || (scored.length > 1 && scored[0]!.score === scored[1]!.score)) {
    return null;
  }
  return scored[0]!.name;
}

/**
 * The catalog's phone a written one clearly is, among what the catalog's search found for it: the
 * same spelling, else the only one whose model ends in what was written ("A12" on paper is
 * "Galaxy A12" when no other brand has an A12). Null leaves the paper's words for the person.
 */
export function phoneFromWritten<M extends { readonly brand: string; readonly model: string }>(
  found: readonly M[],
  written: string,
): M | null {
  const key = compactModel(written);
  if (key.length < 2) return null;
  const same = found.find(
    (one) => compactModel(one.brand, one.model) === key || compactModel(one.model) === key,
  );
  if (same !== undefined) return same;
  const ends = found.filter((one) => compactModel(one.model).endsWith(key));
  return ends.length === 1 ? ends[0]! : null;
}

function rowOf(
  line: PriceListLine,
  priceOk: boolean,
  types: readonly PriceType[],
  grades: readonly PriceType[],
  synonyms: SynonymLookup | undefined,
): PriceReadRow {
  const grade = line.grade ?? '';
  const doubt: PriceReadDoubt | null = !line.sure ? 'unclear' : priceOk ? null : 'price';
  return {
    cells: {
      type: nameFromWritten(types, line.repair, synonyms)?.label ?? line.repair.trim(),
      models: line.phones.trim(),
      grade: nameFromWritten(grades, grade, synonyms)?.label ?? grade.trim(),
      amount: doubt === null ? amountCell(line.priceRp) : '',
    },
    doubt,
    readAmount: line.priceRp,
    priceText: line.priceText.trim(),
    written: [line.repair, line.phones, grade, line.priceText]
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .join(' · '),
  };
}

/** The pages' lines as sheet rows, in the paper's order; a line with nothing on it is left out. */
export function priceReadRows(
  pages: readonly ReadPriceListRes[],
  types: readonly PriceType[],
  grades: readonly PriceType[],
  synonyms?: SynonymLookup,
): PriceReadRow[] {
  return pages
    .flatMap((page) =>
      page.reading.lines.map((line, index) =>
        rowOf(line, page.priceChecks[index] ?? false, types, grades, synonyms),
      ),
    )
    .filter(
      (row) =>
        Object.values(row.cells).some((cell) => cell !== '') ||
        row.readAmount !== null ||
        row.priceText !== '',
    );
}
