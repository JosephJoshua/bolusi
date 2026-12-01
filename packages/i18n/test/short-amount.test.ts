import { beforeEach, describe, expect, it } from 'vitest';

import { formatShortAmount, initI18n, setLocale } from '../src/index.js';

describe('formatShortAmount', () => {
  beforeEach(() => {
    initI18n();
  });

  it('shortens axis amounts the way Indonesians say them', () => {
    setLocale('id');
    expect(formatShortAmount(1_250_000)).toBe('1,3 jt');
    expect(formatShortAmount(350_000)).toBe('350 rb');
    expect(formatShortAmount(2_000_000_000)).toBe('2 M');
    expect(formatShortAmount(12)).toBe('12');
    expect(formatShortAmount(0)).toBe('0');
  });

  it('uses English units in English', () => {
    setLocale('en');
    expect(formatShortAmount(1_500_000)).toBe('1.5 M');
    expect(formatShortAmount(4_000)).toBe('4 K');
  });
});
