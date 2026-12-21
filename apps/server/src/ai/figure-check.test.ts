import { expect, test } from 'vitest';

import { unknownFigures, wrongChanges } from './figure-check.js';

test('a figure must stand in what was given, as written or rounded', () => {
  const given = ['{"total":59260000,"rows":[["Sentani",15395000]]}', 'batas 350 ribu'];
  const known = [
    'Uang masuk Rp 59.260.000, Sentani Rp 15.395.000.',
    'Sekitar Rp 59,3 juta.',
    'Sekitar **Rp 15,4 jt**.',
    'Batasnya Rp 350.000.',
    // A day or a count is too small to doubt.
    'Ada 9 servisan sejak 17 Desember.',
  ];
  for (const answer of known) expect(unknownFigures(answer, given)).toStrictEqual([]);
  expect(unknownFigures('Uang masuk Rp 59.620.000, naik 12,5%.', given)).toStrictEqual([
    'Rp 59.620.000',
    '12,5%',
  ]);
});

test('a percentage said between two amounts must be the change between them', () => {
  expect(
    wrongChanges('Laba **Rp 25.090.000**, turun 8,3% dibanding 1 Oktober (Rp 29.085.000).'),
  ).toHaveLength(1);
  const right = [
    'Laba Rp 25.090.000, turun 13,7% dibanding 1 Oktober (Rp 29.085.000).',
    'Dari Rp 47.000.000 menjadi Rp 123.700.000, naik 163,2%.',
    'Uang masuk Rp 24,2 juta, turun 14% dari Rp 28,1 juta.',
    // Not a change, or not two amounts: nothing to hold it against.
    'Sentani Rp 1.000.000 (10%) dari total Rp 10.000.000.',
    'Uang masuk Rp 24.195.000, turun 14,4% dari 9 hari sebelumnya.',
  ];
  for (const answer of right) expect(wrongChanges(answer)).toStrictEqual([]);
});
