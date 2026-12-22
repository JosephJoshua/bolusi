import { describe, expect, it } from 'vitest';

import { holdLastWord } from '../src/index.js';

describe('holdLastWord', () => {
  it('holds a short last word to the word before it', () => {
    expect(holdLastWord('Samsung Galaxy A12')).toBe('Samsung Galaxy\u00A0A12');
  });

  it('leaves two words that would not fit a narrow column', () => {
    expect(holdLastWord('Ganti layar (Original)')).toBe('Ganti layar (Original)');
  });

  it('lets the last fact of a line stand alone', () => {
    expect(holdLastWord('Yohanis Mandowen · K7Q-0031')).toBe('Yohanis Mandowen · K7Q-0031');
  });

  it('leaves short labels and long last words free to wrap', () => {
    expect(holdLastWord('Tutup kas')).toBe('Tutup kas');
    expect(holdLastWord('Belum dapat disinkronkan')).toBe('Belum dapat disinkronkan');
  });
});
