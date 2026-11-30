// Which records a pick shows: in place for a short list, found by a typo-tolerant search for a long one.
import { FuzzyIndex, type Synonyms } from '@bolusi/core';

/** One record that can be picked. */
export interface PickOption {
  readonly id: string;
  /** What the record is called; the search runs over it. */
  readonly title: string;
  /** A second line (a phone number), searched as well. */
  readonly detail?: string | null | undefined;
}

/** Up to this many choices are answered in place; more open the pick step. */
export const INLINE_CHOICES = 5;

/** Whether a list this long is answered by the pick step rather than in place. */
export function picksInStep(count: number): boolean {
  return count > INLINE_CHOICES;
}

/** The options a typed search finds, best first; every option, in order, before anything is typed. */
export function matchingOptions(
  options: readonly PickOption[],
  text: string,
  synonyms: Synonyms,
): readonly PickOption[] {
  const typed = text.trim();
  if (typed === '') return options;
  const index = new FuzzyIndex(
    options.map((option, i) => ({
      id: option.id,
      text: [option.title],
      phones: [option.detail ?? null],
      rank: options.length - i,
    })),
  );
  const byId = new Map(options.map((option) => [option.id, option]));
  return index
    .search(typed, options.length, synonyms)
    .map((hit) => byId.get(hit.id))
    .filter((option): option is PickOption => option !== undefined);
}
