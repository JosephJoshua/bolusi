// How two spellings of one phone model are told apart, shared by repair's phone catalog and the
// parts that fit a model: letters and digits only, lower case ("Samsung" "A-55" = "samsunga55").
import { compactCode, normalizeText } from '@bolusi/core';

export function compactModel(...parts: readonly string[]): string {
  return normalizeText(parts.join(' ')).replace(/ /g, '');
}

/** The words of a search or a phone that carry a digit: its model numbers ("A57", "10", "5G"). */
export function modelNumbers(text: string): string[] {
  return text
    .split(/[^a-z0-9]+/i)
    .filter((word) => /\d/.test(word))
    .map(compactCode);
}

/**
 * Whether a phone is one a search names by its model numbers: each number typed is one of the
 * phone's, exactly. A typo in a name still finds it ("samsng a12"), but "A14" never finds the A54
 * or A15: a near miss picked for the wrong phone is worse than none.
 */
export function namesModelNumbers(model: string, text: string): boolean {
  const wanted = modelNumbers(text);
  if (wanted.length === 0) return true;
  const has = new Set(modelNumbers(model));
  return wanted.every((number) => has.has(number));
}
