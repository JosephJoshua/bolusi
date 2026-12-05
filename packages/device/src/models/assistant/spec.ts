// What keeping a Tanya AI figure as a chart saves (docs/ai.md, "Saved charts"). NODE-SAFE.
import type { ChartPeriod, ChartSpec, MeasureRes } from '@bolusi/schemas';

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / 86_400_000;
}

/**
 * The period a figure covered, as it should read when opened later: up to `today` it keeps moving
 * ("this month", "this week", "the last 7 days"); a range that ended before stays that range.
 */
export function chartPeriod(from: string, to: string, today: string | undefined): ChartPeriod {
  if (today === undefined || to !== today) return { kind: 'range', from, to };
  if (from === `${today.slice(0, 8)}01`) return { kind: 'month' };
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (dayNumber(today) - dayNumber(from) === (weekday + 6) % 7) return { kind: 'week' };
  return { kind: 'days', days: dayNumber(today) - dayNumber(from) + 1 };
}

/** What keeping a figure saves: its measure and breakdown, its period, and its stores if chosen. */
export function chartSpec(result: MeasureRes, today: string | undefined): ChartSpec {
  return {
    measure: result.measure,
    by: result.by,
    period: chartPeriod(result.from, result.to, today),
    ...(result.scoped === true ? { storeIds: result.stores.map((store) => store.id) } : {}),
    ...(result.filter === undefined ? {} : { filter: result.filter }),
  };
}
