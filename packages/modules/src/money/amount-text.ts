// What a person types into a rupiah field, read the way they meant it: thousands dots as they come
// ("1.500.000"), a copied decimal tail ("1.500.000,00", "1500000.5") left off, and "50rb", "50k"
// or "1,5jt" as the shop says them. What cannot be read for sure gives no amount at all and stays in
// the field as typed, so a form asks for the amount instead of saving a small one.
import { digitsOf, digitsText } from './payment-entry.js';

/** What a typed text comes to. */
export interface TypedAmount {
  /** Whole rupiah as digits, '' for none (or for a text that cannot be read). */
  readonly digits: string;
  /** The text to keep in the field while it is not finished or not readable; null shows `digits`. */
  readonly keep: string | null;
  /** The text whose unit ("1jt") these digits were read from, for what is typed right after it. */
  readonly unit?: string;
}

const UNITS: Readonly<Record<string, number>> = { k: 3, rb: 3, ribu: 3, jt: 6, juta: 6 };

/** A number split into its whole part and its decimals; null when its separators read two ways. */
interface ReadNumber {
  readonly whole: string;
  readonly decimals: string;
}

const isGrouped = (groups: readonly string[]): boolean =>
  /^\d{1,3}$/.test(groups[0] ?? '') && groups.slice(1).every((group) => /^\d{3}$/.test(group));

function readNumber(text: string): ReadNumber | null {
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  if (last < 0) return { whole: text, decimals: '' };
  const separator = text[last]!;
  const other = separator === '.' ? ',' : '.';
  const head = text.slice(0, last);
  const tail = text.slice(last + 1);
  if (head.includes(other)) {
    // Both kinds: the last one starts the decimals, the others group the thousands.
    const groups = head.split(other);
    if (head.includes(separator) || !isGrouped(groups) || tail.length > 2) return null;
    return { whole: groups.join(''), decimals: tail };
  }
  const groups = text.split(separator);
  if (isGrouped(groups)) return { whole: groups.join(''), decimals: '' };
  // The next group is still to be typed.
  if (tail === '' && isGrouped(groups.slice(0, -1))) {
    return { whole: groups.join(''), decimals: '' };
  }
  if (groups.length > 2 || !/^\d+$/.test(head) || tail.length > 2) return null;
  return { whole: head, decimals: tail };
}

/** The amount a text typed or pasted whole stands for. */
export function amountOf(text: string): TypedAmount {
  const unread: TypedAmount = { digits: '', keep: text };
  const plain = text
    .replace(/\s/g, '')
    .toLowerCase()
    .replace(/^(?:rp|idr)\.?/, '')
    // "Rp 50.000,-", as a price is written on paper.
    .replace(/,-+$/, '');
  if (plain === '') return { digits: '', keep: null };
  const [, number = '', unit = ''] = /^(\d[\d.,]*)([a-z]*)$/.exec(plain) ?? [];
  const read = number === '' ? null : readNumber(number);
  if (read === null) return unread;
  if (unit === '') {
    const digits = digitsOf(read.whole);
    if (digits === null) return unread;
    // "1.5" and "10.00" may be the start of "1.500", "10.000" or "1.5jt": no amount until it is clear.
    const small = digits.length < 4 && read.decimals !== '';
    if (small && (number.includes('.') || /[1-9]/.test(read.decimals))) return unread;
    const unfinished = read.decimals !== '' || /[.,]$/.test(number);
    return { digits, keep: unfinished ? text : null };
  }
  const places = UNITS[unit];
  // "1.250jt" is said of 1,25 and of 1250 million alike.
  const grouped = read.decimals === '' && /[.,]/.test(number);
  if (places === undefined || (grouped && (places !== 3 || number.includes(',')))) return unread;
  const digits = digitsOf(`${read.whole}${read.decimals.padEnd(places, '0')}`);
  return digits === null ? unread : { digits, keep: null, unit: text };
}

/**
 * The amount after an edit of a field that showed `before`. Digits added to an amount the field
 * grouped itself, or one key taken from it, move its dots along ("1.500.000" and a 0 is
 * 15.000.000); anything else, such as "1.5" pasted over "1.500", is read as it stands. So is what
 * follows a unit just read (`unit`): "1jt500" is no billion. Null when it is too long to be money:
 * the field keeps what it had.
 */
export function editAmount(
  before: string,
  digits: string,
  text: string,
  unit?: string,
): TypedAmount | null {
  if (unit !== undefined && text.length > before.length && text.startsWith(before)) {
    return amountOf(unit + text.slice(before.length));
  }
  if (before === digitsText(digits)) {
    let start = 0;
    while (start < before.length && start < text.length && before[start] === text[start])
      start += 1;
    let end = 0;
    while (
      end < before.length - start &&
      end < text.length - start &&
      before[before.length - 1 - end] === text[text.length - 1 - end]
    ) {
      end += 1;
    }
    const removed = before.length - start - end;
    if (removed <= 1 && /^\d*$/.test(text.slice(start, text.length - end))) {
      const typed = digitsOf(text);
      return typed === null ? null : { digits: typed, keep: null };
    }
  }
  if (text.replace(/\D/g, '').replace(/^0+/, '').length > 13) return null;
  return amountOf(text);
}

/** Where the caret stands in `after`, with as many digits behind it as it had in the text typed. */
export function caretIn(after: string, typed: string, caret: number): number {
  let behind = typed.slice(caret).replace(/\D/g, '').length;
  let at = after.length;
  while (behind > 0 && at > 0) {
    at -= 1;
    if (/\d/.test(after[at]!)) behind -= 1;
  }
  // Before a dot, not after it: a backspace takes a digit, never the dot that would come right back.
  return at > 0 && !/\d/.test(after[at - 1]!) ? at - 1 : at;
}
