// Where what a lesson says breaks into lines (src/repair/lesson-lines.ts).
import { expect, test } from 'vitest';

import { lessonLines, lineWidth } from '../src/repair/lesson-lines.js';

const SIZE = 18;
/** What the strip has for its words on phones from 320 to 412 px wide. */
const WIDTHS = [228, 268, 298, 320];
const lines = (text: string, width: number) => lessonLines(text, width, SIZE).split('\n');

test('a sentence begins on its own line, and one that fits is left whole', () => {
  expect(lines('Bagus! Tekan Lanjut.', 298)).toEqual(['Bagus!', 'Tekan Lanjut.']);
});

test.each(WIDTHS)('at %i px a line never ends on a word that joins the next', (width) => {
  for (const text of [
    'Beri tahu Yohana kapan HP selesai.',
    'Pilih supplier yang mengirim barang ini ke toko.',
    'Hitung uang di laci, lalu tulis jumlahnya di sini.',
    'Foto KTP karyawan dan simpan untuk toko.',
  ]) {
    const broken = lines(text, width);
    expect(broken.join(' ')).toBe(text);
    for (const line of broken) expect(lineWidth(line, SIZE)).toBeLessThanOrEqual(width);
    for (const line of broken.slice(0, -1)) {
      expect(line).not.toMatch(/ (?:dan|yang|di|ke|untuk|lalu)$/u);
    }
  }
});

test('a line breaks at the comma when both halves fit', () => {
  expect(lines('Hitung uang di laci, lalu tulis jumlahnya.', 298)).toEqual([
    'Hitung uang di laci,',
    'lalu tulis jumlahnya.',
  ]);
});

test("a button's name is kept together where it fits a line of its own", () => {
  expect(lines('Lalu tekan Sudah dicoba pelanggan.', 268)).toEqual([
    'Lalu tekan',
    'Sudah dicoba pelanggan.',
  ]);
});
