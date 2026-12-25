// Typing money in whole rupiah, shared by every module's amount fields.
import { formatMoney, formatNumber } from '@bolusi/i18n';

/**
 * Cents at the end, as a sheet or a bank writes an amount: "65.000,00", "65,000.00", "65000.00".
 * Thousands are always in threes, so one or two digits after the last mark are cents where another
 * mark or four plain digits stand before it. "650.00" alone is not: it is "650.000" being erased.
 */
const CENTS = /(?:\.\d{3},|,\d{3}\.|(?<![\d.,])\d{4,}[.,])\d{1,2}(?!\d)\D*$/;

/** The digits of an amount in whole rupiah, cents left off. */
export function rupiahDigits(text: string): string {
  const cents = CENTS.test(text);
  return (cents ? text.replace(/[.,]\d{1,2}\D*$/, '') : text).replace(/\D/g, '');
}

/**
 * Whole rupiah from what was typed ("650.000", "Rp 650000"); null when there are no digits or the
 * amount is more than `max`.
 */
export function parseRupiah(text: string, max: number): number | null {
  const digits = rupiahDigits(text);
  if (digits === '') return null;
  const value = Number(digits);
  return value <= max ? value : null;
}

/** Whether a keystroke in an amount field should be kept: a too-long amount is not typed at all. */
export function acceptsRupiahText(text: string, max: number): boolean {
  return rupiahDigits(text) === '' || parseRupiah(text, max) !== null;
}

/** Typed digits as rupiah ("Rp 50.000"); an emptied field stays empty rather than "Rp 0". */
export function rupiahFieldText(digits: string, max: number): string {
  const amount = parseRupiah(digits, max);
  return amount === null ? '' : formatMoney(amount);
}

/** What was typed, with thousands dots as it is typed ("650.000"); empty stays empty. */
export function groupedRupiah(text: string): string {
  const digits = rupiahDigits(text);
  return digits === '' ? '' : formatNumber(Number(digits));
}
