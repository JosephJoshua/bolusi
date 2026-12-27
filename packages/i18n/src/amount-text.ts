/**
 * Cents at the end, as a sheet or a bank writes an amount: "65.000,00", "65,000.00", "65000.00".
 * Thousands are always in threes, so one or two digits after the last mark are cents where another
 * mark or four plain digits stand before it. "650.00" alone is not: it is "650.000" being erased.
 */
const CENTS = /(?:\.\d{3},|,\d{3}\.|(?<![\d.,])\d{4,}[.,])\d{1,2}(?!\d)\D*$/;

/** The digits of the whole rupiah in what was typed or pasted, cents left out; empty for none. */
export function amountDigits(text: string): string {
  const whole = CENTS.test(text) ? text.replace(/[.,]\d{1,2}\D*$/, '') : text;
  return whole.replace(/\D/g, '');
}
