import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../src/shared/rupiah.js';

const MAX = 1_000_000_000;

describe('money typed or pasted', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
  });

  test('cents pasted from a sheet or a bank are left off, never read as more rupiah', () => {
    for (const text of [
      '65.000,00',
      '65,000.00',
      '65000.00',
      '65000,5',
      'Rp 65.000,00',
      'Rp65.000,00 ',
    ]) {
      expect(parseRupiah(text, MAX), text).toBe(65_000);
    }
    expect(parseRupiah('1.250.000,75', MAX)).toBe(1_250_000);
    expect(groupedRupiah('65.000,00')).toBe('65.000');
  });

  test('thousands and an amount being typed or erased read as before', () => {
    expect(parseRupiah('650.000', MAX)).toBe(650_000);
    expect(parseRupiah('1,250,000', MAX)).toBe(1_250_000);
    // "650.000" with its last digits erased, and a digit typed after a grouped amount.
    expect(parseRupiah('650.00', MAX)).toBe(65_000);
    expect(parseRupiah('650.0', MAX)).toBe(6_500);
    expect(parseRupiah('1.250.00', MAX)).toBe(125_000);
    expect(parseRupiah('65.0001', MAX)).toBe(650_001);
    expect(parseRupiah('', MAX)).toBeNull();
    expect(acceptsRupiahText('9.999.999.999', MAX)).toBe(false);
  });

  test('typed digit by digit, an amount never loses one', () => {
    let shown = '';
    for (const digit of '1234567') shown = groupedRupiah(`${shown}${digit}`);
    expect(shown).toBe('1.234.567');
    for (const left of ['123.456', '12.345', '1.234', '123']) {
      shown = groupedRupiah(shown.slice(0, -1));
      expect(shown).toBe(left);
    }
  });
});
