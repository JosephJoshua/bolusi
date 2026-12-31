// The cases of the weekly check (unusual/find.ts) put in words: what the model reads of each before
// it looks into it, and the records the main owner opens under a finding (docs/ai.md, "Weekly check").
import { formatNumber, translateOpType } from '@bolusi/i18n';
import { ASK_RECORDS_MAX, storeDayOf } from '@bolusi/schemas';

import { changeEntries, changesById } from '../oplog/change-log.js';
import { namesOfIds } from '../oplog/op-details.js';
import { isRupiah, sentencesIn } from '../unusual/facts.js';
import { HISTORY_WEEKS, SILENT_DAYS, type Case } from '../unusual/find.js';
import type { Looked } from '../unusual/read.js';

import { appReads } from './app-reads.js';
import { entries, type EntryOf } from './entry-kit.js';
import { changeEntry, markCustomers } from './record-tools.js';
import { dayMonthName } from './summary.js';
import { ToolRefusal, type ToolOutcome, type ToolRun } from './tool-kit.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const UUID = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi;
/** Records of each case the model reads before it asks for more. */
const EXAMPLES = 5;
/** Days and people counted of one case. */
const COUNTED_MAX = 10;
const SOONER = '@days since the last change=far below similar';
const LATER = '@days since the last change=far above similar';
/** The sentences read of one record. */
const WROTE_MAX = 4;
const WROTE_CHARS = 200;
/** Weeks put together in the count of a slow change. */
const MONTH_WEEKS = 4;

/** A case as it is looked into, by its number. */
export interface OpenCase {
  readonly number: number;
  readonly case: Case;
  /** The end of the week looked at. */
  readonly end: number;
  readonly looked: Looked;
}

const ALL_STORES = 'Semua toko';

const dayName = (at: number): string => dayMonthName(storeDayOf(at));

const percent = (share: number): string =>
  `${formatNumber(Math.round(share * (share < 0.1 ? 1_000 : 100)) / (share < 0.1 ? 10 : 1))}%`;

/** How the engine's numbers read, said once: what each kind of case is. */
function measured({ case: one, looked }: OpenCase): string {
  const { kind, seen, of, usual, against, similarBy, days, what } = one;
  const beside = against === 'past' ? 'here before' : 'at the others';
  const alike = similarBy.length === 0 ? '' : ` with the same ${similarBy.join(' and ')}`;
  switch (kind) {
    case 'share':
      return looked.inPart(one)
        ? `${percent(seen / of)} of them say this, usually ${percent(usual)} ${beside}`
        : `${String(seen)} of ${String(of)} (${percent(seen / of)}) say this, usually ${percent(usual)} ${beside}`;
    case 'level':
      return `${String(Math.abs(seen))}% ${what[1]!} than changes${alike}, compared with ${beside}`;
    case 'single':
      return `${String(seen)}, where changes${alike} usually have ${String(usual)}`;
    case 'volume':
      return `${String(seen)} in the week, usually ${String(usual)} a week`;
    case 'trend':
      return `about ${String(Math.abs(seen))}% ${seen < 0 ? 'fewer' : 'more'} a week than ${String(of)} weeks ago, little by little`;
    case 'silent':
      return `none at all on ${String(seen)} of the last ${String(days)} days, on weekdays that nearly always have some`;
  }
}

/** The weeks or days a count is made of, for a case that is about how many. */
function countRows({ case: one, end, looked }: OpenCase, storeName: string): EntryOf[] {
  const { type, whom, kind } = one;
  const row = (from: number, to: number, count: number, alert = false): EntryOf => ({
    id: `${type}-${storeDayOf(from)}`,
    storeId: whom.storeId ?? '',
    storeName,
    title: to - from <= DAY_MS ? dayName(from) : `${dayName(from)} sampai ${dayName(to - DAY_MS)}`,
    facts: [],
    value: { value: count, unit: 'count' },
    ...(alert ? { status: { text: 'Tidak ada', alert: true } } : {}),
  });
  if (kind === 'silent') {
    const counts = new Map(
      looked.days
        .filter((day) => day.type === type && day.storeId === whom.storeId)
        .map((day) => [day.ago, day.count]),
    );
    const shown = Math.min(ASK_RECORDS_MAX, SILENT_DAYS);
    return Array.from({ length: shown }, (_, ago) => {
      const from = end - (ago + 1) * DAY_MS;
      return row(from, from + DAY_MS, counts.get(ago) ?? 0, one.similarBy.includes(String(ago)));
    });
  }
  const weeks = Array<number>(HISTORY_WEEKS).fill(0);
  for (const { type: of, storeId, userId, week, count } of looked.weeks) {
    if (of !== type) continue;
    if (whom.storeId !== null && whom.storeId !== storeId) continue;
    if (whom.userId !== null && whom.userId !== userId) continue;
    weeks[week]! += count;
  }
  const step = kind === 'trend' ? MONTH_WEEKS : 1;
  const rows = kind === 'trend' ? Math.floor(one.of / step) : 9;
  return Array.from({ length: rows }, (_, back) => {
    const to = HISTORY_WEEKS - back * step;
    const count = weeks.slice(to - step, to).reduce((sum, week) => sum + week, 0);
    const until = end - back * step * WEEK_MS;
    return row(until - step * WEEK_MS, until, count);
  });
}

/** How often each comes up, the most first. */
function most(all: readonly string[]): Record<string, number> {
  const times = new Map<string, number>();
  for (const one of all) times.set(one, (times.get(one) ?? 0) + 1);
  return Object.fromEntries([...times].sort((a, b) => b[1] - a[1]).slice(0, COUNTED_MAX));
}

const storeOf = (on: ToolRun, id: string | null): string =>
  id === null ? ALL_STORES : (on.person.stores.find((one) => one.id === id)?.name ?? '');

/** The records of a case, newest first, a page at a time; how many there were when it is a count. */
export async function readCase(on: ToolRun, open: OpenCase, from = 0): Promise<ToolOutcome> {
  const { case: one, looked } = open;
  const app = appReads(on);
  const about = translateOpType(one.type);
  if (one.ids.length === 0) {
    const rows = countRows(open, storeOf(on, one.whom.storeId));
    return entries(on, app, 'changes', rows, {}, { about });
  }
  const page = await changesById(on.db, one.ids.slice(from, from + ASK_RECORDS_MAX));
  if (page.length === 0) throw new ToolRefusal('There are no more records of this case.');
  await markCustomers(on, page);
  const drawn = looked.inPart(one);
  const outcome = entries(
    on,
    app,
    'changes',
    (await changeEntries(on.db, page)).map(changeEntry),
    drawn ? { note: 'only some of them were read: never say how many there are' } : {},
    { about, found: drawn ? page.length : one.ids.length },
  );
  const { rows, ...rest } = outcome.result as { readonly rows: readonly object[] };
  // The words people wrote on them, which say why more often than any figure does.
  const wrote = page.map(({ payload }) =>
    sentencesIn(payload)
      .slice(0, WROTE_MAX)
      .map((text) => on.names.hideTyped(text.slice(0, WROTE_CHARS))),
  );
  return {
    ...outcome,
    result: {
      ...rest,
      rows: rows.map((row, at) => (wrote[at]!.length === 0 ? row : { ...row, wrote: wrote[at] })),
    },
  };
}

/** Which other cases are largely about the same records, by number: often one story seen twice. */
export async function sameRecords(
  on: ToolRun,
  cases: readonly OpenCase[],
): Promise<ReadonlyMap<number, readonly number[]>> {
  const all = await changesById(on.db, [...new Set(cases.flatMap((one) => one.case.ids))]);
  const recordOf = new Map(
    all.map((row) => {
      const document = (row.payload['document'] as { readonly id?: unknown } | undefined)?.id;
      return [row.id, typeof document === 'string' ? document : row.entityId];
    }),
  );
  const about = cases.map((one) => ({
    number: one.number,
    records: new Set(one.case.ids.flatMap((id) => recordOf.get(id) ?? [])),
  }));
  return new Map(
    about.map((one) => [
      one.number,
      about.flatMap((other) => {
        const shared = [...one.records].filter((id) => other.records.has(id)).length;
        const least = Math.min(one.records.size, other.records.size);
        return other !== one && shared > 0 && shared >= least / 2 ? [other.number] : [];
      }),
    ]),
  );
}

/** A case as the model first reads it: what stands out, how far, and a few of its records. */
export async function describedCase(on: ToolRun, open: OpenCase): Promise<object> {
  const { number, case: one, end, looked } = open;
  const { whom, what, days, ids, rupiah } = one;
  const outcome = await readCase(on, open);
  const { rows } = outcome.result as { rows: readonly object[] };
  const all = await changesById(on.db, ids);
  const people = await namesOfIds(on.db, [
    ...new Set([
      ...all.flatMap((row) => row.userId ?? []),
      ...(whom.userId === null ? [] : [whom.userId]),
      ...what.flatMap((mark) => mark.match(UUID) ?? []),
    ]),
  ]);
  const said = (mark: string): string =>
    on.names.hideTyped(
      mark
        .replace(SOONER, 'made much sooner after the last change of its record than usual')
        .replace(LATER, 'made much later after the last change of its record than usual')
        .replace(UUID, (id) => people.get(id) ?? 'one certain record'),
    );
  return {
    case: number,
    change: translateOpType(one.type),
    type: one.type,
    store: storeOf(on, whom.storeId),
    ...(whom.userId === null ? {} : { person: people.get(whom.userId) ?? '' }),
    days: `${storeDayOf(end - days * DAY_MS)} to ${storeDayOf(end - 1)}`,
    ...(one.kind === 'share' ? { says: what.map(said) } : {}),
    ...(one.kind === 'level' || one.kind === 'single' ? { number: said(what[0]!) } : {}),
    measured: measured(open),
    ...(isRupiah(Math.round(rupiah)) ? { rupiahInvolved: Math.round(rupiah) } : {}),
    ...(ids.length <= EXAMPLES || looked.inPart(one)
      ? {}
      : {
          byPerson: most(all.flatMap((row) => people.get(row.userId ?? '') ?? [])),
          byDay: most(all.map((row) => storeDayOf(row.at))),
        }),
    ...(ids.length === 0 ? { counts: rows } : { someOfThem: rows.slice(0, EXAMPLES) }),
  };
}
