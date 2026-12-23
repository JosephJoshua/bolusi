// How two spellings of one phone model are told apart, shared by repair's phone catalog and the
// parts that fit a model: letters and digits only, lower case ("Samsung" "A-55" = "samsunga55").
import { compactCode, normalizeText } from '@bolusi/core';

export function compactModel(...parts: readonly string[]): string {
  return normalizeText(parts.join(' ')).replace(/ /g, '');
}

const wordsOf = (text: string): string[] =>
  text
    .split(/[^a-z0-9]+/i)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
const carriesDigit = (word: string): boolean => /\d/.test(word);

/** Whether a text says a model number ("A57", "10", "5G"). */
export function saysModelNumber(text: string): boolean {
  return carriesDigit(text);
}

/** Whether a word is some of these words run together, in their order: "samsunga12", "note12". */
function runsTogether(word: string, words: readonly string[]): boolean {
  if (word === '') return true;
  return words.some(
    (one, n) => word.startsWith(one) && runsTogether(word.slice(one.length), words.slice(n + 1)),
  );
}

/**
 * Whether a phone is one a search names by its model numbers: each number typed is one of the
 * phone's, exactly. A typo in a name still finds it ("samsng a12"), but "A14" never finds the A54
 * or A15: a near miss picked for the wrong phone is worse than none. Spaces are typed as they come:
 * "note12" is the Note 12, and "a 12" the A12.
 */
export function namesModelNumbers(
  phone: { readonly brand: string; readonly model: string },
  text: string,
): boolean {
  const words = wordsOf(`${phone.brand} ${phone.model}`).map(compactCode);
  const typed = wordsOf(text);
  return typed.every((word, n) => {
    if (!carriesDigit(word)) return true;
    // The letter of a model code typed apart from its number: "a 13" is no iPhone 13.
    const letter = /^[a-z]$/.test(typed[n - 1] ?? '') ? typed[n - 1]! : '';
    return runsTogether(compactCode(letter + word), words);
  });
}
