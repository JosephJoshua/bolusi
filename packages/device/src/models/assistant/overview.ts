// Beranda's built-in cards (docs/ai.md, "Beranda"): each figure the server counted for the period,
// said in plain words against the period before ("Rp 1.200.000 lebih banyak dari Senin lalu"), with
// its chart and a second figure where the card has one. Both apps draw these. NODE-SAFE.
import {
  formatDayTimeInText,
  formatMoney,
  formatNumber,
  t,
  type TranslationKey,
} from '@bolusi/i18n';
import { AI_REST_ROW_KEY, OVERVIEW_OPENS } from '@bolusi/schemas';
import type {
  MeasureRes,
  OverviewCard,
  OverviewCardId,
  OverviewFigure,
  OverviewPeriod,
  OverviewRes,
} from '@bolusi/schemas';

import { aiMonthName } from '../ai-limits/model.js';

import { assistantFigure, periodName, type AssistantFigure } from './figure.js';

/** One card as Beranda shows it. */
export interface OverviewCardModel {
  readonly id: OverviewCardId;
  /** The figure with its chart; a day chart carries the period before in grey. */
  readonly figure: AssistantFigure;
  /** The days it counts, where they are not the page's own (`OverviewModel.period`); else null. */
  readonly days: string | null;
  /**
   * "Rp 1.200.000 lebih banyak dari Senin lalu", or for a running day behind it "Senin lalu
   * sehari penuh: Rp 1.200.000"; null when nothing is compared.
   */
  readonly comparison: string | null;
  /** "2 diambil", "Rp 150.000 dikembalikan", "Rp 400.000 lewat jatuh tempo": a second figure, warning when it needs action. */
  readonly aside: { readonly text: string; readonly warning: boolean } | null;
  /** Which of the two open the records they count; the rows open with the figure they are under. */
  readonly opens: Readonly<Record<OverviewFigure, boolean>>;
  /** Under a day chart: what the blue and the grey are. */
  readonly legend: { readonly value: string; readonly compare: string } | null;
  /**
   * The list the figure comes from, narrowed to what the warning counts; null when the card covers
   * several stores or has no list (Laba rugi). Another store's Kas opens as a store visit (`store`);
   * its other lists are not on this device, so they do not open.
   */
  readonly place: CardPlace | null;
  /** The other store whose Kas `place` opens as a visit; null when the list is on this device. */
  readonly store: { readonly id: string; readonly name: string } | null;
  /** What opening it says ("Buka Servisan", "Buka Kas Toko Abepura"); null with no place. */
  readonly openLabel: string | null;
  /**
   * Laba rugi: the parts used with no buy price yet, by name, most pieces first. `opens` when they
   * are this device's store's alone, so each opens to be priced; otherwise `note` names them in a
   * sentence, with the store to choose when every store is shown.
   */
  readonly unpriced: UnpricedParts | null;
}

/** A figure of a card, or one row under it, opened on the records it counts. */
export interface OverviewOpen {
  readonly card: OverviewCardId;
  readonly figure: OverviewFigure;
  /** The row's key (a store, a day, a category); null for the whole figure. */
  readonly row: string | null;
}

/** An open figure with its heading, "Uang masuk · Toko Abepura", and the days and store under it. */
export interface OpenedFigure extends OverviewOpen {
  readonly title: string;
  readonly about: string;
}

/** What each card's second figure counts, as the heading of its records. */
const ASIDE_TITLES = {
  payments: 'auth.overview.aside.refunded',
  open: 'auth.overview.aside.late',
  received: 'auth.overview.aside.returned',
  used: 'auth.overview.aside.low',
  owed: 'auth.overview.aside.overdue',
} as const satisfies Partial<Record<OverviewCardId, TranslationKey>>;

/** A figure of `card` to open, or null where it lists none ("12 sparepart lain" is many rows). */
export function openedFigure(
  card: OverviewCardModel,
  figure: OverviewFigure,
  row: string | null,
  store: string | null,
): OpenedFigure | null {
  if (!card.opens[figure]) return null;
  const at = row === null ? null : card.figure.rows.find((one) => one.key === row);
  if (at === undefined || at?.quiet === true) return null;
  const title =
    figure === 'aside' && card.id in ASIDE_TITLES
      ? t(ASIDE_TITLES[card.id as keyof typeof ASIDE_TITLES])
      : card.figure.title;
  return {
    card: card.id,
    figure,
    row,
    title: at === null ? title : `${title} · ${at.label}`,
    about: store === null ? card.figure.meta : `${card.figure.meta} · ${store}`,
  };
}

/** How many unpriced parts the card names before "n lagi". */
export const UNPRICED_SHOWN = 3;

export interface UnpricedParts {
  readonly parts: readonly { readonly id: string; readonly name: string }[];
  /** The named parts past `UNPRICED_SHOWN`, and any the server folded into one row. */
  readonly more: number;
  readonly opens: boolean;
  /**
   * When they do not open: "Pilih Toko Sorong Kota untuk mengisi harga beli LCD iPhone 11 dan
   * Konektor cas Type-C." with every store shown, else "Sparepart: LCD iPhone 11." for another store.
   */
  readonly note: string | null;
}

/**
 * Where a card opens: Kas, the board (or its Terlambat list), Barang (or Perlu dipesan), bills, or
 * (`price`) one of the parts whose buy price Laba rugi still waits on, from its unpriced list.
 */
export type OverviewPlace = CardPlace | 'price';

/**
 * Where a whole card opens; a part to price opens from the card's unpriced list instead. `history` is
 * Kas on Riwayat, day by day, for money that moved over a week or a month.
 */
export type CardPlace = 'kas' | 'history' | 'board' | 'parts' | 'low' | 'bills';

function placeOf(card: OverviewCard, period: OverviewPeriod): CardPlace | null {
  const warned = (card.aside?.total ?? 0) > 0;
  switch (card.id) {
    case 'payments':
    case 'costs':
      return period === 'today' ? 'kas' : 'history';
    case 'cash':
      return 'kas';
    case 'open':
    case 'received':
      return 'board';
    case 'used':
      return warned ? 'low' : 'parts';
    case 'owed':
      return 'bills';
    // A store pays its Gudang from its bills; a Gudang's own Belanja holds no store's debt to it.
    case 'gudang':
      return card.current.measure === 'purchasing.gudangOwed' ? 'bills' : null;
    // Each unpriced part opens on its own, from the list under the warning.
    case 'profit':
      return null;
  }
}

/** Names as one says them: "A, B dan C". */
const spoken = (names: readonly string[]): string =>
  names.length < 2
    ? (names[0] ?? '')
    : t('auth.overview.profit.and', {
        first: names.slice(0, -1).join(', '),
        last: names[names.length - 1]!,
      });

/**
 * The parts with no buy price, most pieces first as the server lists them; a folded row ("Lainnya")
 * counts toward `more` with the ones past the first few.
 */
function unpricedOf(
  card: OverviewCard,
  opens: boolean,
  home: string | null,
  elsewhere: readonly string[],
): UnpricedParts | null {
  if (card.id !== 'profit' || card.aside?.by !== 'item' || card.aside.total === 0) return null;
  const named = card.aside.rows.filter((row) => row.key !== '' && row.key !== AI_REST_ROW_KEY);
  const folded = card.aside.rows.length - named.length;
  const parts = named.slice(0, UNPRICED_SHOWN).map((row) => ({ id: row.key, name: row.label }));
  const more = named.length - parts.length + folded;
  const names = [
    ...parts.map((part) => part.name),
    ...(more > 0 ? [t('auth.overview.profit.more', { count: more })] : []),
  ];
  const list = spoken(names);
  const note = opens
    ? null
    : elsewhere.length > 0
      ? t('auth.overview.profit.at', { stores: spoken(elsewhere), parts: list })
      : home === null
        ? t('auth.overview.profit.named', { parts: list })
        : t('auth.overview.profit.pick', { store: home, parts: list });
  return { parts, more, opens, note };
}

/** A month's result in words: "Untung Rp 4.500.000" or "Rugi Rp 300.000". */
export function profitText(value: number): string {
  if (value === 0) return formatMoney(0);
  return t(value > 0 ? 'auth.overview.profit.gain' : 'auth.overview.profit.loss', {
    amount: formatMoney(Math.abs(value)),
  });
}

export interface OverviewModel {
  readonly from: string;
  readonly to: string;
  /** The days the cards count, said once over them: "30 November 2026", "1–30 November 2026". */
  readonly period: string;
  /** Every store some card covers, by name: what the store switch offers. */
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  readonly cards: readonly OverviewCardModel[];
  /** "Belum ada data dari Sentani sejak kemarin 18.30.", for each store that stopped reporting. */
  readonly behind: readonly string[];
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

/** A count says what it counts: "2 servisan lebih sedikit". */
const counted = (id: OverviewCardId | undefined, text: string): string =>
  id === 'received' ? t('auth.overview.servisan', { count: text }) : text;

const nothing = (result: MeasureRes): boolean =>
  result.total === 0 && result.rows.every((row) => row.value === 0);

/**
 * The cards with what they are compared with, left out where the business had no records then: a
 * month before it began, or a day on which no card counted anything.
 */
function comparable(cards: readonly OverviewCard[]): readonly OverviewCard[] {
  const ofPeriod = cards.filter((card) => card.id !== 'profit');
  const none = ofPeriod.every((card) => card.previous === null || nothing(card.previous));
  return cards.map((card) =>
    card.previous !== null && (card.id === 'profit' ? nothing(card.previous) : none)
      ? { ...card, previous: null }
      : card,
  );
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
  // A day still running (today, or a week that began today) is not behind a whole day yet: that
  // day's figure is named instead.
  if (diff < 0 && period !== 'month' && current.from === current.to) {
    return t('auth.overview.whole', {
      than: capitalized(than('today', previous)),
      amount: counted(id, amount(current.unit, previous.total)),
    });
  }
  if (diff === 0) return t('auth.overview.same', { than: thanText });
  const difference = amount(current.unit, Math.abs(diff));
  return t(diff > 0 ? 'auth.overview.more' : 'auth.overview.less', {
    amount: counted(id, difference),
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
  if (card.id === 'payments') {
    return card.aside.total === 0
      ? null
      : {
          text: t('auth.overview.refunded', { amount: formatMoney(card.aside.total) }),
          warning: false,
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
 * Laba rugi reads as a result, not a ranking: "Untung Rp 4.500.000", each store or line with its sign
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
  // Every store shown, this device's among them: its parts are priced once it is chosen.
  const home =
    (single === null && res.deviceStoreId !== null ? stores.get(res.deviceStoreId) : null) ?? null;
  const shown = periodName(res.from, res.to);
  return {
    from: res.from,
    to: res.to,
    period: shown,
    behind: (res.behind ?? []).map(({ name, at }) =>
      single === null
        ? t('auth.overview.noneFromSince', { store: name, time: formatDayTimeInText(at) })
        : t('auth.overview.noneSince', { time: formatDayTimeInText(at) }),
    ),
    stores: [...stores]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    cards: comparable(res.cards).map((card, index) => {
      const whole = profitFigure(card.id, assistantFigure(card.current, index), card.current);
      // A week that began today has one day, which is the total again.
      const oneDay = card.current.by === 'day' && card.current.from === card.current.to;
      const base = oneDay ? { ...whole, rows: [] } : whole;
      const figure = withCompare(
        // The store switch already says which stores: the card says only its days.
        { ...base, title: t(`auth.overview.card.${card.id}`), meta: base.period },
        card.previous,
        card.previous === null ? '' : capitalized(than(period, card.previous)),
      );
      const own = placeOf(card, period);
      const inKas = own === 'kas' || own === 'history';
      const place = here ? own : there !== null && inKas ? 'kas' : null;
      const store = inKas ? there : null;
      return {
        id: card.id,
        figure: { ...figure, key: card.id },
        // What stands now stands on the one day shown; over a week or a month it says its day.
        days:
          base.period === shown ||
          (card.current.snapshot === true && res.from === res.to && card.current.to === res.to)
            ? null
            : base.period,
        comparison: comparisonLine(period, card.current, card.previous, card.id),
        aside: asideOf(card),
        opens: {
          main: OVERVIEW_OPENS[card.id].includes('main') && !nothing(card.current),
          aside: OVERVIEW_OPENS[card.id].includes('aside') && (card.aside?.total ?? 0) !== 0,
        },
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
              : t(`auth.overview.open.${place}`),
        unpriced: unpricedOf(
          card,
          here,
          home,
          // In this device's store alone the list is priced here once it is chosen; else every
          // store some of it is priced in is named, since which part is where is not known.
          card.asideStoreIds === undefined ||
            card.asideStoreIds.every((id) => id === res.deviceStoreId)
            ? []
            : card.asideStoreIds.flatMap((id) => stores.get(id) ?? []),
        ),
      };
    }),
  };
}
