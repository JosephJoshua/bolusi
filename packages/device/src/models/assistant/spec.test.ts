// Keeping a Tanya AI figure: the period it saves moves with the calendar when it ran up to today.
import type { MeasureRes } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { savedCharts } from './charts.js';
import { chartPeriod, chartSpec } from './spec.js';

const STORE = '01920000-0000-7000-8000-0000000000a1';
const STORE_2 = '01920000-0000-7000-8000-0000000000a2';

test('a period up to today keeps moving; one that ended before stays fixed', () => {
  // 2026-12-02 is a Wednesday.
  expect(chartPeriod('2026-12-01', '2026-12-02', '2026-12-02')).toEqual({ kind: 'month' });
  expect(chartPeriod('2026-11-30', '2026-12-02', '2026-12-02')).toEqual({ kind: 'week' });
  expect(chartPeriod('2026-11-26', '2026-12-02', '2026-12-02')).toEqual({ kind: 'days', days: 7 });
  expect(chartPeriod('2026-12-02', '2026-12-02', '2026-12-02')).toEqual({ kind: 'days', days: 1 });
  expect(chartPeriod('2026-11-01', '2026-11-30', '2026-12-02')).toEqual({
    kind: 'range',
    from: '2026-11-01',
    to: '2026-11-30',
  });
  // An answer from a server that did not say its day keeps the dates it covered.
  expect(chartPeriod('2026-12-01', '2026-12-02', undefined)).toEqual({
    kind: 'range',
    from: '2026-12-01',
    to: '2026-12-02',
  });
});

test('a chart keeps its stores only when the question chose them', () => {
  const result: MeasureRes = {
    measure: 'repair.received',
    unit: 'count',
    from: '2026-12-01',
    to: '2026-12-02',
    by: 'store',
    stores: [
      { id: STORE, name: 'Sorong Kota' },
      { id: STORE_2, name: 'Aimas' },
    ],
    rows: [],
    total: 0,
  };
  expect(chartSpec(result, '2026-12-02')).toEqual({
    measure: 'repair.received',
    by: 'store',
    period: { kind: 'month' },
  });
  expect(chartSpec({ ...result, scoped: true }, '2026-12-02').storeIds).toEqual([STORE, STORE_2]);
});

test('Beranda says each chart and its period, and one no longer readable as such', () => {
  const charts = savedCharts({
    today: '2026-12-02',
    charts: [
      {
        id: 'c1',
        spec: { measure: 'repair.received', by: 'total', period: { kind: 'days', days: 7 } },
        result: {
          measure: 'repair.received',
          unit: 'count',
          from: '2026-11-26',
          to: '2026-12-02',
          by: 'total',
          stores: [{ id: STORE, name: 'Sorong Kota' }],
          rows: [{ key: '', label: 'Total', value: 12 }],
          total: 12,
        },
      },
      {
        id: 'c2',
        spec: {
          measure: 'money.payments',
          by: 'total',
          period: { kind: 'range', from: '2026-11-01', to: '2026-11-30' },
        },
        result: null,
      },
    ],
  });
  expect(charts.map(({ id, period }) => ({ id, period }))).toEqual([
    { id: 'c1', period: '7 hari terakhir' },
    { id: 'c2', period: null },
  ]);
  expect(charts[0]?.figure?.key).toBe('c1');
  expect(charts[1]?.figure).toBeNull();
  expect(charts[1]?.title).not.toBe('');
});
