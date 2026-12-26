// What is typed into a rupiah field, read the way it was meant (money/amount-text.ts).
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { amountOf, caretIn, editAmount } from '../src/money/amount-text.js';
import { digitsText } from '../src/money/payment-entry.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

/** Types `text` a key at a time into an empty field, as the field shows it back after each. */
function typed(text: string): { digits: string; shown: string } {
  let digits = '';
  let shown = '';
  for (const key of text) {
    const edit = editAmount(shown, digits, shown + key);
    if (edit === null) continue;
    digits = edit.digits;
    shown = edit.keep ?? digitsText(digits);
  }
  return { digits, shown };
}

describe('pasted whole', () => {
  test.each([
    ['1500000', '1500000'],
    ['1.500.000', '1500000'],
    ['1,500,000', '1500000'],
    ['1.500.000,00', '1500000'],
    ['1,500,000.00', '1500000'],
    ['1500000.5', '1500000'],
    ['1500000,50', '1500000'],
    ['Rp 1.500.000,-', '1500000'],
    ['Rp50.000', '50000'],
    ['1.5jt', '1500000'],
    ['1,5 juta', '1500000'],
    ['2jt', '2000000'],
    ['50rb', '50000'],
    ['50 ribu', '50000'],
    ['50k', '50000'],
    ['7,5 k', '7500'],
    ['7,5rb', '7500'],
    ['1.250rb', '1250000'],
  ])('%s', (text, digits) => {
    expect(amountOf(text).digits).toBe(digits);
  });

  test.each(['1.5', '10.00', '50abc', '1.250jt', '1.2.3', '-5000', 'jt'])(
    '%s reads two ways or none: no amount, and the text stays to be corrected',
    (text) => {
      expect(amountOf(text)).toEqual({ digits: '', keep: text });
    },
  );
});

describe('typed a key at a time', () => {
  test.each([
    ['1500000', '1500000', '1.500.000'],
    ['1.500.000', '1500000', '1.500.000'],
    ['1.500.000,00', '1500000', '1.500.000,00'],
    ['1.5jt', '1500000', '1.500.000'],
    ['50rb', '50000', '50.000'],
    ['50ribu', '50000', '50.000'],
  ])('%s', (text, digits, shown) => {
    expect(typed(text)).toEqual({ digits, shown });
  });

  test('a digit added to or taken from a grouped amount moves its dots along', () => {
    expect(editAmount('1.500.000', '1500000', '1.500.0000')?.digits).toBe('15000000');
    expect(editAmount('1.500.000', '1500000', '1.500.00')?.digits).toBe('150000');
    expect(editAmount('1.500', '1500', '1500')?.digits).toBe('1500');
    expect(editAmount('1.500', '1500', '1.500000')?.digits).toBe('1500000');
    expect(editAmount('', '', '')).toEqual({ digits: '', keep: null });
  });

  test('a text pasted over a grouped amount is read as it stands', () => {
    expect(editAmount('1.500', '1500', '1.5')).toEqual({ digits: '', keep: '1.5' });
    expect(editAmount('1.500.000', '1500000', '1.500')?.digits).toBe('1500');
    expect(editAmount('1.500.000', '1500000', '1.700.000')?.digits).toBe('1700000');
    expect(editAmount('1.500.000', '1500000', '50')?.digits).toBe('50');
  });
});

test('digits typed after a unit are no larger amount: "1jt500" stays to be made clear', () => {
  const read = editAmount('', '', '1jt')!;
  expect(read).toMatchObject({ digits: '1000000', keep: null });
  expect(editAmount('1.000.000', '1000000', '1.000.0005', read.unit)).toEqual({
    digits: '',
    keep: '1jt5',
  });
  // Without a unit just read, the same key is one more digit.
  expect(editAmount('1.000.000', '1000000', '1.000.0005')?.digits).toBe('10000005');
});

test('the caret stays by the digit typed when the dots move', () => {
  // A 9 typed after the 1 of "1.500.000".
  expect(caretIn('19.500.000', '19.500.000', 2)).toBe(2);
  expect(caretIn('1.950.000', '1950.000', 2)).toBe(3);
  expect(caretIn('150.000', '150.000', 0)).toBe(0);
});
