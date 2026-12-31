// The evening summary as Tanya AI shows it (docs/ai.md, "Evening summary"): what needs a look first,
// then each store's day, every figure beside its usual day. Counted on the server; words here.
import type {
  AiFindingVerdict,
  AiSummaryCheck,
  AiSummaryMeasure,
  AskSource,
  SummaryFigure,
  SummaryRes,
} from '@bolusi/schemas';
import { formatMoney, formatNumber, t } from '@bolusi/i18n';

import { aiDayName } from '../ai-limits/model.js';

import { answerSources, type AnswerData } from './answer.js';

/** One figure of a store's day. */
export interface SummaryRow {
  readonly key: string;
  /** "Servisan masuk". */
  readonly label: string;
  /** "12", "Rp 3.450.000". */
  readonly value: string;
  /** "biasanya sekitar 11", "biasanya paling banyak Rp 300.000"; null for a new store. */
  readonly usual: string | null;
  /** Above or below the usual day, the way the figure is watched; null otherwise. */
  readonly stands: 'high' | 'low' | null;
}

/** Something worth a look: a figure that stood out, or work a fixed check found waiting. */
export interface SummaryLook {
  readonly key: string;
  readonly store: string;
  /** "Pengembalian dana Rp 750.000", "Hanya 2 servisan masuk", "1 barang perlu dipesan". */
  readonly text: string;
  /**
   * The quieter line under it: the store, then the usual day when there is one ("Toko Sentani ·
   * biasanya paling banyak Rp 300.000").
   */
  readonly detail: string;
}

/** What the nightly AI look found, in the model's words, and what the person said of it. */
export interface SummaryFindingView {
  /** The finding's id, to give a verdict on. */
  readonly key: string;
  readonly text: string;
  /** The store it is about; null when it compares stores. */
  readonly store: string | null;
  readonly verdict: AiFindingVerdict | null;
}

/** One thing the weekly check found: what stood out in a few words, then the rest. */
export interface WeekFindingView extends SummaryFindingView {
  readonly title: string;
  readonly sources: readonly AnswerData[];
}

/** How many findings of the weekly check stand in view; the others open with a press. */
export const WEEK_FINDINGS_SHOWN = 5;

/** The weekly check: what stood out in the week, each thing with the records it was found in. */
export interface SummaryWeek {
  /** "Pemeriksaan mingguan 21 sampai 27 Desember". */
  readonly heading: string;
  /** The most important ones, always in view. */
  readonly findings: readonly WeekFindingView[];
  /** The rest, behind one press. */
  readonly more: readonly WeekFindingView[];
  /** What is said without any finding, or of what could not be looked into; null for neither. */
  readonly note: string | null;
  /** What Beranda's card says of it; null when nothing needs checking. */
  readonly card: {
    /** The first of them: "31 servisan dibatalkan, biasanya 7". */
    readonly text: string;
    /** "Toko Sorong Kota · minggu lalu, dan 2 hal lain". */
    readonly detail: string;
  } | null;
}

export interface SummaryView {
  /** Null for everybody but the main owner, and on every day but the last of a week. */
  readonly week: SummaryWeek | null;
  /** The most pressing first, over every store. */
  readonly looks: readonly SummaryLook[];
  /** A day no store has records of, such as one before the business began: nothing to sum up. */
  readonly blank: boolean;
  readonly findings: readonly SummaryFindingView[];
  readonly stores: readonly {
    readonly key: string;
    readonly name: string;
    readonly rows: readonly SummaryRow[];
  }[];
}

/** What needs a look first, whichever store it is in: money, then the work, then the stock. */
const LOOK_RANK: Readonly<Record<AiSummaryCheck | AiSummaryMeasure, number>> = {
  'purchasing.overdue': 0,
  'money.refunds': 1,
  'money.costs': 2,
  'money.payments': 3,
  'repair.late': 4,
  'repair.cancelled': 5,
  'repair.received': 6,
  'repair.returned': 7,
  'inventory.low': 8,
  'inventory.slow': 9,
};

export const shown = (unit: 'count' | 'rupiah', value: number): string =>
  unit === 'rupiah' ? formatMoney(value) : formatNumber(value);

/** "2 servisan terlambat", "Utang supplier lewat jatuh tempo Rp 1.200.000". */
const checkText = (measure: AiSummaryCheck, value: number): string =>
  t(`auth.assistant.summary.look.${measure}`, { value: checkValue(measure, value) });

export const checkValue = (measure: AiSummaryCheck, value: number): string =>
  shown(measure === 'purchasing.overdue' ? 'rupiah' : 'count', value);

/** "biasanya sekitar 11"; one watched for being high is said against its top. Null for a new store. */
export function usualText({ usual, stands, unit }: SummaryFigure): string | null {
  if (usual === null) return null;
  if (stands === 'high') {
    return t('auth.assistant.summary.usualUpTo', { amount: shown(unit, usual.high) });
  }
  return usual.median === 0
    ? t('auth.assistant.summary.usualNone')
    : t('auth.assistant.summary.usual', { amount: shown(unit, usual.median) });
}

const detailOf = (store: string, usual: string | null): string =>
  usual === null ? store : `${store} · ${usual}`;

const withoutYear = (day: string): string => aiDayName(day).replace(/\u00a0\d{4}$/, '');

/** The records of a finding, called by what was done: "Servisan dibatalkan (31)". */
function weekSource(source: AskSource, today: string): AnswerData[] {
  return answerSources([source], today).flatMap((one): AnswerData[] => {
    if (one.kind === 'screen') return [];
    if (one.kind === 'figure' || source.kind !== 'changes' || source.about === undefined) {
      return [one];
    }
    const { about } = source;
    // Rows that are counts, a week each, are not themselves counted.
    const counts = source.rows.some((row) => row.value !== null);
    const stores = [...new Set(source.rows.map((row) => row.storeName))];
    return [
      {
        ...one,
        list: {
          ...one.list,
          title: about,
          sections: one.list.sections.map((section) => ({
            ...section,
            // The card's title says it for all of them.
            rows: section.rows.map((row) =>
              row.title.startsWith(`${about}: `)
                ? { ...row, title: row.title.slice(about.length + 2) }
                : row,
            ),
          })),
          // What a count is read against stands beside it.
          whole: counts,
          count: counts ? null : one.list.count,
          meta: stores.length === 1 ? stores[0]! : '',
        },
      },
    ];
  });
}

function weekView(
  week: NonNullable<SummaryRes['week']>,
  names: ReadonlyMap<string, string>,
): SummaryWeek {
  const [from, to] = [withoutYear(week.from), withoutYear(week.to)];
  const findings = week.findings.map((finding) => ({
    key: finding.id,
    title: finding.title,
    text: finding.text,
    store: storeOf(finding, names) ?? t('auth.assistant.summary.week.all'),
    verdict: finding.verdict,
    sources: finding.sources.flatMap((source) => weekSource(source, week.to)),
  }));
  const [first, ...others] = findings;
  const heading = t('auth.assistant.summary.week.heading', {
    // "21 sampai 27 Desember", the month said once when both days are in it.
    from: week.from.slice(0, 7) === week.to.slice(0, 7) ? from.replace(/\u00a0.*$/, '') : from,
    to,
  });
  const unchecked =
    week.unchecked === 0
      ? null
      : t('auth.assistant.summary.week.unchecked', { count: week.unchecked });
  const last =
    others.length === 0
      ? t('auth.assistant.summary.week.last')
      : t('auth.assistant.summary.week.lastMore', { count: others.length });
  return {
    heading,
    findings: findings.slice(0, WEEK_FINDINGS_SHOWN),
    more: findings.slice(WEEK_FINDINGS_SHOWN),
    note: unchecked ?? (first === undefined ? t('auth.assistant.summary.week.nothing') : null),
    card:
      first !== undefined
        ? { text: first.title, detail: `${first.store}\u00a0· ${last}` }
        : unchecked !== null
          ? { text: unchecked, detail: heading }
          : null,
  };
}

const storeOf = (
  { storeId }: { readonly storeId: string | null },
  names: ReadonlyMap<string, string>,
): string | null => (storeId === null ? null : (names.get(storeId) ?? null));

export function summaryView(summary: SummaryRes): SummaryView {
  const found: { readonly rank: number; readonly value: number; readonly look: SummaryLook }[] = [];
  const stores = summary.stores.map((store) => {
    const rows = store.figures.map((figure): SummaryRow => {
      const label = t(`auth.assistant.measure.${figure.measure}`);
      const value = shown(figure.unit, figure.value);
      const usual = usualText(figure);
      if (figure.stands !== null) {
        found.push({
          rank: LOOK_RANK[figure.measure],
          value: figure.value,
          look: {
            key: `${store.id}:${figure.measure}`,
            store: store.name,
            text: t(`auth.assistant.summary.look.${figure.measure}`, { value }),
            detail: detailOf(store.name, usual),
          },
        });
      }
      return { key: figure.measure, label, value, usual, stands: figure.stands };
    });
    for (const check of store.checks) {
      if (check.value === 0) continue;
      found.push({
        rank: LOOK_RANK[check.measure],
        value: check.value,
        look: {
          key: `${store.id}:${check.measure}`,
          store: store.name,
          text: checkText(check.measure, check.value),
          detail: store.name,
        },
      });
    }
    return { key: store.id, name: store.name, rows };
  });
  const names = new Map(summary.stores.map((store) => [store.id, store.name]));
  const findings = (summary.findings ?? []).map((finding): SummaryFindingView => ({
    key: finding.id,
    text: finding.text,
    store: storeOf(finding, names),
    verdict: finding.verdict,
  }));
  // Of one kind, the store with the most of it leads.
  const looks = found.sort((a, b) => a.rank - b.rank || b.value - a.value).map(({ look }) => look);
  const week = summary.week === undefined ? null : weekView(summary.week, names);
  const blank =
    week === null &&
    looks.length === 0 &&
    findings.length === 0 &&
    summary.stores.every(({ figures }) =>
      figures.every((figure) => figure.value === 0 && figure.usual === null),
    );
  return { week, looks, blank, findings, stores };
}

/** Beranda's card title for a store day, the year left out (it is always a recent day): "Ringkasan 30 November". */
export function summaryCardTitle(day: string): string {
  return t('auth.assistant.summary.cardTitle', { day: withoutYear(day) });
}
