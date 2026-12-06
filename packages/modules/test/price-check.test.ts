import { describe, expect, test } from 'vitest';

import { withoutValue } from '../src/inventory/price-check.js';

describe('a product’s name from its option’s', () => {
  test('drops the option’s value wherever the name holds it', () => {
    expect(withoutValue('Softcase Apple iPhone 13 Hitam', 'Hitam')).toBe(
      'Softcase Apple iPhone 13',
    );
    expect(withoutValue('Softcase Hitam iPhone 13', 'hitam')).toBe('Softcase iPhone 13');
  });

  test('keeps a name that does not hold the value, or is nothing but it', () => {
    expect(withoutValue('Case motif', 'Hitam')).toBe('Case motif');
    expect(withoutValue('Hitam', 'Hitam')).toBe('Hitam');
  });
});
