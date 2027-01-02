// "Batas wewenang" form rules: amounts the server takes, an empty field is not Rp 0, and a change is
// only a change when an amount moved.
import { describe, expect, test } from 'vitest';

import { formatMoney, t } from '@bolusi/i18n';
import { ROLE_LIMIT_MAX } from '@bolusi/schemas';

import {
  acceptsLimitText,
  draftLimits,
  LIMIT_CHECK_ABOVE,
  limitHintKey,
  limitMeaning,
  limitProblem,
  limitsText,
  sameLimits,
  savableLimits,
} from './limits.js';

describe('limit amounts', () => {
  const read = (perRecord: string, perDay: string) => draftLimits({ perRecord, perDay });

  test('typed money reads as whole rupiah, and empty stays empty', () => {
    expect(savableLimits(read('Rp 50.000', '200000'))).toEqual({
      perRecord: 50_000,
      perDay: 200_000,
    });
    expect(savableLimits(read('0', '0'))).toEqual({ perRecord: 0, perDay: 0 });
    expect(savableLimits(read('', '0'))).toBeNull();
    expect(limitProblem('perRecord', read('', '0'))).toBe(t('auth.limits.missing'));
    expect(limitProblem('perDay', read('', '0'))).toBeNull();
  });

  test('the line under an amount says what happens past it', () => {
    expect(limitMeaning('perRecord', null)).toBeNull();
    expect(limitMeaning('perRecord', 50_000)).toContain(formatMoney(50_000));
    expect(limitMeaning('perDay', 200_000)).toContain(formatMoney(200_000));
    expect(limitMeaning('perRecord', 0)).toBe(limitMeaning('perDay', 0));
    expect(limitMeaning('perRecord', 0)).not.toContain(formatMoney(0));
  });

  test('a day never covers less than one servisan', () => {
    const short = read('50.000', '49.999');
    expect(savableLimits(short)).toBeNull();
    expect(limitProblem('perDay', short)).toBe(
      t('auth.limits.dayBelowRecord', { amount: formatMoney(50_000) }),
    );
    expect(limitProblem('perRecord', short)).toBeNull();
    expect(savableLimits(read('50.000', '50.000'))).not.toBeNull();
  });

  test('a keystroke past what the server takes is not kept', () => {
    expect(acceptsLimitText(String(ROLE_LIMIT_MAX))).toBe(true);
    expect(acceptsLimitText(String(ROLE_LIMIT_MAX + 1))).toBe(false);
    expect(acceptsLimitText('')).toBe(true);
  });

  test('the form starts from the saved amounts and compares against them', () => {
    const saved = { perRecord: 50_000, perDay: 200_000 };
    expect(draftLimits(limitsText(saved))).toEqual(saved);
    expect(sameLimits(saved, { ...saved })).toBe(true);
    expect(sameLimits(saved, { ...saved, perDay: 1 })).toBe(false);
  });
});

describe('an amount that looks like a typo', () => {
  test('asks to check it, and an ordinary one says nothing', () => {
    expect(limitHintKey('perRecord', 500_000)).toBeNull();
    expect(limitHintKey('perRecord', null)).toBeNull();
    expect(limitHintKey('perRecord', LIMIT_CHECK_ABOVE)).toBeNull();
    // Rp 1.000.000 with three zeros too many.
    expect(limitHintKey('perRecord', 1_000_000_000)).toBe('auth.limits.checkAmount');
    // A busy day may well come to more than one servisan ever costs.
    expect(limitHintKey('perDay', LIMIT_CHECK_ABOVE + 1)).toBeNull();
  });
});
