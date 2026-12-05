import { expect, test } from 'vitest';

import { chartQuery, periodDays } from './charts.js';

test('a saved period is counted again from the day it is opened', () => {
  // Tuesday 1 December 2026.
  expect(periodDays({ kind: 'month' }, '2026-12-01')).toEqual({
    from: '2026-12-01',
    to: '2026-12-01',
  });
  expect(periodDays({ kind: 'week' }, '2026-12-01')).toEqual({
    from: '2026-11-30',
    to: '2026-12-01',
  });
  // A Sunday ends the week that began on Monday.
  expect(periodDays({ kind: 'week' }, '2026-12-06')).toEqual({
    from: '2026-11-30',
    to: '2026-12-06',
  });
  expect(periodDays({ kind: 'days', days: 7 }, '2026-12-01')).toEqual({
    from: '2026-11-25',
    to: '2026-12-01',
  });
  expect(periodDays({ kind: 'range', from: '2026-10-01', to: '2026-10-31' }, '2026-12-01')).toEqual(
    { from: '2026-10-01', to: '2026-10-31' },
  );
});

test('a chart asks the catalog its measure, breakdown and stores', () => {
  const storeId = '01920000-0000-7000-8000-00000000d001';
  expect(
    chartQuery(
      { measure: 'money.payments', by: 'day', period: { kind: 'month' }, storeIds: [storeId] },
      '2026-11-30',
    ),
  ).toEqual({
    measure: 'money.payments',
    by: 'day',
    from: '2026-11-01',
    to: '2026-11-30',
    storeIds: [storeId],
  });
});
