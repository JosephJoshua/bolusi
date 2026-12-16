import { beforeEach, describe, expect, it } from 'vitest';

import {
  formatDay,
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  initI18n,
  setLocale,
} from '../src/index.js';

const NBSP = ' ';
// 16 Dec 2026 10.00 WIT (UTC+9) is 01.00 UTC.
const NOW = Date.UTC(2026, 11, 16, 1, 0);
const HOUR = 3_600_000;

describe('formatDay', () => {
  beforeEach(() => {
    initI18n();
    setLocale('id');
  });

  it('says today and yesterday by the store clock, not UTC', () => {
    // 00.30 WIT on the 16th is still the 15th in UTC: today for the store.
    expect(formatDay(Date.UTC(2026, 11, 15, 15, 30), NOW)).toBe('Hari ini');
    expect(formatDay(NOW - 20 * HOUR, NOW)).toBe('Kemarin');
  });

  it('names an older day by its month, with the year only for another year', () => {
    expect(formatDay(Date.UTC(2026, 11, 14, 1), NOW)).toBe(`14${NBSP}Des`);
    expect(formatDay(Date.UTC(2026, 7, 3, 1), NOW)).toBe(`3${NBSP}Agu`);
    expect(formatDay(Date.UTC(2025, 11, 30, 1), NOW)).toBe(`30${NBSP}Des${NBSP}2025`);
  });

  it('keeps the day and time together', () => {
    expect(formatDayTime(NOW + 4.5 * HOUR, NOW)).toBe(`Hari${NBSP}ini${NBSP}14.30`);
    setLocale('en');
    expect(formatDay(Date.UTC(2026, 4, 2, 1), NOW)).toBe(`2${NBSP}May`);
  });
});

describe('a day inside a sentence', () => {
  beforeEach(() => {
    initI18n();
    setLocale('id');
  });

  it('starts lower case and says tomorrow', () => {
    expect(formatDayInText(NOW, NOW)).toBe('hari ini');
    expect(formatDayInText(NOW + 24 * HOUR, NOW)).toBe('besok');
    expect(formatDayTimeInText(NOW - 24 * HOUR, NOW)).toBe(`kemarin${NBSP}10.00`);
    expect(formatDayInText(Date.UTC(2026, 11, 20, 1), NOW)).toBe(`20${NBSP}Des`);
  });
});
