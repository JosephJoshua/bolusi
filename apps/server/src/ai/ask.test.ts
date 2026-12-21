import { expect, test } from 'vitest';

import { answerSoFar, daysText, parseAnswer } from './ask.js';

test('the answer shown as it comes stops before the line that starts the follow-ups', () => {
  expect(answerSoFar('Minggu ini 12')).toBe('Minggu ini 12');
  // A last line that may become the dashes is held back until it is clear.
  expect(answerSoFar('Minggu ini 12 servisan.\n-')).toBe('Minggu ini 12 servisan.');
  expect(answerSoFar('Minggu ini 12 servisan.\n---\nBagai')).toBe('Minggu ini 12 servisan.');
  expect(answerSoFar('Ada dua:\n- Sentani 5')).toBe('Ada dua:\n- Sentani 5');
});

test('the whole reply splits into the answer and up to three follow-ups, marks taken off', () => {
  expect(
    parseAnswer(
      'Minggu ini 12 servisan.\n---\n- Bagaimana bulan lalu?\n2. Per teknisi?\n\n* Per toko?\nLagi?',
    ),
  ).toStrictEqual({
    answer: 'Minggu ini 12 servisan.',
    followUps: ['Bagaimana bulan lalu?', 'Per teknisi?', 'Per toko?'],
  });
  expect(parseAnswer('Hanya jawaban.')).toStrictEqual({ answer: 'Hanya jawaban.', followUps: [] });
  expect(() => parseAnswer('\n---\nPer toko?')).toThrow('the answer is empty');
});

test('each period word is given its days, over the start of a week, a month and a year', () => {
  const days = daysText(Date.UTC(2027, 0, 2, 16)); // Sunday 3 January 2027, 01.00 WIT.
  expect(days.split('\n')).toStrictEqual([
    'hari ini: Sunday, 2027-01-03',
    'kemarin: 2027-01-02',
    'minggu ini: 2026-12-28 to 2027-01-03',
    'minggu lalu: 2026-12-21 to 2026-12-27',
    '7 hari terakhir: 2026-12-28 to 2027-01-03',
    'bulan ini: 2027-01-01 to 2027-01-03',
    'bulan lalu: 2026-12-01 to 2026-12-31',
    'tahun ini: 2027-01-01 to 2027-01-03',
  ]);
});
