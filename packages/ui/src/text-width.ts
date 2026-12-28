/**
 * How wide a text is on one line, worked out from its letters instead of measured on screen, so a
 * component picks a layout that keeps it whole before the first frame. The widths are Inter's, a
 * little wider than Roboto's (Android) and San Francisco's (iPhone): a text said to fit does.
 */

/** Each letter from the space to "~", in hundredths of the font size. */
// prettier-ignore
const REGULAR = [
  28, 29, 47, 63, 64, 98, 64, 30, 36, 36, 50, 66, 29, 46, 29, 36, 63, 41, 61,
  62, 65, 61, 62, 57, 62, 62, 29, 30, 66, 66, 66, 51, 97, 69, 65, 73, 72, 60,
  59, 75, 74, 27, 57, 67, 57, 90, 75, 76, 64, 76, 64, 64, 65, 74, 69, 99, 68,
  68, 63, 36, 36, 36, 47, 46, 32, 56, 61, 57, 61, 58, 37, 61, 59, 24, 24, 55,
  24, 88, 59, 60, 61, 61, 38, 53, 33, 59, 56, 82, 55, 56, 55, 43, 33, 43, 66,
];
// prettier-ignore
const SEMIBOLD = [
  25, 32, 52, 64, 65, 100, 66, 33, 37, 37, 54, 67, 32, 47, 32, 38, 66, 42, 62,
  64, 67, 63, 64, 58, 64, 64, 32, 33, 67, 67, 67, 54, 100, 73, 66, 74, 72, 61,
  59, 75, 75, 28, 58, 70, 57, 92, 76, 77, 65, 77, 65, 65, 66, 74, 73, 102, 72,
  71, 65, 37, 38, 37, 48, 47, 35, 57, 62, 58, 62, 59, 39, 63, 61, 26, 26, 57,
  26, 90, 61, 61, 62, 62, 40, 55, 35, 61, 59, 84, 57, 59, 57, 45, 36, 45, 67,
];
const FIRST = 32;
/** The letters outside that range the app writes: "·", "−", "×", "“". */
const OTHER: Readonly<Record<string, number>> = {
  '\u00a0': 28,
  '\u2060': 0,
  '\u2011': 47,
  '·': 32,
  '−': 67,
  '×': 67,
  '“': 47,
  '”': 47,
};
/** Rounded widths add up a pixel or two short of what is drawn; a little over never breaks a line. */
const SPARE = 1.02;
/** A letter with no width of its own here (an accent, another script). */
const UNKNOWN = 65;

export interface TextShape {
  readonly fontSize: number;
  readonly fontWeight?: string | undefined;
}

/** The width of `text` on one line; of its widest line when it has several. */
export function textWidth(
  text: string,
  { fontSize, fontWeight }: TextShape,
  textScale = 1,
): number {
  const letters = Number(fontWeight ?? 400) >= 600 ? SEMIBOLD : REGULAR;
  let widest = 0;
  for (const line of text.split('\n')) {
    let sum = 0;
    for (const letter of line)
      sum += OTHER[letter] ?? letters[letter.charCodeAt(0) - FIRST] ?? UNKNOWN;
    widest = Math.max(widest, sum);
  }
  return Math.ceil((widest / 100) * fontSize * textScale * SPARE);
}
