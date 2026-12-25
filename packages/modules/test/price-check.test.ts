import { describe, expect, test } from 'vitest';

import { withoutValue } from '../src/inventory/categories.js';

describe('a product’s name from its option’s', () => {
  test('drops the option’s value wherever the name holds it', () => {
    expect(withoutValue('Softcase Apple iPhone 13 Hitam', 'Hitam')).toBe(
      'Softcase Apple iPhone 13',
    );
    expect(withoutValue('Softcase Hitam iPhone 13', 'hitam')).toBe('Softcase iPhone 13');
  });

  test('takes the value only as words of its own', () => {
    expect(withoutValue('Case Redmi 9 Red', 'Red')).toBe('Case Redmi 9');
    expect(withoutValue('Red Case Redmi 9', 'Red')).toBe('Case Redmi 9');
    // A value inside another word is not the value.
    expect(withoutValue('Case Redmi 9', 'Red')).toBe('Case Redmi 9');
    expect(withoutValue('Kaos Polos', 'S')).toBe('Kaos Polos');
    expect(withoutValue('Memori 128GB', '8GB')).toBe('Memori 128GB');
    expect(withoutValue('LCD A5 (Hitam)', 'Hitam')).toBe('LCD A5 ( )');
  });

  test('keeps a name that does not hold the value, or is nothing but it', () => {
    expect(withoutValue('Case motif', 'Hitam')).toBe('Case motif');
    expect(withoutValue('Hitam', 'Hitam')).toBe('Hitam');
  });
});
