// How words find a sale: each stands for the items and customers it matches, part of a receipt
// number, or a total. The sales that fit the most words are the ones shown.
import type { FuzzyIndex, Synonyms } from '@bolusi/core';

const WORDS_MAX = 8;
/** The items or customers one word may stand for. */
const WORD_HITS_MAX = 1000;
/** A word's weaker matches are left out: "charger" is not also "changer" while both are sold. */
const WORD_HIT_SHARE = 9 / 10;
/** Long enough to be part of a receipt number, not the 13 in "iPhone 13". */
const RECEIPT_PART = /^(?=.*\d)[a-z0-9-]{4,}$/i;

export function saleWords(text: string): string[] {
  return [...new Set(text.split(/\s+/).filter(Boolean))].slice(0, WORDS_MAX);
}

export function wordHits(index: FuzzyIndex, word: string, synonyms: Synonyms): string[] {
  const hits = index.search(word, WORD_HITS_MAX, synonyms);
  const least = (hits[0]?.score ?? 0) * WORD_HIT_SHARE;
  return hits.filter((hit) => hit.score >= least).map((hit) => hit.id);
}

/** The word as it stands in a receipt number, or null when it is no part of one. */
export function receiptPart(word: string): string | null {
  return RECEIPT_PART.test(word) ? word.toUpperCase() : null;
}

/** The amount a word says ("Rp50.000", "50000"), or null. */
export function amountSaid(word: string): number | null {
  const amount = Number(word.replace(/^rp/i, '').replace(/\./g, ''));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

/** The sales that fit the most words, by how many each fits. */
export function bestFits(fits: ReadonlyMap<string, number>): string[] {
  const most = Math.max(0, ...new Set(fits.values()));
  return [...fits].filter(([, count]) => count === most).map(([id]) => id);
}
