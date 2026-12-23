// Number, currency, date formatting (07-i18n §5). This module is the single formatting
// authority: UI code never calls `Intl` directly, and the shared ESLint config fails any
// `new Intl.` outside this package. All inputs are ms-epoch integers or integer IDR.
import { STORE_UTC_OFFSET_MS } from '@bolusi/schemas';

import { getLocale } from './instance.js';
import { INTL_LOCALE_TAG, type Locale } from './locale.js';
import { t } from './t.js';

/** Intl inserts U+00A0 after `Rp`; thermal printers and cheap Android font fallbacks mangle it. */
const MINUS = '\u2212';
const NBSP = / /g;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function tagFor(locale: Locale): string {
  return INTL_LOCALE_TAG[locale];
}

// Intl formatter construction is expensive; build each at most once.
const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const timeFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * §5.1: money is locale-independent by design — `Rp` + `id-ID` grouping in every locale, so a
 * figure always matches the printed receipt and never turns into `IDR 250,000` under the `en`
 * toggle. The explicit fraction-digit options are mandatory: CLDR's IDR defaults must not be
 * trusted (FR-1160 — never `Rp 250.000,00`).
 */
const moneyFormat = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

function numberFormatFor(locale: Locale): Intl.NumberFormat {
  const tag = tagFor(locale);
  let format = numberFormats.get(tag);
  if (format === undefined) {
    format = new Intl.NumberFormat(tag);
    numberFormats.set(tag, format);
  }
  return format;
}

function dateFormatFor(locale: Locale): Intl.DateTimeFormat {
  const tag = tagFor(locale);
  let format = dateFormats.get(tag);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(tag, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });
    dateFormats.set(tag, format);
  }
  return format;
}

function timeFormatFor(locale: Locale): Intl.DateTimeFormat {
  const tag = tagFor(locale);
  let format = timeFormats.get(tag);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(tag, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    });
    timeFormats.set(tag, format);
  }
  return format;
}

/**
 * Integer IDR → `Rp 250.000`. Identical in every locale (§5.1). Below zero it takes a true minus
 * sign, `−Rp 50.000`, so it matches the `+Rp`/`−Rp` the app writes itself and never reads as a dash.
 * "Rp" and the figure are joined by a non-breaking space, so an amount inside a sentence moves to
 * the next line whole instead of leaving "Rp" behind. The dot-matrix printer folds both back to ASCII.
 */
export function formatMoney(amountIdr: number): string {
  // `+ 0` turns -0 (a negated zero: `-paid` with nothing paid) into 0, which Intl prints unsigned.
  return moneyFormat
    .format(amountIdr + 0)
    .replace(/\s+/, '\u00A0')
    .replace(/^-/, MINUS);
}

/** A change in money: `+Rp 5.000` or `−Rp 5.000`. Zero has no sign. */
export function formatSignedMoney(amountIdr: number): string {
  return amountIdr > 0 ? `+${formatMoney(amountIdr)}` : formatMoney(amountIdr);
}

/**
 * A phone number as people read it aloud: `0812-3456-7890`. Indonesian mobile numbers group in
 * fours from the front; `+62` and `62` become `0`. Anything else (a landline, a short code, a
 * foreign number) is shown as typed, so nothing a person entered is ever lost.
 */
export function formatPhone(phone: string): string {
  const compact = phone.replace(/[\s.-]/g, '');
  if (!/^\+?\d+$/.test(compact)) return phone;
  const digits = compact.replace(/^\+?62/, '0');
  if (!/^08\d{8,11}$/.test(digits)) return phone;
  return [digits.slice(0, 4), digits.slice(4, 8), digits.slice(8)].join('-');
}

/**
 * A plain hyphen held to the next character by a word joiner (U+2060), so no line breaks after it.
 * Not the non-breaking hyphen U+2011: the app font has no glyph for it, so it drew from a fallback
 * font with wide gaps ("PO - W4M - 0002") and the same code looked different from screen to screen.
 */
const JOINED_HYPHEN = '-\u2060';

/**
 * A number or code written on screen (a phone, an IMEI, a servisan code like `K7Q-0039`) that may
 * only wrap where its words do: the spaces and hyphens before its digits become non-breaking,
 * so a large font moves the whole value to the next line instead of splitting it ("0812-3456-" /
 * "7890"), and a date stays whole after its slashes ("20/07/20" / "26") while its time may still
 * move to the next line ("20/07/2026" / "13.00"). A code's letter groups stay
 * joined too ("PO-W4M-0002"). Spaces only join digit to digit, so "Servisan K7Q-0039" can still
 * wrap before the code. Screen text only: the dot-matrix codepage has no word joiner, so slips print
 * `formatPhone` as it is.
 */
/** The space after a date's year ("20/07/2026 13.00") stays a break: the time may wrap. */
const DATE_END = /(^|[^\d])\d{1,2}\/\u2060?\d{1,2}\/\u2060?\d{4}$/;
function endsWithDate(text: string): boolean {
  return DATE_END.test(text);
}

export function keepNumbersWhole(text: string): string {
  return text
    .replace(/(\d) (?=\d)/g, (match, digit: string, at: number, whole: string) =>
      endsWithDate(whole.slice(0, at + 1)) ? match : `${digit}\u00A0`,
    )
    .replace(/([A-Z0-9])-(?=[A-Z0-9]*\d)/g, `$1${JOINED_HYPHEN}`)
    .replace(/(\d)\/(?=\d)/g, '$1/\u2060');
}

/** A hyphen between a word and a single letter ("Type-C", "A-series"), one word; not a code's. */
const LETTER_HYPHEN =
  /(?<=(?:^|[^\p{L}\p{N}])\p{L})-(?=\p{Ll}{2})|(?<=\p{Ll}{2})-(?=\p{L}(?:$|[^\p{L}\p{N}\u2060]))/gu;

/**
 * A "·" between two facts holds to the fact before it, as in `joinFactsWhole`: a line that wraps
 * never starts with one. A model's number ("Redmi Note 8 · 2 pcs") holds to its name too, or it would
 * start the next line and read as part of the fact after it. Screen text only, as for
 * `keepNumbersWhole`.
 */
export function holdSeparators(text: string): string {
  return text.replace(/(?:(?<=\p{L}) (\d{1,3}))? · /gu, (_, model: string | undefined) =>
    model === undefined ? '\u00A0· ' : `\u00A0${model}\u00A0· `,
  );
}

/**
 * Text long enough to wrap whose last word is short, held to the word before it by a no-break
 * space, so the word never stands alone on the last line ("Samsung Galaxy" / "A12"). Shared text
 * components apply it. The two together are no longer than one long word, so they still fit a narrow
 * column. Of three words, only a very short last one is held: another would leave the first word
 * alone on its line instead ("Tekan" / "Selesai hitung"). A fact after a "·" may stand alone, as
 * `joinFactsWhole` has it. A hyphen beside a single letter never ends a line ("Type-" / "C"). Screen
 * text only, as for `keepNumbersWhole`.
 */
export function holdLastWord(joined: string): string {
  const text = holdSeparators(joined);
  if (text.length < 16) return text;
  const few = text.trim().split(/\s+/).length <= 3;
  return text
    .replace(LETTER_HYPHEN, JOINED_HYPHEN)
    .replace(/(?<=(?:^|\s)(\S+)) (\S{1,10})$/u, (space, before: string, last: string) =>
      before !== '·' && before.length + last.length <= 12 && (!few || last.length <= 4)
        ? `\u00A0${last}`
        : space,
    );
}

/**
 * A code written on screen (an order number such as `PO-W4M-0002`) that never wraps inside
 * itself: its hyphens become non-breaking, and a word joiner follows each slash (a supplier's
 * `INV/TSJ-ABP/2026/11/000123`). Screen text only, as for `keepNumbersWhole`.
 */
export function keepCodeWhole(code: string): string {
  return code.replace(/-(?!\u2060)/g, JOINED_HYPHEN).replace(/\/(?!\u2060)/g, '/\u2060');
}

/**
 * Short facts written on one line ("Samsung Galaxy A54 · Budi Santoso") that may wrap only between
 * facts, never inside one: a large font moves "Budi Santoso" whole to the next line instead of
 * leaving "Budi" behind. A date's time may still move to the next line. The separator holds to the
 * fact before it, so a broken line ends with "·" and the next never starts with one. Screen text
 * only, as for `keepNumbersWhole`.
 */
export function joinFactsWhole(facts: readonly string[], longest = 27): string {
  return facts
    .filter((fact) => fact !== '')
    .map((fact) =>
      // A fact longer than `longest` (a reason, a phrase) may not fit a narrow column: it still
      // wraps between its words.
      fact.length > longest
        ? keepNumbersWhole(fact)
        : keepNumbersWhole(fact).replace(/ /g, (space, at: number, whole: string) =>
            endsWithDate(whole.slice(0, at)) ? space : '\u00A0',
          ),
    )
    .join('\u00A0· ');
}

/** Counts and quantities, never money — active-locale grouping (§5.2). */
export function formatNumber(value: number): string {
  return numberFormatFor(getLocale()).format(value).replace(NBSP, ' ');
}

const SHORT_UNITS = {
  id: [
    [1e12, 'T'],
    [1e9, 'M'],
    [1e6, 'jt'],
    [1e3, 'rb'],
  ],
  en: [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ],
} as const;

/**
 * An amount shortened for a chart's axis, where room is tight: `1,2 jt`, `350 rb`, `12`. Never for
 * a figure itself, which is always written in full. One decimal at most; Rp is left to the chart's
 * title.
 */
export function formatShortAmount(value: number): string {
  const units = SHORT_UNITS[getLocale() === 'en' ? 'en' : 'id'];
  const size = Math.abs(value);
  for (const [base, unit] of units) {
    if (size >= base) {
      const shown = Math.round((value / base) * 10) / 10;
      return `${formatNumber(shown)}\u00A0${unit}`;
    }
  }
  return formatNumber(Math.round(value));
}

/**
 * Dates and times read on the store's clock (WIT), whatever time zone the device's own clock is
 * set to: the same day and hour the store day, Kas day and late minutes are counted in. The
 * formatters work in UTC on the instant moved by the store's offset, which every engine supports.
 */
function onStoreClock(msEpoch: number): number {
  return msEpoch + STORE_UTC_OFFSET_MS;
}

/** ms-epoch → `14/07/2026`, on the store's clock. Day-first in both locales (§5.2). */
export function formatDate(msEpoch: number): string {
  return dateFormatFor(getLocale()).format(onStoreClock(msEpoch)).replace(NBSP, ' ');
}

/** ms-epoch → `14.30` (id) / `14:30` (en), on the store's clock. 24-hour clock (§5.2). */
export function formatTime(msEpoch: number): string {
  return timeFormatFor(getLocale()).format(onStoreClock(msEpoch)).replace(NBSP, ' ');
}

/** ms-epoch → `14/07/2026 14.30` (§5.2). */
export function formatDateTime(msEpoch: number): string {
  return `${formatDate(msEpoch)} ${formatTime(msEpoch)}`;
}

/** The store-clock calendar day of an instant, as a whole count of days since the epoch. */
function storeDayNumber(msEpoch: number): number {
  return Math.floor(onStoreClock(msEpoch) / DAY_MS);
}

const MONTH_KEYS = [
  'core.time.month.m01',
  'core.time.month.m02',
  'core.time.month.m03',
  'core.time.month.m04',
  'core.time.month.m05',
  'core.time.month.m06',
  'core.time.month.m07',
  'core.time.month.m08',
  'core.time.month.m09',
  'core.time.month.m10',
  'core.time.month.m11',
  'core.time.month.m12',
] as const;

/**
 * A day as people say it, on the store's clock: `Hari ini`, `Kemarin`, `Besok`, `14 Des`, and
 * `14 Des 2025` only for another year. Every day on a screen goes through this; a printed paper,
 * a sheet or a message read later keeps `formatDate`. Month names come from the catalog: Hermes'
 * Intl month names are not relied on.
 */
export function formatDay(msEpoch: number, now: number = Date.now()): string {
  const days = storeDayNumber(now) - storeDayNumber(msEpoch);
  if (days === 0) return t('core.time.today');
  if (days === 1) return t('core.time.yesterday');
  if (days === -1) return t('core.time.tomorrow');
  return formatShortDate(msEpoch, now);
}

/**
 * `14 Des`, and `14 Des 2025` for another year, never "Hari ini": for a column of times that must
 * all read one way once any of them is older than yesterday.
 */
export function formatShortDate(msEpoch: number, now: number = Date.now()): string {
  const at = new Date(onStoreClock(msEpoch));
  const month = t(MONTH_KEYS[at.getUTCMonth()] ?? 'core.time.month.m01');
  const day = `${String(at.getUTCDate())}\u00A0${month}`;
  return at.getUTCFullYear() === new Date(onStoreClock(now)).getUTCFullYear()
    ? day
    : `${day}\u00A0${String(at.getUTCFullYear())}`;
}

/** `Hari ini 14.30`, `14 Des 09.05`: `formatDay` with the time, never split between the two. */
export function formatDayTime(msEpoch: number, now: number = Date.now()): string {
  return t('core.time.dayTime', {
    day: formatDay(msEpoch, now),
    time: formatTime(msEpoch),
  }).replaceAll(' ', '\u00A0');
}

/** A word that starts a label read inside a sentence: "Dikirim hari ini", not "Dikirim Hari ini". */
function inText(text: string): string {
  return text.charAt(0).toLocaleLowerCase() + text.slice(1);
}

/** `formatDay` inside a sentence: "Jatuh tempo besok", "Dikirim 14 Des". */
export function formatDayInText(msEpoch: number, now: number = Date.now()): string {
  return inText(formatDay(msEpoch, now));
}

/** `formatDayTime` inside a sentence: "Dibayar kemarin 14.30". */
export function formatDayTimeInText(msEpoch: number, now: number = Date.now()): string {
  return inText(formatDayTime(msEpoch, now));
}

/**
 * §5.3: `Intl.RelativeTimeFormat` is unreliable on Hermes and is never used — relative time is
 * catalog copy instead. Callers compute `deltaMs` server-relative (api/01-sync §7); raw
 * device-clock arithmetic is not a valid input.
 */
export function formatRelative(deltaMs: number): string {
  const elapsed = Math.max(0, deltaMs);
  if (elapsed < MINUTE_MS) return t('core.time.justNow');
  if (elapsed < HOUR_MS)
    return t('core.time.minutesAgo', { count: Math.floor(elapsed / MINUTE_MS) });
  if (elapsed < DAY_MS) return t('core.time.hoursAgo', { count: Math.floor(elapsed / HOUR_MS) });
  return t('core.time.daysAgo', { count: Math.floor(elapsed / DAY_MS) });
}

/**
 * Durations such as PIN-lockout waits (§5.3). Rounded up: a wait must never be under-promised.
 */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / SECOND_MS));
  if (seconds < 60) return t('core.time.durationSeconds', { count: seconds });
  return t('core.time.durationMinutes', { count: Math.ceil(seconds / 60) });
}
