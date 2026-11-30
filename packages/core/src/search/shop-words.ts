// The owner's own search words, on top of the shop vocabulary (shop-vocabulary.ts): groups of
// words or short phrases that mean one thing in this business ("aki" for "baterai", a supplier's
// name for a part). The main owner keeps them in Pengaturan; they sync to every device as
// `platform.search_words_changed` (platform/search-words.ts), and every search in the business
// reads them: query handlers through `shopSynonyms(qctx)`, screens through their provider.
//
// The same rules as the built-in vocabulary hold, and the schema enforces the ones it can: a group
// has at least two members, a member at most two words (a record's text is compared word by word
// and by neighbouring pairs, so a longer phrase could never be found).
import { z } from 'zod';

import { normalizeText } from './fuzzy.js';
import { DEFAULT_SYNONYMS, type Synonyms, type SynonymGroups } from './synonyms.js';

export const SHOP_WORD_LIMITS = {
  groups: 300,
  members: 20,
  memberLength: 40,
  /** Words in one member. */
  phraseWords: 2,
} as const;

const wordCount = (member: string): number =>
  normalizeText(member)
    .split(' ')
    .filter((word) => word !== '').length;

/** One member: a word or a two-word phrase that still has a letter or digit after folding. */
const memberSchema = z
  .string()
  .trim()
  .min(1)
  .max(SHOP_WORD_LIMITS.memberLength)
  .refine((member) => wordCount(member) >= 1, { message: 'empty' })
  .refine((member) => wordCount(member) <= SHOP_WORD_LIMITS.phraseWords, {
    message: 'tooManyWords',
  });

/** The owner's groups as stored and synced. */
export const shopWordsSchema = z
  .array(z.array(memberSchema).min(2).max(SHOP_WORD_LIMITS.members))
  .max(SHOP_WORD_LIMITS.groups);

export type ShopWords = z.output<typeof shopWordsSchema>;

/** Members as the search compares them, so "Batre" and "batre " are one member. */
export const memberKey = (member: string): string => normalizeText(member).trim();

/**
 * The groups cleaned for saving: blank members dropped, repeats within a group dropped (by how
 * the search compares them), groups left with fewer than two members dropped.
 */
export function cleanShopWords(groups: readonly (readonly string[])[]): string[][] {
  const out: string[][] = [];
  for (const group of groups) {
    const seen = new Set<string>();
    const kept: string[] = [];
    for (const raw of group) {
      const member = raw.trim().replace(/\s+/g, ' ');
      const key = memberKey(member);
      if (key === '' || seen.has(key)) continue;
      seen.add(key);
      kept.push(member);
    }
    if (kept.length >= 2) out.push(kept);
  }
  return out;
}

/** The shop vocabulary with the owner's groups added. */
export function synonymsWith(groups: SynonymGroups): Synonyms {
  return groups.length === 0 ? DEFAULT_SYNONYMS : DEFAULT_SYNONYMS.with(groups);
}
