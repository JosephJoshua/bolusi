// A percentage kept in hundredths of a percent, so 0,24% is the whole number 24 and money worked
// out from it never rests on a fraction. Typed and shown with a comma.

/** A rate as typed: "0,24" or "4" percent to hundredths; null when not a rate up to `max`. */
export function hundredthsFromText(text: string, max: number): number | null {
  const typed = text.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(typed)) return null;
  const rate = Math.round(Number(typed) * 100);
  return rate <= max ? rate : null;
}

/** A rate for a field or a line: 24 → "0,24", 400 → "4". */
export function hundredthsText(rate: number): string {
  const whole = Math.floor(rate / 100);
  const rest = rate % 100;
  if (rest === 0) return String(whole);
  return `${whole},${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}
