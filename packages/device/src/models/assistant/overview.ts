// Beranda's built-in cards (docs/ai.md, "Beranda"): each figure the server counted for the period,
// said in plain words against the period before ("Rp 1.200.000 lebih banyak dari Senin lalu"), with
// its chart and a second figure where the card has one. Both apps draw these. NODE-SAFE.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import { AI_REST_ROW_KEY } from '@bolusi/schemas';
import type {
  MeasureRes,
  OverviewCard,
  OverviewCardId,
  OverviewPeriod,
  OverviewRes,
} from '@bolusi/schemas';

import { aiMonthName } from '../ai-limits/model.js';

import { assistantFigure, type AssistantFigure } from './model.js';

/** One card as Beranda shows it. */
export interface OverviewCardModel {
  readonly id: OverviewCardId;
  /** The figure with its chart; a day chart carries the period before in grey. */
  readonly figure: AssistantFigure;
  /** "Rp 1.200.000 lebih banyak dari Senin lalu", or null when nothing is compared. */
  readonly comparison: string | null;
  /** "2 diambil", "Rp 400.000 lewat jatuh tempo": a second figure, warning when it needs action. */
  readonly aside: { readonly text: string; readonly warning: boolean } | null;
  /** Under a day chart: what the blue and the grey are. */
  readonly legend: { readonly value: string; readonly compare: string } | null;
  /**
   * The list the figure comes from, narrowed to what the warning counts; null when the card covers
   * several stores or has no list (Laba rugi). Another store's Kas opens as a store visit (`store`);
   * its other lists are not on this device, so they do not open.
   */
  readonly place: OverviewPlace | null;
  /** The other store whose Kas `place` opens as a visit; null when the list is on this device. */
  readonly store: { readonly id: string; readonly name: string } | null;
  /** What opening it says ("Lihat yang terlambat", "Buka Kas Toko Abepura"); null with no place. */
  readonly openLabel: string | null;
  /** For `price`: the part with no buy price yet that most pieces wait on, to price first. */
  readonly part: { readonly id: string; readonly name: string } | null;
}

/**
 * Where a card opens: Kas, the board (or its Terlambat list), Barang (or Hampir habis), bills, or
 * the part whose buy price Laba rugi still waits on.
 */
export type OverviewPlace = 'kas' | 'board' | 'late' | 'parts' | 'low' | 'bills' | 'price';

function placeOf(card: OverviewCard): OverviewPlace | null {
  const warned = (card.aside?.total ?? 0) > 0;
  switch (card.id) {
    case 'payments':
    case 'cash':
    case 'costs':
      return 'kas';
    case 'open':
      return warned ? 'late' : 'board';
    case 'received':
      return 'board';
    case 'used':
      return warned ? 'low' : 'parts';
    case 'owed':
      return 'bills';
    // A store pays its Gudang from its bills; a Gudang's own Belanja holds no store's debt to it.
    case 'gudang':
      return card.current.measure === 'purchasing.gudangOwed' ? 'bills' : null;
    case 'profit':
      return firstPart(card) === null ? null : 'price';
  }
}

/** The part with no buy price that most pieces wait on (the server lists them largest first). */
function firstPart(card: OverviewCard): { id: string; name: string } | null {
  const row = card.aside?.by === 'item' ? card.aside.rows[0] : undefined;
  return row === undefined || row.key === '' || row.key === AI_REST_ROW_KEY
    ? null
    : { id: row.key, name: row.label };
}

/** A month's result in words: "Laba Rp 4.500.000" or "Rugi Rp 300.000". */
export function profitText(value: number): string {
  if (value === 0) return formatMoney(0);
  return t(value > 0 ? 'auth.overview.profit.gain' : 'auth.overview.profit.loss', {
    amount: formatMoney(Math.abs(value)),
  });
}

export interface OverviewModel {
  readonly from: string;
  readonly to: string;
  /** Every store some card covers, by name: what the store switch offers. */
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  readonly cards: readonly OverviewCardModel[];
}

function amount(unit: MeasureRes['unit'], value: number): string {
  return unit === 'rupiah' ? formatMoney(value) : formatNumber(value);
}

/** `getUTCDay()` order, as the catalog names the days. */
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the period is compared with: "Senin lalu", "minggu lalu", "bulan lalu". */
function than(period: OverviewPeriod, previous: MeasureRes): string {
  if (period !== 'today') return t(`auth.overview.than.${period}`);
  const weekday = WEEKDAYS[new Date(`${previous.from}T00:00:00Z`).getUTCDay()] ?? 'mon';
  return t('auth.overview.than.today', { weekday: t(`auth.overview.weekday.${weekday}`) });
}

/** The comparison in words; never a colour alone. */
export function comparisonLine(
  period: OverviewPeriod,
  current: MeasureRes,
  previous: MeasureRes | null,
  id?: OverviewCardId,
): string | null {
  if (previous === null) return null;
  // Laba rugi is set beside the whole of last month, not compared to the same day.
  if (id === 'profit') {
    // The whole of last month, by its name: "November 2026: laba Rp 5.162.000".
    const month = aiMonthName(previous.from.slice(0, 7));
    const amount = formatMoney(Math.abs(previous.total));
    const key = previous.total > 0 ? 'lastGain' : previous.total < 0 ? 'lastLoss' : 'lastNone';
    return t(`auth.overview.profit.${key}`, { month, amount });
  }
  const diff = current.total - previous.total;
  const thanText = than(period, previous);
  if (diff === 0) return t('auth.overview.same', { than: thanText });
  const difference = amount(current.unit, Math.abs(diff));
  return t(diff > 0 ? 'auth.overview.more' : 'auth.overview.less', {
    // A count says what it counts: "2 servisan lebih sedikit".
    amount: id === 'received' ? t('auth.overview.servisan', { count: difference }) : difference,
    than: thanText,
  });
}

/** The day chart's points get the period before laid under them, day by day in order. */
function withCompare(
  figure: AssistantFigure,
  previous: MeasureRes | null,
  label: string,
): AssistantFigure {
  if (figure.days === null || previous === null || previous.by !== 'day') return figure;
  const before = new Map(previous.rows.map((row) => [row.key, row.value]));
  const start = Date.parse(`${previous.from}T00:00:00Z`);
  const end = Date.parse(`${previous.to}T00:00:00Z`);
  return {
    ...figure,
    days: {
      ...figure.days,
      points: figure.days.points.map((point, index) => {
        const at = start + index * 86_400_000;
        // A day the period before does not have (31 March against February) has nothing beside it.
        if (at > end) return point;
        const value = before.get(new Date(at).toISOString().slice(0, 10)) ?? 0;
        return {
          ...point,
          compare: value,
          tip: { ...point.tip, compare: `${label} ${amount(previous.unit, value)}` },
        };
      }),
    },
  };
}

function asideOf(card: OverviewCard): OverviewCardModel['aside'] {
  if (card.aside === null) return null;
  if (card.id === 'profit') {
    // Parts used with no buy price yet leave the month's figure short of their cost.
    return card.aside.total === 0
      ? null
      : {
          text: t('auth.overview.profit.unpriced', { count: formatNumber(card.aside.total) }),
          warning: true,
        };
  }
  if (card.id === 'owed') {
    return card.aside.total === 0
      ? null
      : {
          text: t('auth.overview.overdue', { amount: formatMoney(card.aside.total) }),
          warning: true,
        };
  }
  if (card.id === 'open' || card.id === 'used') {
    return card.aside.total === 0
      ? null
      : {
          text: t(card.id === 'open' ? 'auth.overview.late' : 'auth.overview.low', {
            count: formatNumber(card.aside.total),
          }),
          warning: true,
        };
  }
  return {
    text: t('auth.overview.returned', { count: formatNumber(card.aside.total) }),
    warning: false,
  };
}

/**
 * Laba rugi reads as a result, not a ranking: "Laba Rp 4.500.000", each store or line with its sign
 * and no bar (a loss has no length to draw).
 */
function profitFigure(
  id: OverviewCardId,
  figure: AssistantFigure,
  result: MeasureRes,
): AssistantFigure {
  if (id !== 'profit') return figure;
  const values = new Map(result.rows.map((row) => [row.key, row.value]));
  return {
    ...figure,
    totalText: profitText(result.total),
    // A loss reads in the danger colour beside its word, so a losing store stands out.
    totalDanger: result.total < 0,
    rows: figure.rows.map((row) => {
      const value = values.get(row.key) ?? 0;
      return result.by === 'store' ? { ...row, value: profitText(value), danger: value < 0 } : row;
    }),
    bars: false,
  };
}

export function overviewModel(res: OverviewRes, period: OverviewPeriod): OverviewModel {
  const stores = new Map<string, string>();
  for (const card of res.cards)
    for (const store of card.current.stores) stores.set(store.id, store.name);
  // One store alone: this device's has its lists here; another's Kas opens as a store visit.
  const single = stores.size === 1 ? [...stores][0]! : null;
  const here = single !== null && single[0] === res.deviceStoreId;
  const there = single !== null && !here ? { id: single[0], name: single[1] } : null;
  return {
    from: res.from,
    to: res.to,
    stores: [...stores]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    cards: res.cards.map((card, index) => {
      const base = profitFigure(card.id, assistantFigure(card.current, index), card.current);
      const figure = withCompare(
        // The store switch already says which stores: the card says only its days.
        { ...base, title: t(`auth.overview.card.${card.id}`), meta: base.period },
        card.previous,
        card.previous === null ? '' : capitalized(than(period, card.previous)),
      );
      const place = here ? placeOf(card) : there !== null && placeOf(card) === 'kas' ? 'kas' : null;
      const store = place === 'kas' ? there : null;
      const part = here && card.id === 'profit' ? firstPart(card) : null;
      return {
        id: card.id,
        figure: { ...figure, key: card.id },
        comparison: comparisonLine(period, card.current, card.previous, card.id),
        aside: asideOf(card),
        legend:
          figure.days === null || card.previous === null
            ? null
            : {
                value: t(`auth.overview.period.${period}`),
                compare: capitalized(than(period, card.previous)),
              },
        place,
        store,
        openLabel:
          place === null
            ? null
            : store !== null
              ? t('auth.overview.open.kasAt', { store: store.name })
              : t(`auth.overview.open.${place}`, { part: part?.name ?? '' }),
        part,
      };
    }),
  };
}
