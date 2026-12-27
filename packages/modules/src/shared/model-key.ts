// How two spellings of one phone model are told apart, shared by repair's phone catalog and the
// parts that fit a model: letters and digits only, lower case ("Samsung" "A-55" = "samsunga55").
import { compactCode, normalizeText, spellOutPhone } from '@bolusi/core';

import { PHONES_WITH_4G } from './phones-with-4g.js';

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

/**
 * A phone's name as a search takes it: "ip11" is the iPhone 11, "11 promax" the 11 Pro Max, "a 15"
 * the A15 and "s10+" the S10 Plus.
 */
export function phoneSearchText(text: string): string {
  return spellOutPhone(plusInWords(text).toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<![\p{L}\d])([a-wyz]) (?=\d)(?!\d+g\b)/gu, '$1');
}

/** The maker a series word names by itself, as staff write it with no brand ("Redmi Note 10"). */
const SERIES_MAKER: Readonly<Record<string, string>> = {
  galaxy: 'samsung',
  iphone: 'apple',
  ipad: 'apple',
  redmi: 'xiaomi',
  poco: 'xiaomi',
};
/** Series words everybody leaves out, and no other phone of the maker is told apart by. */
const SILENT_SERIES: ReadonlySet<string> = new Set(['galaxy', 'iphone']);

/** The makers a brand may stand for: itself, and Apple for "iPhone", as intake's quick pick writes it. */
export function brandMakers(brand: string): string[] {
  const own = brand.trim().toLowerCase();
  return Object.hasOwn(SERIES_MAKER, own) ? [own, SERIES_MAKER[own]!] : [own];
}

/** The words that tell a phone apart, its maker first. */
function phoneWords(brand: string, name: string): string[] {
  const said = spellOutPhone(plusInWords(`${brand} ${name}`).toLowerCase()).replace(
    /\b(galaxy|iphone|ipad|redmi|poco)(?=\d)/g,
    '$1 ',
  );
  const words = normalizeText(said).split(' ');
  const makers = words.flatMap((word) =>
    Object.hasOwn(SERIES_MAKER, word) ? [SERIES_MAKER[word]!] : [],
  );
  const maker = makers[0] ?? compactModel(brand);
  return [maker, ...words.filter((word) => word !== maker && !SILENT_SERIES.has(word))];
}

/** `phoneKey` with a "4G" at its end kept, whatever phones there are. */
export function writtenPhoneKey(brand: string, name: string): string {
  return compactModel(...phoneWords(brand, name));
}

/**
 * The one key of a phone, however staff wrote it, wherever money or a count hangs on which phone
 * it is: "Samsung Galaxy A14" and "Samsung A14" are both `samsunga14`, "Redmi Note 10" is Xiaomi's
 * with or without the maker. Any other word stays, since it names another phone: a Redmi 12 is not
 * the Xiaomi 12, nor a Samsung A5 the Oppo A5.
 *
 * A "4G" at the end says nothing where the maker has no such phone ("A13 4G" is the A13), and stays
 * where it has one (the Oppo A57 4G is not the A57). Which have one is fixed in the app
 * (`PHONES_WITH_4G`), so the server and a device whose catalog is not down yet judge alike.
 */
export function phoneKey(brand: string, name: string): string {
  const words = phoneWords(brand, name);
  const key = compactModel(...words);
  // Of no maker, nothing says whether it has a 4G model: the word stays.
  return words[0] !== '' && words.length > 2 && words.at(-1) === '4g' && !PHONES_WITH_4G.has(key)
    ? compactModel(...words.slice(0, -1))
    : key;
}

interface Phone {
  readonly brand: string;
  readonly model: string;
}

/**
 * Whether a part listed for one phone fits another as staff wrote it: "Samsung A14" is the Galaxy
 * A14. A part listed by model alone goes by the model.
 */
export function fitsPhone(listed: Phone, phone: Phone): boolean {
  return phoneKey(listed.brand || phone.brand, listed.model) === phoneKey(phone.brand, phone.model);
}

/** What every stored key (`storedModelKey`) of a phone holds, to narrow a read by; null for none. */
export function modelKeyPart(phone: Phone): string | null {
  const words = phoneWords(phone.brand, phone.model)
    .slice(1)
    .map((word) => word.replace(/plus$/, ''))
    .filter((word) => word !== '' && !/^[45]g$/.test(word));
  return words.filter((word) => /\d/.test(word)).at(-1) ?? words.at(-1) ?? null;
}

/** A name without the "4G" at its end; the name itself when it ends in anything else. */
export function without4g(name: string): string {
  return name.replace(/\s+4g\s*$/i, '');
}

/** Whether a "4G" said of this phone adds nothing: it has no 4G model of its own beside it. */
export function silent4g(phone: { readonly brand: string; readonly model: string }): boolean {
  return !PHONES_WITH_4G.has(writtenPhoneKey(phone.brand, `${phone.model} 4G`));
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
  const typed = wordsOf(phoneSearchText(text));
  return typed.every((word, n) => {
    if (!carriesDigit(word)) return true;
    if (word === '4g' && n === typed.length - 1 && !words.includes('5g') && silent4g(phone)) {
      return true;
    }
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
