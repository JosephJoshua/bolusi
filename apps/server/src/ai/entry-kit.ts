// Records the app's own screens word (someone's pay, a Kiriman, a change in the log), as the tools of
// Tanya AI list them: for the person under the answer, and to the model with customers as marks.
import { formatNumber } from '@bolusi/i18n';
import { ASK_RECORDS_MAX, type AskEntry, type AskEntryKind } from '@bolusi/schemas';

import type { AppReads } from './app-reads.js';
import { at, clock, listed, type over, type ToolOutcome, type ToolRun } from './tool-kit.js';

/** The goods named on one record, and the differences of one count. */
const LINES_MAX = 4;

export type Figure = AskEntry['figures'][number];
type Unit = Figure['unit'];

export const figure = (label: string, value: number, unit: Unit = 'rp'): Figure => ({
  label,
  value,
  unit,
});
/** Those that say something: a figure of nothing is left out. */
export const said = (...figures: readonly Figure[]): Figure[] =>
  figures.filter((one) => one.value !== 0);
export const facts = (...all: readonly (string | null | undefined)[]): string[] =>
  all.filter((one): one is string => one !== null && one !== undefined && one.trim() !== '');
export const pieces = (count: number): string => `${formatNumber(count)} buah`;
/** The first few lines, and how many more there are. */
export const goods = (
  lines: readonly string[],
  max: number = LINES_MAX,
  others = 'barang lainnya',
): string[] =>
  lines.length <= max
    ? [...lines]
    : [...lines.slice(0, max - 1), `${formatNumber(lines.length - max + 1)} ${others}`];

/** An entry with what most have none of left out. */
export type EntryOf = Pick<AskEntry, 'id' | 'storeId' | 'title'> & Partial<AskEntry>;

export const storeNameOf = ({ person }: ToolRun, id: string): string =>
  person.stores.find((one) => one.id === id)?.name ?? '';

const UNIT_KEY = { rp: 'Rp', pieces: 'pieces', change: 'change', count: 'count' } as const;

/** An entry as the model reads it: the same words, a customer it knows of as a mark. */
function entryRead({ names }: ToolRun, kind: AskEntryKind, entry: AskEntry): object {
  const about = entry.customerName === null ? [] : [entry.customerName];
  const hidden = (words: readonly string[]): string[] =>
    words.map((one) => names.hideTyped(one, about));
  return {
    title: names.hide(entry.title),
    store: entry.storeName,
    ...(entry.customerName === null ? {} : { customer: names.mark(entry.customerName) }),
    ...(entry.at === null
      ? {}
      : kind === 'changes'
        ? { at: clock(entry.at) }
        : { day: at(entry.at) }),
    ...(entry.value === null ? {} : { [UNIT_KEY[entry.value.unit]]: entry.value.value }),
    ...(entry.status === null ? {} : { status: entry.status.text }),
    ...(entry.facts.length === 0 ? {} : { facts: hidden(entry.facts) }),
    ...(entry.lines.length === 0 ? {} : { lines: hidden(entry.lines) }),
    ...Object.fromEntries(entry.figures.map((one) => [one.label, one.value])),
  };
}

/** What a tool found, listed for the person and told to the model. */
export function entries(
  on: ToolRun,
  app: AppReads,
  kind: AskEntryKind,
  rows: readonly EntryOf[],
  more: object = {},
  whole: { readonly about?: string; readonly found?: number } = {},
): ToolOutcome {
  const shown = rows.slice(0, ASK_RECORDS_MAX).map((row): AskEntry => ({
    customerName: null,
    at: null,
    value: null,
    status: null,
    facts: [],
    lines: [],
    figures: [],
    record: null,
    ...row,
    storeName: row.storeName ?? storeNameOf(on, row.storeId),
  }));
  const found = whole.found ?? rows.length;
  // Every customer is marked before any words are read, so a reason naming one says the mark.
  for (const one of shown) if (one.customerName !== null) on.names.mark(one.customerName);
  return {
    result: listed(
      shown.map((one) => entryRead(on, kind, one)),
      found,
      more,
    ),
    source: {
      kind,
      rows: shown,
      found,
      ...(whole.about === undefined ? {} : { about: whole.about }),
    },
    reads: app.reads(),
  };
}

export const newestFirst = (a: EntryOf, b: EntryOf): number => (b.at ?? 0) - (a.at ?? 0);
export const within = (when: number, during: ReturnType<typeof over>): boolean =>
  during === undefined || (when >= during.fromMs && when < during.beforeMs);
