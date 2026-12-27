// "Selesai" at intake: the day and hour each ready-by choice promises, by the store's opening hours.
import { beforeAll, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import { storeTime, type OpenHours, type StoreHours, type StoreWeek } from '@bolusi/schemas';

import { readyAtFor } from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { DEFAULT_INTAKE_OPTIONS } from '../src/repair/intake-options.js';
import { readyChoices } from '../src/repair/ready-choices.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const LONG: OpenHours = { open: 8 * 60, close: 21 * 60 };
/** Open until 21.00, Saturday until 15.00, closed on Sunday. */
const WEEK: StoreWeek = [LONG, LONG, LONG, LONG, LONG, { open: 8 * 60, close: 15 * 60 }, null];
const HOURS: StoreHours = { week: WEEK, closures: [] };
const SATURDAY = storeTime(2026, 12, 26, 10);

test('a phone is never promised for a day the store is closed, nor after it closes', () => {
  expect(readyAtFor('0', SATURDAY, HOURS)).toBe(storeTime(2026, 12, 26, 15));
  expect(readyAtFor('1', SATURDAY, HOURS)).toBe(storeTime(2026, 12, 28, 17));
  expect(readyAtFor('3', SATURDAY, HOURS)).toBe(storeTime(2026, 12, 29, 17));
  expect(readyAtFor('unknown', SATURDAY, HOURS)).toBeNull();
  // Taken in after closing, today is still later than now.
  const late = storeTime(2026, 12, 26, 15, 30);
  expect(readyAtFor('0', late, HOURS)).toBe(storeTime(2026, 12, 26, 17));
});

test('closed dates count too, and somebody working on a closed day still promises today', () => {
  const closed = { week: WEEK, closures: [{ fromDay: '2026-12-28', toDay: '2026-12-30' }] };
  expect(readyAtFor('1', SATURDAY, closed)).toBe(storeTime(2026, 12, 31, 17));
  expect(readyAtFor('0', storeTime(2026, 12, 27, 9), HOURS)).toBe(storeTime(2026, 12, 27, 17));
});

test('a choice is named by the day it promises, and one day is offered once', () => {
  const { readyBy } = DEFAULT_INTAKE_OPTIONS;
  const labels = (now: number, hours: StoreHours, ready = '') => {
    const { options, label } = readyChoices({ ready }, readyBy, now, hours);
    return [
      options.map((one) => one.label.replaceAll('\u00a0', ' ')),
      label.replaceAll('\u00a0', ' '),
    ];
  };
  expect(labels(SATURDAY, HOURS)).toEqual([
    ['Hari ini', 'Senin, 28 Des', '3 hari', 'Belum pasti'],
    'Senin, 28 Des',
  ]);
  // Until Thursday everything promised lands on Thursday: said once, and still the one picked.
  const closed = { week: WEEK, closures: [{ fromDay: '2026-12-28', toDay: '2026-12-30' }] };
  expect(labels(SATURDAY, closed, '3')).toEqual([
    ['Hari ini', 'Kamis, 31 Des', 'Belum pasti'],
    'Kamis, 31 Des',
  ]);
  expect(labels(storeTime(2026, 12, 21, 9), HOURS)).toEqual([
    ['Hari ini', 'Besok', '3 hari', 'Belum pasti'],
    'Besok',
  ]);
});
