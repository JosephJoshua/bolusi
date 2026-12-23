import { describe, expect, it } from 'vitest';

import { holdLastWord, holdSeparators } from '../src/index.js';

describe('holdLastWord', () => {
  it('holds a short last word to the word before it', () => {
    expect(holdLastWord('Samsung Galaxy A12')).toBe('Samsung Galaxy\u00A0A12');
  });

  it('leaves two words that would not fit a narrow column', () => {
    expect(holdLastWord('Ganti layar (Original)')).toBe('Ganti layar (Original)');
  });

  it('leaves the first of three words company', () => {
    expect(holdLastWord('Tekan Selesai hitung')).toBe('Tekan Selesai hitung');
    expect(holdLastWord('Lalu tekan Selesai hitung')).toBe('Lalu tekan Selesai hitung');
    expect(holdLastWord('Lalu tekan tombol Simpan')).toBe('Lalu tekan tombol\u00A0Simpan');
  });

  it('keeps a single letter with its hyphen', () => {
    expect(holdLastWord('Konektor cas Type-C Oppo A57/A77')).toBe(
      'Konektor cas Type-\u2060C Oppo\u00A0A57/A77',
    );
    expect(holdLastWord('Semua Samsung A-series yang lama')).toContain('A-\u2060series');
    expect(holdLastWord('Tidak boleh di-reset sekarang juga')).toContain('di-reset');
  });

  it('lets the last fact of a line stand alone', () => {
    expect(holdLastWord('Yohanis Mandowen · K7Q-0031')).toBe('Yohanis Mandowen\u00A0· K7Q-0031');
  });

  it('never starts a line with the "·" between two facts', () => {
    expect(holdLastWord('Oppo A3s · Toko')).toBe('Oppo A3s\u00A0· Toko');
    expect(holdSeparators('redmi note 8 · 2 pcs')).toBe('redmi note\u00A08\u00A0· 2 pcs');
    expect(holdSeparators('Oppo A3s · Toko Sorong · Lunas')).toBe(
      'Oppo A3s\u00A0· Toko Sorong\u00A0· Lunas',
    );
  });

  it('leaves short labels and long last words free to wrap', () => {
    expect(holdLastWord('Tutup kas')).toBe('Tutup kas');
    expect(holdLastWord('Belum dapat disinkronkan')).toBe('Belum dapat disinkronkan');
  });
});
