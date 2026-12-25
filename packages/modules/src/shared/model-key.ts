// How two spellings of one phone model are told apart, shared by repair's phone catalog and the
// parts that fit a model: letters and digits only, lower case ("Samsung" "A-55" = "samsunga55").
import { compactCode, normalizeText } from '@bolusi/core';

/**
 * A model name with its "+" said as a word: the S10+ is the S10 Plus, another phone than the S10.
 * The sign between two sizes ("4GB+64GB") says nothing of the model.
 */
export function plusInWords(text: string): string {
  return text.replace(/\+(?!\d)|\+(?=[45]g\b)/gi, ' plus ').replace(/ {2,}/g, ' ');
}

export function compactModel(...parts: readonly string[]): string {
  return normalizeText(plusInWords(parts.join(' '))).replace(/ /g, '');
}

/**
 * The key a price row's or a sparepart's phone is stored under in its projection. It leaves a "+"
 * out, as every row already recorded was folded, so an S10 and an S10+ are stored alike: it only
 * narrows a read (`modelLookupKeys`), and the names read decide which phone it is.
 */
export function storedModelKey(...parts: readonly string[]): string {
  return normalizeText(parts.join(' ')).replace(/ /g, '');
}

/**
 * Every key a phone may be stored under, however its Plus was written: "S10+", "S10 Plus" or
 * "S10Plus". The plus of OnePlus is its maker's name and stays: its "Pad+" is stored "onepluspad".
 */
export function modelLookupKeys(...parts: readonly string[]): string[] {
  const said = plusInWords(parts.join(' '));
  return [
    ...new Set([
      storedModelKey(...parts),
      storedModelKey(said),
      storedModelKey(said.replace(/\bplus\b/gi, ' ')),
      storedModelKey(said.replace(/plus\b/gi, ' ')),
    ]),
  ];
}

/** A text's words; a size ("10.5") is one word, never a 10 and a 5. */
const wordsOf = (text: string): string[] =>
  plusInWords(text)
    .toLowerCase()
    .replace(/(\d)\.(?=\d)/g, '$1p')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
const carriesDigit = (word: string): boolean => /\d/.test(word);

/** Whether a text says a model number ("A57", "10", "5G"). */
export function saysModelNumber(text: string): boolean {
  return carriesDigit(text);
}

/**
 * Whether a word is some of these words run together, in their order: "note12", or "samsunga12"
 * with the Galaxy left out. A number is never left out, and two never make one: "a55g" is no A5 5G.
 */
function runsTogether(word: string, words: readonly string[]): boolean {
  if (word === '') return true;
  for (const [n, one] of words.entries()) {
    const rest = word.slice(one.length);
    if (
      word.startsWith(one) &&
      !(/\d$/.test(one) && /^\d/.test(rest)) &&
      runsTogether(rest, words.slice(n + 1))
    ) {
      return true;
    }
    if (carriesDigit(one)) return false;
  }
  return false;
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
  const words = wordsOf(`${phone.brand} ${phone.model}`);
  // An O typed for a 0, or an l for a 1, in a number of the phone's own.
  const numbers = new Set(words.filter(carriesDigit).map(compactCode));
  const typed = wordsOf(text);
  return typed.every((word, n) => {
    if (!carriesDigit(word)) return true;
    // The letter of a model code typed apart from its number: "a 13" is no iPhone 13.
    const letter = /^[a-z]$/.test(typed[n - 1] ?? '') ? typed[n - 1]! : '';
    const said = letter + word;
    // From any of its words on: "12" is said by the Note 12 too.
    return (
      numbers.has(compactCode(said)) ||
      words.some((_, from) => runsTogether(said, words.slice(from)))
    );
  });
}
