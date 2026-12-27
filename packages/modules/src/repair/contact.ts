// How a customer's phone number and a device's IMEI are checked and stored, the same on the phone,
// the counter PC and in the commands. Platform-free.
import { whatsAppNumber } from './customer-message.js';

/**
 * The number as it is stored: digits only, Indonesian numbers from their trunk 0 (`081234567890`
 * whether typed `0812-3456-7890`, `+62 812 3456 7890` or `812…`), other countries with their `+`.
 * So one customer's number is one string, and search and duplicates see it once. Null for nothing.
 */
export function normalizePhone(text: string): string | null {
  const trimmed = text.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits === '') return null;
  const international = trimmed.startsWith('+')
    ? digits
    : digits.startsWith('00')
      ? digits.slice(2)
      : null;
  if (international !== null) {
    if (!international.startsWith('62')) return `+${international}`;
    const local = international.slice(2);
    return local.startsWith('0') ? local : `0${local}`;
  }
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  if (digits.startsWith('8')) return `0${digits}`;
  return digits;
}

/**
 * True when a typed number cannot be called or sent a WhatsApp: too short, too long or no area. A
 * mobile number (08…) has at least 10 digits; a 9-digit one is a landline with its area code.
 */
export function phoneInvalid(text: string): boolean {
  const phone = normalizePhone(text);
  if (phone === null) return false;
  if (phone.startsWith('08') && phone.length < 10) return true;
  return whatsAppNumber(phone) === null;
}

/**
 * True when a typed IMEI is not one: an IMEI is 15 digits whose last is a Luhn check digit, so a
 * slip of one digit or a swapped pair is caught. Empty is fine (the IMEI is optional).
 */
export function imeiInvalid(text: string): boolean {
  const digits = text.replace(/[\s-]/g, '');
  if (digits === '') return false;
  if (!/^\d{15}$/.test(digits)) return true;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = Number(digits[14 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 !== 0;
}

/**
 * Every IMEI a scanned code or pasted text holds, in order, each once. A phone box's barcode is the
 * 15 digits alone; a QR code or pasted text can bring words around them (`IMEI1:356…;IMEI2:356…`). Only runs that pass the Luhn check count, so a serial number or
 * a price on the same box is never taken for one.
 */
export function imeisIn(text: string): string[] {
  const found: string[] = [];
  // Digits grouped by spaces or dashes (`35 678910 445566 0`) are one IMEI: every stretch of whole
  // groups that makes 15 digits is tried. A label's own digit (`IMEI1 35 678910 …`) is part of the
  // label's word, so a run never starts on digits glued to letters.
  for (const [, run = ''] of text.matchAll(/(?:^|[^A-Za-z\d])(\d[\d\s-]*\d)/g)) {
    const groups = run.split(/[\s-]+/);
    for (let start = 0; start < groups.length; start += 1) {
      let digits = '';
      for (let end = start; end < groups.length && digits.length < 15; end += 1) {
        digits += groups[end];
        if (digits.length === 15 && !imeiInvalid(digits) && !found.includes(digits)) {
          found.push(digits);
        }
      }
    }
  }
  return found;
}

/** Letters text recognition reads in place of a digit on a printed label. */
const LOOKALIKE_DIGITS: Readonly<Record<string, string>> = {
  O: '0',
  o: '0',
  Q: '0',
  D: '0',
  I: '1',
  l: '1',
  '|': '1',
  S: '5',
  B: '8',
};

/**
 * Every IMEI in text read off a box or a *#06# screen by the camera, line by line from the top, so
 * IMEI 1 comes before IMEI 2 and digits on two lines are never joined into one. A word holding at
 * least 8 digits has its look-alike letters read as digits (`35l23456789O123`); a label such as
 * "IMEI" never does. The Luhn check still decides, so a misread digit fills no wrong IMEI. Numbers on
 * a line labelled IMEI (or under one) come first: a box's other 15-digit runs pass Luhn 1 time in 10.
 */
export function imeisInPrint(lines: readonly string[]): string[] {
  const labelled: string[] = [];
  const other: string[] = [];
  lines.forEach((line, index) => {
    // A label and its slot number (`IMEI 1`, `IMEI2`) go first, so the slot never joins the IMEI.
    const fixed = line
      .replace(/(?:IMEI|MEID)\s*(?:\d(?!\d))?/gi, ' ')
      .replace(/[^\s:;,/=]+/g, (word) =>
        (word.match(/\d/g)?.length ?? 0) < 8
          ? word
          : word.replace(/[OoQDIl|SB]/g, (letter) => LOOKALIKE_DIGITS[letter] ?? letter),
      );
    const isLabelled = [line, lines[index - 1] ?? ''].some((text) => /IMEI|MEID/i.test(text));
    for (const imei of imeisIn(fixed)) (isLabelled ? labelled : other).push(imei);
  });
  return [...labelled, ...other].filter((imei, index, all) => all.indexOf(imei) === index);
}

/**
 * What the IMEI field keeps of what was typed or pasted: the IMEI itself when pasted text holds
 * exactly one among other words (`IMEI: 356…` copied from a chat), otherwise its digits, spaces and
 * dashes, so a half-typed IMEI stays as typed. Extra digits are never cut away to make one fit; a
 * second whole IMEI straight after the first is a second scan, which takes its place.
 */
export function imeiInput(text: string): string {
  const scanned = /^(\d{15})(\d{15})$/.exec(text);
  if (scanned !== null && !imeiInvalid(scanned[1]!) && !imeiInvalid(scanned[2]!))
    return scanned[2]!;
  const found = imeisIn(text);
  return found.length === 1 && /[^\d\s-]/.test(text) ? found[0]! : text.replace(/[^\d\s-]/g, '');
}

/** The IMEI as it is stored: its digits, or null when none was typed. */
export function normalizeImei(text: string): string | null {
  const digits = text.replace(/[\s-]/g, '');
  return digits === '' ? null : digits;
}

/** Whether a customer found is the one typed, under any of the records joined into theirs. */
export function recordedAs(
  row: {
    readonly name: string;
    readonly phone: string | null;
    readonly joined: readonly { readonly name: string; readonly phone: string | null }[];
  },
  typed: { readonly name: string; readonly phone: string | null },
): boolean {
  return [row, ...row.joined].some((record) => sameCustomer(record, typed));
}

/** Whether two names are written the same, but for capitals and spaces. */
export function sameName(a: string, b: string): boolean {
  const name = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');
  return name(a) === name(b);
}

/** Whether two customer records name the same person: the same number and the same name. */
export function sameCustomer(
  a: { readonly name: string; readonly phone: string | null },
  b: { readonly name: string; readonly phone: string | null },
): boolean {
  const phoneA = a.phone === null ? null : normalizePhone(a.phone);
  return (
    phoneA !== null &&
    phoneA === (b.phone === null ? null : normalizePhone(b.phone)) &&
    sameName(a.name, b.name)
  );
}

/** Whether the store has a number for a customer, on any of their records. */
export function reachable(records: readonly { readonly phone: string | null }[]): boolean {
  return records.some((record) => (record.phone ?? '').trim() !== '');
}
