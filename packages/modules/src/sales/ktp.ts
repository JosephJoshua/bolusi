// A customer's KTP, kept as proof on an unpaid bon or a Titipan (docs/product-scope.md, "KTP").
//
// The NIK and the name are read from the photo on the phone, or by the server for a device with no
// text reader, and the person checks both against the card before saving. This is the shape both
// readings and the rule agree on. Platform-free: the server uses it too.
import type { MediaRef } from '@bolusi/schemas';

export const NIK_LENGTH = 16;
export const MAX_KTP_NAME = 100;

/** What was read off a KTP; null for a part that could not be read. */
export interface KtpReading {
  readonly nik: string | null;
  readonly name: string | null;
}

/** What asking for a KTP photo to be read came to. `unread`: the photo shows no NIK or name. */
export type KtpReadOutcome =
  | { readonly kind: 'read'; readonly result: KtpReading }
  | { readonly kind: 'unread' | 'offline' | 'unavailable' };

/** Reads a KTP photo just taken on this device. */
export type KtpReader = (photo: MediaRef) => Promise<KtpReadOutcome>;

/**
 * Whether `nik` is a number a KTP can carry: 16 digits of region (province from 11), birth day (41
 * to 71 for women), month, year and a serial that starts at 0001. A slip in most digits still fits,
 * so the person compares it with the card.
 */
export function isNik(nik: string): boolean {
  const parts = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\d{2}(\d{4})$/.exec(nik);
  if (parts === null) return false;
  const [province, regency, district, day, month, serial] = parts.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return (
    province >= 11 &&
    regency >= 1 &&
    district >= 1 &&
    ((day >= 1 && day <= 31) || (day >= 41 && day <= 71)) &&
    month >= 1 &&
    month <= 12 &&
    serial >= 1
  );
}

/** "9271 0112 0390 0001": in fours, to compare with the card. */
export function formatNik(nik: string): string {
  return nik.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** The digits of what was typed, at most a NIK's. */
export function nikDigits(text: string): string {
  return text.replace(/\D/g, '').slice(0, NIK_LENGTH);
}

/** The words of a name of two letters or more, in capitals without accents. */
function nameWords(name: string): readonly string[] {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((word) => word.length > 1);
}

/**
 * Whether a KTP's name shares no word with the customer's, so the card may be someone else's.
 * Customers are written down by a nickname or half a name, so one word in common is enough, and
 * a start in common counts ("Yohan" for YOHANIS).
 */
export function isOtherName(ktpName: string, customerName: string): boolean {
  const onCard = nameWords(ktpName);
  const known = nameWords(customerName);
  if (onCard.length === 0 || known.length === 0) return false;
  return !known.some((word) =>
    onCard.some((other) =>
      word.length < 3 || other.length < 3
        ? word === other
        : word.startsWith(other) || other.startsWith(word),
    ),
  );
}

/** Letters a text reader gives for the digits of the KTP's NIK typeface. */
const DIGIT_FOR: Readonly<Record<string, string>> = {
  O: '0',
  o: '0',
  D: '0',
  Q: '0',
  I: '1',
  l: '1',
  i: '1',
  L: '1',
  '|': '1',
  '!': '1',
  Z: '2',
  z: '2',
  A: '4',
  S: '5',
  s: '5',
  b: '6',
  G: '6',
  '?': '7',
  T: '7',
  B: '8',
  g: '9',
  q: '9',
};

/** The NIK in a line, letters put right only where at least 10 of its 16 are already digits. */
function nikIn(line: string): string | null {
  const squeezed = line.replace(/^\W*N\s*[I1l]\s*K\W*/i, '').replace(/[\s.:,-]/g, '');
  if (squeezed.length !== NIK_LENGTH || squeezed.replace(/\D/g, '').length < 10) return null;
  const digits = [...squeezed].map((char) => DIGIT_FOR[char] ?? char).join('');
  return isNik(digits) ? digits : null;
}

/** The words printed beside the fields of a KTP, and its heading: never a person's name. */
const PRINTED =
  /^(nik|nama|tempat|tgl|lahir|jenis|kelamin|gol|darah|alamat|rt|rw|kel|desa|kecamatan|agama|status|perkawinan|pekerjaan|kewarganegaraan|berlaku|hingga|provinsi|kabupaten|kota|republik|laki|perempuan|islam|kristen|katolik|katholik|hindu|budha|buddha|wni|kawin|belum|seumur)\b/i;

/** A name as a KTP prints it: capitals, with the marks names and titles carry. */
function nameIn(text: string): string | null {
  const name = text
    .replace(/^[\s:;.,'-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 2 || name.length > MAX_KTP_NAME) return null;
  if (!/^\p{Lu}[\p{Lu} .,'’-]*$/u.test(name) || PRINTED.test(name)) return null;
  return name;
}

/**
 * The NIK and name in the lines read off a KTP, top to bottom. The name follows "Nama" on its line;
 * a reader that takes the labels and the values as two columns gives it on a later line of its own,
 * the first that begins with the colon printed before each value.
 */
export function readKtpLines(lines: readonly string[]): KtpReading {
  let nik: string | null = null;
  for (const line of lines) nik ??= nikIn(line);
  let name: string | null = null;
  for (const [at, line] of lines.entries()) {
    const label = /^\W*nama\b/i.exec(line);
    if (label === null) continue;
    name = nameIn(line.slice(label[0].length));
    for (const later of lines.slice(at + 1)) {
      if (name !== null) break;
      if (/^\s*:/.test(later) && nikIn(later) === null) name = nameIn(later);
    }
    break;
  }
  return { nik, name };
}
