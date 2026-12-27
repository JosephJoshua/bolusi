import { describe, expect, test } from 'vitest';

import { amountDigits } from '../src/amount-text.js';

describe('the whole rupiah in typed or pasted text', () => {
  test.each([
    'Rp 1.250.000,00',
    '1.250.000,00',
    '1,250,000.00',
    'IDR 1,250,000.00',
    'Rp 1.250.000,-',
    '1250000,00',
    '1250000.00',
    '1.250.000',
    '1250000',
  ])('%s is 1250000', (text) => {
    expect(amountDigits(text)).toBe('1250000');
  });

  // What a field shows after one more digit, or one taken back, in either language.
  test.each([
    ['650.0001', '6500001'],
    ['650.00', '65000'],
    ['1.250.00', '125000'],
    ['1,250,00', '125000'],
    ['Rp 1.250.00', '125000'],
    ['1.25', '125'],
    ['0', '0'],
    ['', ''],
    ['abc', ''],
  ])('typing %s keeps %s', (text, digits) => {
    expect(amountDigits(text)).toBe(digits);
  });
});
