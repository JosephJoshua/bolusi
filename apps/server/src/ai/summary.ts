// The evening summary's figures (docs/ai.md, "Evening summary"): one store day per store, each figure
// beside the store's own usual day, and what stood out. Counted as the person through the catalog
// (ai/catalog.ts), so it shows only what their own screens would; no model, no cost.
import {
  AI_SUMMARY_CHECKS,
  AI_SUMMARY_HISTORY_DAYS,
  AI_SUMMARY_MEASURES,
  type AiSummaryCheck,
  type AiSummaryMeasure,
  type SummaryFigure,
  type SummaryRes,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { formatMoney } from '@bolusi/i18n';
import { SLOW_DAYS } from '@bolusi/modules/inventory';

import { measurePermission, runMeasure } from './catalog.js';

const DAY_MS = 86_400_000;

/** What marks a store day as worked: a servisan taken in or a payment. */
const OPEN_MARKS = ['repair.received', 'money.payments'] as const;

/** Which way a figure is worth an owner's look; a figure without one is shown, never flagged. */
const WATCHED: Readonly<Record<AiSummaryMeasure, 'high' | 'low' | null>> = {
  'repair.received': 'low',
  'repair.returned': null,
  'repair.cancelled': 'high',
  'money.payments': 'low',
  'money.refunds': 'high',
  'money.costs': 'high',
};

/** The smallest spread a range keeps, so one extra servisan or a small cost is never news. */
const SPREAD_FLOOR = { count: 1, rupiah: 100_000 } as const;

/** Fewer open days than this and a store has no usual day yet (a new store). */
export const MIN_OPEN_DAYS = 14;

/** How many spreads from the middle a day may be and still be usual. */
const SPREADS = 3;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * A store's usual day for one figure, from its open days only (a closed Sunday is no evidence):
 * the middle value, and a range three robust spreads either side (the median absolute deviation,
 * scaled to a standard deviation), never narrower than a floor or a quarter of the middle.
 */
export function usualRange(
  history: readonly number[],
  unit: 'count' | 'rupiah',
): { readonly median: number; readonly low: number; readonly high: number } | null {
  if (history.length < MIN_OPEN_DAYS) return null;
  const middle = median(history);
  const mad = median(history.map((value) => Math.abs(value - middle))) * 1.4826;
  const spread = Math.max(mad, SPREAD_FLOOR[unit], middle / 4);
  // Whole servisan and whole Rupiah, rounded outward so the range never narrows.
  return {
    median: Math.round(middle),
    low: Math.max(0, Math.floor(middle - SPREADS * spread)),
    high: Math.ceil(middle + SPREADS * spread),
  };
}

/** Whether a day's figure stands out the way its measure is watched. */
export function standsOut(
  measure: AiSummaryMeasure,
  value: number,
  usual: ReturnType<typeof usualRange>,
  open: boolean,
): SummaryFigure['stands'] {
  if (usual === null) return null;
  const watched = WATCHED[measure];
  if (watched === 'high') return value > usual.high ? 'high' : null;
  // Little coming in only matters on a day the store worked.
  if (watched === 'low') return open && value < usual.low ? 'low' : null;
  return null;
}

/** `2026-12-05` minus `days` days. */
function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * One store day for every store the person may ask about: each figure they may read, its usual
 * range over the store's open days among the previous `AI_SUMMARY_HISTORY_DAYS`, and whether it
 * stands out. A day the store took in no servisan and no payment is not an open day.
 */
export async function daySummary(
  db: TenantDb,
  day: string,
  readableBy: (permission: string) => Promise<readonly string[]>,
  now: number,
): Promise<SummaryRes> {
  // Six measures ask after two read permissions: each store list is found once.
  const lists = new Map<string, Promise<readonly string[]>>();
  const readable = (permission: string): Promise<readonly string[]> => {
    const known = lists.get(permission) ?? readableBy(permission);
    lists.set(permission, known);
    return known;
  };
  const from = daysBefore(day, AI_SUMMARY_HISTORY_DAYS);
  const names = new Map<string, string>();
  // measure → store → day → value
  const counted = new Map<AiSummaryMeasure, Map<string, Map<string, number>>>();
  const units = new Map<AiSummaryMeasure, 'count' | 'rupiah'>();
  for (const measure of AI_SUMMARY_MEASURES) {
    const byStore = new Map<string, Map<string, number>>();
    for (const storeId of await readable(measurePermission(measure))) {
      const res = await runMeasure(
        db,
        { measure, from, to: day, by: 'day', storeIds: [storeId] },
        readable,
        now,
      );
      units.set(measure, res.unit);
      for (const store of res.stores) names.set(store.id, store.name);
      byStore.set(storeId, new Map(res.rows.map((row) => [row.key, row.value])));
    }
    counted.set(measure, byStore);
  }

  // The fixed checks, each counted once over every store where it may be read.
  const checks = new Map<string, { measure: AiSummaryCheck; value: number }[]>();
  for (const measure of AI_SUMMARY_CHECKS) {
    const storeIds = await readable(measurePermission(measure));
    if (storeIds.length === 0) continue;
    const res = await runMeasure(
      db,
      { measure, from: day, to: day, by: 'store', storeIds: [...storeIds] },
      readable,
      now,
    );
    const values = new Map(res.rows.map((row) => [row.key, row.value]));
    // Slow items stay slow for weeks: they are said only on a day that ends with more of them.
    const before =
      measure === 'inventory.slow'
        ? new Map(
            (
              await runMeasure(
                db,
                {
                  measure,
                  from: daysBefore(day, 1),
                  to: daysBefore(day, 1),
                  by: 'store',
                  storeIds: [...storeIds],
                },
                readable,
                now,
              )
            ).rows.map((row) => [row.key, row.value]),
          )
        : null;
    for (const store of res.stores) {
      names.set(store.id, store.name);
      const value = values.get(store.id) ?? 0;
      checks.set(store.id, [
        ...(checks.get(store.id) ?? []),
        {
          measure,
          value: before !== null && value <= (before.get(store.id) ?? 0) ? 0 : value,
        },
      ]);
    }
  }

  const history = Array.from({ length: AI_SUMMARY_HISTORY_DAYS }, (_, i) =>
    daysBefore(day, AI_SUMMARY_HISTORY_DAYS - i),
  );
  const stores = [...names]
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([id, name]) => {
      // An open day took in a servisan or a payment, by whichever of the two the person may read.
      // Reading neither, every day counts and nothing is called slow: a shut day could not be told.
      const marks = OPEN_MARKS.filter((measure) => counted.get(measure)?.has(id) === true);
      const worked = (at: string): boolean =>
        marks.some((measure) => (counted.get(measure)?.get(id)?.get(at) ?? 0) > 0);
      const openDays = marks.length === 0 ? history : history.filter(worked);
      const open = marks.length > 0 && worked(day);
      const figures = AI_SUMMARY_MEASURES.flatMap((measure): SummaryFigure[] => {
        const days = counted.get(measure)?.get(id);
        const unit = units.get(measure);
        if (days === undefined || unit === undefined) return [];
        const value = days.get(day) ?? 0;
        const usual = usualRange(
          openDays.map((at) => days.get(at) ?? 0),
          unit,
        );
        return [{ measure, unit, value, usual, stands: standsOut(measure, value, usual, open) }];
      });
      return { id, name, figures, checks: checks.get(id) ?? [] };
    });
  return { day, stores };
}

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

/** `2026-12-06` → "6 Desember", kept on one line. */
export function dayMonthName(day: string): string {
  const [, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${String(d)}\u00a0${MONTHS[m - 1] ?? ''}`;
}

/** `2026-12-06` → "6 Desember 2026", kept on one line. */
export function summaryDayName(day: string): string {
  return `${dayMonthName(day)}\u00a0${day.slice(0, 4)}`;
}

/** "21 sampai 27 Desember". */
const weekName = ({ from, to }: { readonly from: string; readonly to: string }): string =>
  `${dayMonthName(from)} sampai ${dayMonthName(to)}`;

/** The conversation's title, as the history lists it. */
export function summaryTitle(day: string): string {
  return `Ringkasan ${summaryDayName(day)}`;
}

const amount = (unit: 'count' | 'rupiah', value: number): string =>
  unit === 'rupiah' ? formatMoney(value) : String(value);

/** What stood out, as one short phrase: the day's figure and the usual one beside it. */
function standing(figure: SummaryFigure): string | null {
  if (figure.stands === null || figure.usual === null) return null;
  const value = amount(figure.unit, figure.value);
  const high = amount(figure.unit, figure.usual.high);
  const usual = amount(figure.unit, figure.usual.median);
  switch (figure.measure) {
    case 'money.refunds':
      return `pengembalian dana ${value}, biasanya paling banyak ${high}`;
    case 'repair.cancelled':
      return `${value} servisan batal, biasanya paling banyak ${high}`;
    case 'money.costs':
      return `biaya toko ${value}, biasanya paling banyak ${high}`;
    case 'repair.received':
      return `hanya ${value} servisan masuk, biasanya sekitar ${usual}`;
    case 'money.payments':
      return `pembayaran masuk hanya ${value}, biasanya sekitar ${usual}`;
    case 'repair.returned':
      return null;
  }
}

/** What the fixed checks found, as phrases; nothing when none is waiting. */
function checked(check: SummaryRes['stores'][number]['checks'][number]): string | null {
  if (check.value === 0) return null;
  switch (check.measure) {
    case 'repair.late':
      return `${String(check.value)} servisan terlambat`;
    case 'purchasing.overdue':
      return `utang supplier lewat jatuh tempo ${formatMoney(check.value)}`;
    case 'inventory.low':
      return `${String(check.value)} barang perlu dipesan`;
    case 'inventory.slow':
      return `${String(check.value)} barang tidak bergerak ${String(SLOW_DAYS)} hari`;
  }
}

/** The day's own figures for one store, in one line: what came in, went back, and was paid. */
function dayLine(store: SummaryRes['stores'][number]): string | null {
  const parts = store.figures.flatMap((figure) => {
    switch (figure.measure) {
      case 'repair.received':
        return [`${String(figure.value)} servisan masuk`];
      case 'repair.returned':
        return [`${String(figure.value)} diambil`];
      case 'money.payments':
        return [`pembayaran ${formatMoney(figure.value)}`];
      default:
        return [];
    }
  });
  return parts.length === 0 ? null : `${store.name}: ${parts.join(', ')}.`;
}

/**
 * The summary in words, as Tanya AI says it and a follow-up question reads it: what needs a look
 * first, then what the nightly AI look found, then each store's day. Only the findings are a
 * model's words, each kept with the figures it was written from (ai/look.ts).
 */
export function summaryAnswer(summary: SummaryRes): string {
  const looks = summary.stores.flatMap((store) =>
    [...store.figures.map(standing), ...store.checks.map(checked)].flatMap((phrase) =>
      phrase === null ? [] : [`- ${store.name}: ${phrase}.`],
    ),
  );
  const days = summary.stores.flatMap((store) => {
    const line = dayLine(store);
    return line === null ? [] : [line];
  });
  const names = new Map(summary.stores.map((store) => [store.id, store.name]));
  const lineOf = ({
    storeId,
    text,
  }: {
    readonly storeId: string | null;
    readonly text: string;
  }) => {
    const name = storeId === null ? undefined : names.get(storeId);
    return `- ${name === undefined ? '' : `${name}: `}${text}`;
  };
  const found = (summary.findings ?? []).map(lineOf);
  const { week } = summary;
  return [
    ...(week === undefined
      ? []
      : week.findings.length === 0 && week.unchecked === 0
        ? [`Pemeriksaan minggu ${weekName(week)}: tidak ada yang perlu dicek.`]
        : [
            [
              `Perlu dicek dari minggu ${weekName(week)}:`,
              ...week.findings.map((one) => lineOf({ ...one, text: `${one.title}. ${one.text}` })),
              ...(week.unchecked === 0
                ? []
                : [`- Bolusi belum selesai memeriksa ${String(week.unchecked)} hal tidak biasa.`]),
            ].join('\n'),
          ]),
    looks.length === 0 ? 'Tidak ada yang menonjol.' : ['Perlu perhatian:', ...looks].join('\n'),
    ...(found.length === 0 ? [] : [['Temuan Bolusi:', ...found].join('\n')]),
    ...(days.length === 0 ? [] : [days.join('\n')]),
  ].join('\n\n');
}
