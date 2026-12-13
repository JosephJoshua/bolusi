import { describe, expect, test } from 'vitest';

import { backupTime, keysToPrune } from './backup-store.js';

const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);
const key = (time: number) =>
  `db/${new Date(time)
    .toISOString()
    .replace(/[:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')}.dump.gpg`;

describe('backup retention', () => {
  test('reads the time from the key name', () => {
    expect(backupTime('db/2026-12-13T030000Z.dump.gpg')).toBe(at('2026-12-13T03:00:00Z'));
    expect(backupTime('db/notes.txt')).toBeUndefined();
  });

  test('keeps two weeks of dailies and a year of month-firsts', () => {
    const now = at('2026-12-13T04:00:00Z');
    const keys = Array.from({ length: 500 }, (_, i) => key(now - i * DAY - 3_600_000));
    const kept = new Set(keys.filter((k) => !keysToPrune(keys, now).includes(k)));
    // 14 dailies (12-01 among them) and the firsts of 2026-01 to 2026-11.
    expect(kept.size).toBe(14 + 11);
    expect(kept.has(key(now - 3_600_000))).toBe(true);
    expect(kept.has('db/2026-01-01T030000Z.dump.gpg')).toBe(true);
    expect(kept.has('db/2025-12-01T030000Z.dump.gpg')).toBe(false);
    expect(kept.has('db/2026-11-20T030000Z.dump.gpg')).toBe(false);
  });

  test('never drops the newest backup or keys it cannot date', () => {
    const now = at('2026-12-13T04:00:00Z');
    expect(keysToPrune(['db/2025-01-05T030000Z.dump.gpg', 'db/readme'], now)).toEqual([]);
  });
});
