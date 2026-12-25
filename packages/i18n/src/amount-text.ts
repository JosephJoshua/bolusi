// Rupiah has no cents, but a bank's page and Excel copy an amount with them: "1.250.000,00", or
// "1,250,000.00" set in English. Only a pasted amount looks so: a field groups its digits as they
// are typed with one kind of separator, and two digits never follow its last.
const WITH_CENTS = /^\D*(?:\d{1,3}(?:(?:\.\d{3})+,|(?:,\d{3})+\.)|\d{4,}[.,])\d{2}\D*$/;

/** The digits of the whole rupiah in what was typed or pasted, cents left out; empty for none. */
export function amountDigits(text: string): string {
  const whole = WITH_CENTS.test(text) ? text.replace(/[.,]\d{2}\D*$/, '') : text;
  return whole.replace(/\D/g, '');
}
