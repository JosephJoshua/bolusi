// What Bolusi calls the phone and the work that staff typed in the old system ("VV Y12", "GNTI
// BATT"). Only what is certain is matched: an unknown word may be other work with its own price, so
// it leaves the whole servisan unmatched, and it is then looked up by its own words alone.
import { phoneKey, type RepairTypeId } from '@bolusi/modules/repair';

/** Makers as the stores shorten them. */
const MAKERS: Readonly<Record<string, string>> = {
  vv: 'vivo',
  op: 'oppo',
  sam: 'samsung',
  rl: 'realme',
  ip: 'iphone',
};

const WORK: readonly (readonly [RegExp, RepairTypeId])[] = [
  [/^(?:layar|lcd|ts|touchscreen)$/, 'screen'],
  [/^(?:batt?|batt?erai|batt?ery|batt?re)$/, 'battery'],
  [/^(?:tcas|cas|charger)$/, 'chargingPort'],
  [/^(?:onoff|vol|volume|power)$/, 'buttons'],
  [/^(?:kamera|camera)$/, 'camera'],
  [/^(?:speaker|spiker|mic|mik|buzzer)$/, 'audio'],
  [/^(?:sof?t?ware|flash)$/, 'software'],
  [/^(?:pola|sandi|frp)$/, 'unlock'],
];
/** Words that say work was done and not which. */
const SAYS_NOTHING = /^(?:ganti|gnti|gti|perb\w*|servi[sc]e?|jasa|dan|konektor)$/;

/** The work a text names, each once and in a fixed order; null when any of it is not known. */
export function repairTypesIn(text: string): RepairTypeId[] | null {
  const words = text
    .toLowerCase()
    .replace(/\bon\s*\/?\s*off\b/g, 'onoff')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !SAYS_NOTHING.test(word));
  const found = new Set<RepairTypeId>();
  for (const word of words) {
    const type = WORK.find(([pattern]) => pattern.test(word))?.[1];
    if (type === undefined) return null;
    found.add(type);
  }
  // "SOFTWARE POLA" is one job: the lock taken off by software.
  if (found.has('unlock')) found.delete('software');
  return found.size === 0 ? null : [...found].sort();
}

export interface Phone {
  readonly brand: string;
  readonly model: string;
}

/** Finds the catalog's phone for what staff typed; null when none, or more than one, is it. */
export function phoneFinder(catalog: readonly Phone[]): (text: string) => Phone | null {
  const byKey = new Map<string, Phone | null>();
  for (const phone of catalog) {
    const key = phoneKey(phone.brand, phone.model);
    byKey.set(key, byKey.has(key) ? null : phone);
  }
  return (text) => {
    const [first = '', ...rest] = text.trim().toLowerCase().split(/\s+/);
    return byKey.get(phoneKey(MAKERS[first] ?? first, rest.join(' '))) ?? null;
  };
}

/** A cancelled servisan that says it was entered twice by mistake ("KETAMBAH 2X"). */
export const saysEnteredTwice = (note: string): boolean =>
  /\b(?:ke\w+|ter\w+|masuk|input)\s+(?:2|dua)\s*(?:x|kali)\b|\bdo[bu]b?[el]+\b/i.test(note);
