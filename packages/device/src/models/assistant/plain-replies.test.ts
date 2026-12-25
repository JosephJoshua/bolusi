// What the offline core answers the window with is copied over a port: a function in a view model
// makes the whole reply fail (`DataCloneError`). Every Beranda, Laporan, Perkiraan uang and Tanya AI
// view must come out of the copy as it went in.
import { OVERVIEW_PERIODS, REPORTS, type AskSource } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { answerSources } from './answer.js';
import { createDemoAssistantControls } from './demo.js';

const RANGE = { from: '2026-11-01', to: '2026-11-30' };

function crosses(reply: unknown): void {
  expect(structuredClone(reply)).toEqual(reply);
}

test.each(OVERVIEW_PERIODS)(
  'Ringkasan for %s crosses the port, its day charts too',
  async (period) => {
    const outcome = await createDemoAssistantControls().overview(period, null);
    if (outcome.kind !== 'listed') throw new Error(outcome.kind);
    if (period === 'month') {
      expect(outcome.overview.cards.some((card) => card.figure.days !== null)).toBe(true);
    }
    crosses(outcome);
  },
);

test.each(['short', 'enough', 'early'] as const)(
  'Perkiraan uang (%s) crosses the port',
  async (ahead) => {
    const outcome = await createDemoAssistantControls({ ahead }).ahead(null);
    if (outcome.kind !== 'listed') throw new Error(outcome.kind);
    expect(outcome.overview.chart === null).toBe(ahead === 'early');
    crosses(outcome);
  },
);

test.each(REPORTS)('Laporan %s crosses the port', async (report) => {
  const outcome = await createDemoAssistantControls().report(report, RANGE, null, null);
  expect(outcome.kind).toBe('listed');
  crosses(outcome);
});

test('saved charts, the summary and kept answers cross the port', async () => {
  const demo = createDemoAssistantControls();
  const charts = await demo.charts();
  if (charts.kind !== 'listed') throw new Error(charts.kind);
  expect(charts.charts.some((chart) => (chart.figure?.days ?? null) !== null)).toBe(true);
  crosses(charts);
  crosses(await demo.latestSummary());
  crosses(await demo.opening());
  const kept = await demo.conversations('', null);
  if (kept.kind !== 'listed') throw new Error(kept.kind);
  expect(kept.items.length).toBeGreaterThan(0);
  for (const one of kept.items) crosses(await demo.openConversation(one.id));
});

test('an answer with a figure by day crosses the port', () => {
  const source: AskSource = {
    kind: 'figure',
    ref: 'S1',
    figure: {
      measure: 'money.payments',
      by: 'day',
      unit: 'rupiah',
      ...RANGE,
      stores: [{ id: '01920000-0000-7000-8000-000000000001', name: 'Toko Abepura' }],
      total: 50_000,
      rows: [{ key: '2026-11-03', label: '2026-11-03', value: 50_000 }],
    },
  };
  const [answer] = answerSources([source], '2026-11-30');
  expect(answer?.kind === 'figure' && answer.figure.days?.kind).toBe('area');
  crosses(answer);
});
