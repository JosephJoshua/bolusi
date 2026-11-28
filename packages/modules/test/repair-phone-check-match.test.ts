// What the check of the phones shares between phone and PC: which rows a typed number or name
// keeps, and what the ticks record.
import { describe, expect, test } from 'vitest';

import { checkMatches, checkResult } from '../src/repair/phone-check.js';

const row = {
  ticketNumber: 'K7Q-0042',
  customerName: 'Petrus Yikwa',
  deviceBrand: 'Xiaomi',
  deviceModel: 'Redmi Note 12',
};

describe('a typed number or name on the shelf', () => {
  test('digits find a part of the servisan number, without its letters or dash', () => {
    expect(checkMatches(row, '42')).toBe(true);
    expect(checkMatches(row, '0042')).toBe(true);
    expect(checkMatches(row, '43')).toBe(false);
  });

  test('words find the number, the customer or the model, case and spacing aside', () => {
    expect(checkMatches(row, 'k7q-00')).toBe(true);
    expect(checkMatches(row, '  petrus ')).toBe(true);
    expect(checkMatches(row, 'redmi  note')).toBe(true);
    expect(checkMatches(row, 'samsung')).toBe(false);
    expect(checkMatches(row, '')).toBe(true);
  });
});

test('the ticks record the listed phones as found, and the rest as not found', () => {
  expect(checkResult([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Set(['c', 'gone']))).toEqual({
    found: ['c'],
    missing: ['a', 'b'],
  });
});
