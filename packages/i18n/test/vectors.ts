// The 07-i18n §5.4 golden vectors, defined once and executed twice: on Node (stage 4) and on the
// Hermes VM (stage 6, release-blocking). Hermes ships only a subset of Intl, so a vector that is
// green on Node proves nothing about the device — hence the shared definition and the standalone
// Hermes entry next to this file.
import { storeTime } from '@bolusi/schemas';
import {
  formatDate,
  formatMoney,
  formatNumber,
  formatTime,
  initI18n,
  setLocale,
  t,
  type Locale,
} from '../src/index.js';

export interface VectorResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

/**
 * 2026-07-14 14:30 on the store's clock (WIT). §5.2 renders on the store's clock whatever the
 * device's time zone, so the vectors are identical under any CI or device TZ.
 */
export const VECTOR_INSTANT_MS = storeTime(2026, 7, 14, 14, 30);

export function runI18nVectors(): VectorResult[] {
  initI18n({ locale: 'id' });

  const results: VectorResult[] = [];
  const check = (name: string, expected: string, actual: string) => {
    results.push({ name, expected, actual, ok: actual === expected });
  };

  // Money is locale-independent by design (§5.1) — assert it in both locales.
  for (const locale of ['id', 'en'] satisfies Locale[]) {
    setLocale(locale);
    check(`formatMoney(250000) [${locale}]`, 'Rp\u00A0250.000', formatMoney(250000));
    check(`formatDate(2026-07-14) [${locale}]`, '14/07/2026', formatDate(VECTOR_INSTANT_MS));
  }

  setLocale('id');
  check('formatMoney(0)', 'Rp\u00A00', formatMoney(0));
  // A negated zero (`-paid` with nothing paid) never reads −Rp 0.
  check('formatMoney(-0)', 'Rp\u00A00', formatMoney(-0));
  check('formatMoney(1500500)', 'Rp\u00A01.500.500', formatMoney(1500500));
  check('formatMoney(-50000)', '\u2212Rp\u00A050.000', formatMoney(-50000));
  check('formatTime(14:30) [id]', '14.30', formatTime(VECTOR_INSTANT_MS));
  check('formatNumber(1234567) [id]', '1.234.567', formatNumber(1234567));

  setLocale('en');
  check('formatTime(14:30) [en]', '14:30', formatTime(VECTOR_INSTANT_MS));
  check('formatNumber(1234567) [en]', '1,234,567', formatNumber(1234567));

  // The plural vector: proves ICU plural selection works, which depends on Intl.PluralRules.
  // If THIS is the vector that fails on Hermes, the §2 contingency applies — add
  // @formatjs/intl-pluralrules (and nothing else from FormatJS) and re-run.
  check(
    't(auth.pin.attemptsLeft, {count: 1}) [en]',
    '1 try left.',
    t('auth.pin.attemptsLeft', { count: 1 }),
  );

  setLocale('id');
  return results;
}
