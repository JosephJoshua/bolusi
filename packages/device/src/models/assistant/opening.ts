// What Tanya AI says first when it opens (docs/ai.md, "Speaking first"): what needs a look in the
// stores right now, each with the question that asks more about it. Counted, no model.
import {
  AI_SUMMARY_HOUR,
  storeClock,
  type AiSummaryCheck,
  type AiSummaryMeasure,
  type SummaryRes,
} from '@bolusi/schemas';
import { t } from '@bolusi/i18n';

import { checkValue, shown, usualText } from './summary.js';

export interface OpeningPoint {
  readonly key: string;
  /** The part of the business it is about, for its icon. */
  readonly topic: OpeningTopic;
  /** "9 servisan terlambat". */
  readonly text: string;
  /** The stores it is in, "Sorong Kota 5 · Sentani 4", or one store's usual day; null for neither. */
  readonly detail: string | null;
  /** Asked when it is tapped. */
  readonly question: string;
}

export interface OpeningView {
  /** The most pressing first. */
  readonly points: readonly OpeningPoint[];
  /** The day's summary holds more of them. */
  readonly more: boolean;
  /** Everything watched was counted in every store, and nothing needs a look. */
  readonly quiet: boolean;
}

/** The most said at once: more is a list to work through, and the summary has it. */
const SHOWN = 3;

/** What to say, the most pressing first. Slow items wait for the evening: they stay slow for weeks. */
const CHECKS = {
  first: ['repair.late', 'purchasing.overdue'],
  last: ['inventory.low'],
} as const satisfies Record<string, readonly AiSummaryCheck[]>;
const FIGURES = [
  'money.refunds',
  'repair.cancelled',
  'money.costs',
  'repair.received',
  'money.payments',
] as const satisfies readonly AiSummaryMeasure[];

type Asked = (typeof CHECKS)[keyof typeof CHECKS][number] | (typeof FIGURES)[number];

export type OpeningTopic = Asked extends `${infer Topic}.${string}` ? Topic : never;

const TOPICS = {
  'repair.late': 'repair',
  'repair.cancelled': 'repair',
  'repair.received': 'repair',
  'purchasing.overdue': 'purchasing',
  'inventory.low': 'inventory',
  'money.refunds': 'money',
  'money.costs': 'money',
  'money.payments': 'money',
} as const satisfies Record<Asked, OpeningTopic>;

interface InStore {
  readonly name: string;
  readonly value: number;
  /** "biasanya paling banyak Rp 300.000". */
  readonly usual: string | null;
}

/** "Selamat pagi" until 11 on the store's clock, siang until 15, sore until 18, then malam. */
export function openingGreeting(now: number): string {
  const { hours } = storeClock(now);
  const part =
    hours < 4 || hours >= 18
      ? 'evening'
      : hours < 11
        ? 'morning'
        : hours < 15
          ? 'day'
          : 'afternoon';
  return t(`auth.assistant.opening.${part}`);
}

/** One line for one thing, over every store it is in. */
function point(
  measure: Asked,
  stores: readonly InStore[],
  say: (value: number) => string,
  single: boolean,
): readonly OpeningPoint[] {
  const [one, ...others] = stores;
  if (one === undefined) return [];
  const alone = others.length === 0;
  const detail = alone
    ? [...(single ? [] : [one.name]), ...(one.usual === null ? [] : [one.usual])]
    : stores.map(({ name, value }) => `${name} ${say(value)}`);
  return [
    {
      key: measure,
      topic: TOPICS[measure],
      text: t(`auth.assistant.summary.look.${measure}`, {
        value: say(stores.reduce((sum, { value }) => sum + value, 0)),
      }),
      detail: detail.length === 0 ? null : detail.join(' · '),
      question: t(`auth.assistant.opening.ask.${measure}`, {
        where: alone && !single ? t('auth.assistant.opening.at', { store: one.name }) : '',
      }),
    },
  ];
}

/** The store day so far (`summary` of today), as said first. */
export function openingView(summary: SummaryRes, now: number): OpeningView {
  // A slow day is news only once it is over.
  const closed = storeClock(now).hours >= AI_SUMMARY_HOUR;
  const single = summary.stores.length === 1;
  const waiting = (measure: AiSummaryCheck & Asked): readonly OpeningPoint[] =>
    point(
      measure,
      summary.stores.flatMap(({ name, checks }) => {
        const value = checks.find((one) => one.measure === measure)?.value ?? 0;
        return value === 0 ? [] : [{ name, value, usual: null }];
      }),
      (value) => checkValue(measure, value),
      single,
    );
  const points = [
    ...CHECKS.first.flatMap(waiting),
    ...FIGURES.flatMap((measure) => {
      const found = summary.stores.flatMap(({ name, figures }) =>
        figures
          .filter(
            (one) =>
              one.measure === measure &&
              (one.stands === 'high' || (closed && one.stands === 'low')),
          )
          .map((figure) => ({
            name,
            value: figure.value,
            usual: usualText(figure),
            unit: figure.unit,
          })),
      );
      return point(measure, found, (value) => shown(found[0]!.unit, value), single);
    }),
    ...CHECKS.last.flatMap(waiting),
  ];
  // What the person may not read, or a store too new to have a usual day, is not called quiet.
  const judged =
    summary.stores.length > 0 &&
    summary.stores.every(
      ({ checks, figures }) =>
        [...CHECKS.first, ...CHECKS.last].every((measure) =>
          checks.some((one) => one.measure === measure),
        ) &&
        FIGURES.every((measure) =>
          figures.some((one) => one.measure === measure && one.usual !== null),
        ),
    );
  return {
    points: points.slice(0, SHOWN),
    more: points.length > SHOWN,
    quiet: judged && points.length === 0,
  };
}
