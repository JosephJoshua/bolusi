/**
 * Breaks what a lesson says into lines where a person would pause, so a phrase, a name or a
 * button's words are never torn apart for want of a few pixels. A sentence begins on its own line.
 */

/** Joins what comes after it to what came before: a pause goes before one, never after. */
const JOINS = new Set(
  'dan atau lalu untuk dari dengan ke di kepada sebagai supaya sebelum setelah saat jika sampai lewat bersama yang karena agar tanpa oleh'.split(
    ' ',
  ),
);
/** Leans on the word after it. */
const LEANS = new Set(
  'sudah belum tidak akan ingin dapat bisa harus sering semua setiap hanya juga ini ia sedang mulai'.split(
    ' ',
  ),
);
/** Starts what is to be done, so what follows is a button's or an answer's own name. */
const PRESSES = new Set(['Tekan', 'tekan', 'Pilih', 'pilih']);

const isName = (word: string): boolean => /^\p{Lu}/u.test(word);

/** How bad a break between two words is: 0 at a pause, the more the closer they belong. */
function torn(words: readonly string[], at: number): number {
  const before = words[at - 1]!;
  const after = words[at]!;
  if (/[,:;]$/.test(before)) return 0;
  const word = before.toLowerCase();
  if (JOINS.has(word)) return 180;
  // What is pressed goes on its own line rather than in two.
  if (PRESSES.has(before)) return 4;
  if (words.slice(0, at).some((earlier) => PRESSES.has(earlier))) return 120;
  if (/^(?:\d+|satu)$/.test(before)) return 180;
  if (isName(before) && isName(after) && at > 1) return 180;
  if (JOINS.has(after.toLowerCase())) return 2;
  if (LEANS.has(word)) return 18;
  return 12;
}

const NARROW = /[iIljtfr.,:;'!()|\u00a0 -]/u;
const WIDE = /[mwMW\p{Lu}]/u;

/** About how wide a bold line is, a little over rather than under, as phones differ in their letters. */
export const lineWidth = (line: string, fontSize: number): number =>
  [...line].reduce((sum, letter) => {
    if (NARROW.test(letter)) return sum + 0.36;
    return sum + (WIDE.test(letter) ? 0.78 : 0.6);
  }, 0) * fontSize;

function broken(sentence: string, width: number, fontSize: number): string {
  if (lineWidth(sentence, fontSize) <= width) return sentence;
  const words = sentence.split(' ');
  // The best way to set the first `count` words: fewest lines first, then the gentlest breaks.
  const best: { readonly cost: number; readonly from: number }[] = [{ cost: 0, from: 0 }];
  for (let count = 1; count <= words.length; count += 1) {
    let least = { cost: Infinity, from: count - 1 };
    for (let from = count - 1; from >= 0; from -= 1) {
      const length = lineWidth(words.slice(from, count).join(' '), fontSize);
      // A word longer than the line is for the screen itself to break.
      if (length > width && from < count - 1) break;
      const empty = Math.max(0, 1 - length / width);
      const cost = best[from]!.cost + 100 + 130 * empty ** 3 + (from === 0 ? 0 : torn(words, from));
      if (cost < least.cost) least = { cost, from };
    }
    best.push(least);
  }
  const lines: string[] = [];
  for (let end = words.length; end > 0; end = best[end]!.from) {
    lines.unshift(words.slice(best[end]!.from, end).join(' '));
  }
  return lines.join('\n');
}

/** What a lesson says, in lines for a box this wide. */
export const lessonLines = (text: string, width: number, fontSize: number): string =>
  text
    .replace(/([.?!]) (?=\S)/gu, '$1\n')
    .split('\n')
    .map((sentence) => broken(sentence, width, fontSize))
    .join('\n');
