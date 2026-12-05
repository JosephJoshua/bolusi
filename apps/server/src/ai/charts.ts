// Saved Tanya AI charts (docs/ai.md, "Saved charts"): a spec over the business catalog, counted
// again on the server each time it is opened, as the person who saved it. No model, no cost.
import type { ChartPeriod, ChartSpec, MeasureReq } from '@bolusi/schemas';

/** The store day `days` before `day` (negative goes back). */
function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The store days a period covers on `today` (WIT): a week starts on Monday. */
export function periodDays(period: ChartPeriod, today: string): { from: string; to: string } {
  switch (period.kind) {
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
    case 'week': {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      return { from: shiftDay(today, -((weekday + 6) % 7)), to: today };
    }
    case 'days':
      return { from: shiftDay(today, -(period.days - 1)), to: today };
    case 'range':
      return { from: period.from, to: period.to };
  }
}

/** The catalog question a saved chart asks today. */
export function chartQuery(spec: ChartSpec, today: string): MeasureReq {
  return {
    measure: spec.measure,
    by: spec.by,
    ...periodDays(spec.period, today),
    ...(spec.storeIds === undefined ? {} : { storeIds: spec.storeIds }),
    ...(spec.filter === undefined ? {} : { filter: spec.filter }),
  };
}
