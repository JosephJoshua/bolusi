// What a reminder waits for (docs/ai.md, "Reminders"): a record of one kind, or a figure passing a
// value. Read as the person who asked, by the same rules as the rest of the app, and worded here
// without a model, so it costs nothing and says only what the books hold.
import type { TenantDb } from '@bolusi/db-server';
import { formatMoney, formatNumber } from '@bolusi/i18n';
import { LATE_DAYS_BACK, MONEY_PERMISSION } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import {
  storeDayOf,
  type AiMeasure,
  type ReminderRecord,
  type ReminderWhen,
} from '@bolusi/schemas';
import { sql } from 'kysely';

import {
  cashMovesReadable,
  categoryLabels,
  measurePermission,
  MOVED_MONEY,
  openDrawers,
  runMeasure,
} from './catalog.js';
import { clock, type AskPerson, type AskRead } from './tool-kit.js';

import { serverWords } from '../words.js';

const DAY_MS = 86_400_000;
/** A device that was offline sends what happened days later; older than this it is no news. */
const NEWS_MS = 7 * DAY_MS;
/** A count that is off is often counted again at once: it is told when nothing followed it. */
const RECOUNT_MS = 10 * 60_000;
/** The most records told in one go; the rest is said as a number. */
export const TOLD_LISTED = 5;
/** A day's or month's "at most" is judged once it is all but over (WIT). */
const LATE_CLOCK = '21:00';

type Readable = (permission: string) => Promise<readonly string[]>;
type RecordWhen = Extract<ReminderWhen, { on: 'record' }>;
type FigureWhen = Extract<ReminderWhen, { on: 'figure' }>;

/** Who may be told of each kind: whoever reads it in the app itself. */
const RECORD_PERMISSION: Readonly<Record<ReminderRecord, string>> = {
  refund: MONEY_PERMISSION.read,
  cost: MONEY_PERMISSION.read,
  // What a count is short is seen by whoever settles it; everyone else counts blind.
  cashDifference: MONEY_PERMISSION.adjustCash,
  repairCancelled: REPAIR_PERMISSION.read,
  saleCancelled: MONEY_PERMISSION.read,
};

/** The permission a reminder of this kind reads with; null for one set by the clock. */
export function reminderPermission(when: ReminderWhen): string | null {
  if (when.on === 'record') return RECORD_PERMISSION[when.record];
  return when.on === 'figure' ? measurePermission(when.measure) : null;
}

/** What the business calls a figure. */
export function figureName(measure: AiMeasure): string {
  return serverWords().t(`auth.assistant.measure.${measure}`, { lng: 'id' });
}

/** Something to tell: the words, what they were read with, and what must not be told again. */
export interface News {
  readonly answer: string;
  readonly reads: readonly AskRead[];
  readonly followUps: readonly string[];
  readonly records?: readonly string[];
  readonly fired?: string | null;
}

interface Happened {
  readonly id: string;
  readonly storeId: string;
  readonly at: number;
  readonly amount: number;
  /** When the money moved, for one written down on a later day. */
  readonly movedAt?: number;
  /** What it was on or for: a number, a category with its reason. */
  readonly about: string | null;
  /** A servisan closed because the phone could not be repaired, not cancelled. */
  readonly unrepairable?: boolean;
}

/** Everything of the kind that happened since, the reminder was not yet told, oldest first. */
async function happened(
  db: TenantDb,
  { record, fromRp = 1 }: RecordWhen,
  on: {
    readonly reminderId: string;
    readonly storeIds: readonly string[];
    readonly person: Pick<AskPerson, 'userId' | 'readable' | 'rolesIn'>;
    readonly since: number;
    readonly now: number;
  },
): Promise<Happened[]> {
  const since = String(Math.max(on.since, on.now - NEWS_MS));
  const untold = (id: string) => sql<boolean>`NOT EXISTS (
    SELECT 1 FROM ai_reminder_told told
     WHERE told.reminder_id = ${on.reminderId}::uuid AND told.record_id = ${sql.ref(id)})`;
  const stores = [...on.storeIds];

  if (record === 'repairCancelled') {
    const rows = await db
      .selectFrom('repairTickets as t')
      .select(['t.id', 't.storeId', 't.cancelledAt', 't.ticketNumber'])
      .select(['t.deviceBrand', 't.deviceModel', 't.unrepairableReason'])
      .where('t.storeId', 'in', stores)
      .where('t.cancelledAt', '>=', since)
      .where(untold('t.id'))
      .orderBy('t.cancelledAt')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      storeId: row.storeId,
      at: Number(row.cancelledAt),
      amount: 0,
      about: `${row.ticketNumber} (${row.deviceBrand} ${row.deviceModel})`,
      unrepairable: row.unrepairableReason !== null,
    }));
  }
  if (record === 'saleCancelled') {
    const rows = await db
      .selectFrom('salesSales as s')
      .select(['s.id', 's.storeId', 's.cancelledAt', 's.saleNumber', 's.total'])
      .where('s.storeId', 'in', stores)
      .where('s.cancelledAt', '>=', since)
      .where('s.total', '>=', String(fromRp))
      .where(untold('s.id'))
      .orderBy('s.cancelledAt')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      storeId: row.storeId,
      at: Number(row.cancelledAt),
      amount: Number(row.total),
      about: row.saleNumber,
    }));
  }

  // One recorded late stands on an earlier day (money/late.ts); it is news when written down.
  const writtenDown = sql<string>`COALESCE(e.recorded_at, e.created_at)`;
  let entries = db
    .selectFrom('moneyEntries as e')
    .select(['e.id', 'e.storeId', 'e.createdAt', 'e.recordedAt', 'e.amount', 'e.expectedSeen'])
    .select(['e.documentLabel', 'e.category', 'e.reason'])
    .where('e.storeId', 'in', stores)
    .where('e.voidedAt', 'is', null)
    .where(writtenDown, '>=', since)
    // The same rule by its indexed column: no late day lies further back.
    .where('e.createdAt', '>=', String(Number(since) - (LATE_DAYS_BACK + 1) * DAY_MS))
    .where(untold('e.id'))
    .where(await openDrawers(db, stores, on.person))
    .orderBy(writtenDown);
  if (record === 'cashDifference') {
    entries = entries
      .where('e.kind', '=', 'cash_counted')
      .where(sql<boolean>`ABS(e.amount - e.expected_seen) >= ${fromRp}`)
      .where('e.createdAt', '<=', String(on.now - RECOUNT_MS))
      .where(
        sql<boolean>`NOT EXISTS (
          SELECT 1 FROM money_entries again
           WHERE again.store_id = e.store_id AND again.kind = 'cash_counted'
             AND again.drawer IS NOT DISTINCT FROM e.drawer
             AND again.created_at > e.created_at AND again.created_at <= e.created_at + ${RECOUNT_MS})`,
      )
      // A drawer's first count that finds more than the book finds the money it started with.
      .where(
        sql<boolean>`(e.amount < e.expected_seen OR EXISTS (
          SELECT 1 FROM money_entries first
           WHERE first.store_id = e.store_id AND first.kind = 'cash_counted'
             AND first.drawer IS NOT DISTINCT FROM e.drawer
             AND first.created_at < e.created_at
             AND first.id IS DISTINCT FROM e.related_entry_id))`,
      )
      // The count that follows a check stands for both, and what they settled themselves is no news.
      .where(
        sql<boolean>`NOT EXISTS (
          SELECT 1 FROM money_entries after
           WHERE after.related_entry_id = e.id AND after.voided_at IS NULL
             AND (after.kind = 'cash_counted'
               OR (after.kind = 'cash_adjusted' AND after.created_by = ${on.person.userId}::uuid)))`,
      );
  } else {
    entries = entries.where('e.amount', '>=', String(fromRp));
    entries =
      record === 'refund'
        ? entries.where('e.kind', '=', 'refund_paid').where(MOVED_MONEY)
        : entries
            .where('e.kind', '=', 'cash_moved')
            .where('e.subKind', '=', 'expense')
            .where(await cashMovesReadable(db, on.person.readable));
  }
  const rows = await entries.execute();
  const labels =
    record === 'cost' ? await categoryLabels(db, 'expense') : new Map<string, string>();
  return rows.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    at: Number(row.recordedAt ?? row.createdAt),
    ...(row.recordedAt === null ? {} : { movedAt: Number(row.createdAt) }),
    amount: Number(row.amount) - (record === 'cashDifference' ? Number(row.expectedSeen) : 0),
    about:
      record === 'cost'
        ? [labels.get(row.category ?? '') ?? labels.get(''), row.reason]
            .filter((one) => one !== undefined && one !== null && one !== '')
            .join(', ')
        : record === 'refund'
          ? row.documentLabel
          : null,
  }));
}

/** One record in words, without its place and time. */
function worded(record: ReminderRecord, { amount, about, unrepairable }: Happened): string {
  const rp = `**${formatMoney(Math.abs(amount))}**`;
  const of = about === null || about === '' ? '' : `, ${about}`;
  switch (record) {
    case 'refund':
      return `Pengembalian dana ${rp}${of}`;
    case 'cost':
      return `Biaya toko ${rp}${of}`;
    case 'cashDifference':
      return `Uang kas ${amount < 0 ? 'kurang' : 'lebih'} ${rp} saat dihitung`;
    case 'repairCancelled':
      return `Servisan **${about ?? ''}** ${unrepairable === true ? 'ditandai tidak bisa diperbaiki' : 'dibatalkan'}`;
    case 'saleCancelled':
      return `Penjualan ${about ?? ''} seharga ${rp} dibatalkan`;
  }
}

const RECORD_NEXT: Readonly<Record<ReminderRecord, readonly string[]>> = {
  refund: ['Berapa pengembalian dana bulan ini?', 'Apa saja pengembalian dana minggu ini?'],
  cost: ['Berapa biaya toko bulan ini?', 'Apa saja biaya toko minggu ini?'],
  cashDifference: ['Berapa selisih kas bulan ini?', 'Toko mana yang uang kasnya selisih?'],
  repairCancelled: [
    'Berapa servisan yang batal bulan ini?',
    'Servisan apa saja yang batal minggu ini?',
  ],
  saleCancelled: [
    'Berapa penjualan barang bulan ini?',
    'Penjualan apa saja yang batal minggu ini?',
  ],
};

/** "28/11", a moment's store day. */
function dayOfMonth(at: number): string {
  const [, month, date] = storeDayOf(at).split('-').map(Number) as [number, number, number];
  return `${String(date)}/${String(month)}`;
}

/** "hari ini pukul 14.05", or the day when a device sent it later. */
function whenSaid({ at, movedAt }: Happened, now: number): string {
  if (movedAt !== undefined) return `tanggal ${dayOfMonth(movedAt)}, baru dicatat`;
  const said = `pukul ${clock(at).slice(11).replace(':', '.')}`;
  return storeDayOf(at) === storeDayOf(now) ? said : `${dayOfMonth(at)} ${said}`;
}

/** What happened that a reminder waits for; null when there is nothing new. */
export async function recordNews(
  db: TenantDb,
  when: RecordWhen,
  on: Parameters<typeof happened>[2] & { readonly storeNames: ReadonlyMap<string, string> },
): Promise<News | null> {
  const all = await happened(db, when, on);
  if (all.length === 0) return null;
  serverWords();
  const lines = all
    .slice(0, TOLD_LISTED)
    .map(
      (one) =>
        `${worded(when.record, one)} di ${on.storeNames.get(one.storeId) ?? ''}, ${whenSaid(one, on.now)}.`,
    );
  const more = all.length - lines.length;
  return {
    answer:
      lines.length === 1
        ? lines[0]!
        : [
            `Ada ${formatNumber(all.length)} kejadian baru:`,
            ...lines.map((line) => `- ${line}`),
            ...(more === 0 ? [] : [`- Dan ${formatNumber(more)} lainnya.`]),
          ].join('\n'),
    reads: [
      {
        permission: RECORD_PERMISSION[when.record],
        storeIds: [...new Set(all.map((one) => one.storeId))],
      },
    ],
    followUps: RECORD_NEXT[when.record],
    records: all.map((one) => one.id),
  };
}

const PERIOD_SAID = {
  now: 'sekarang',
  day: 'hari ini',
  month: 'bulan ini',
  dayBefore: 'kemarin',
  monthBefore: 'bulan lalu',
} as const;

/** The days a figure is counted over, `period` to keep them told by. */
interface Span {
  readonly period: string;
  readonly from: string;
  readonly to: string;
  readonly said: keyof typeof PERIOD_SAID;
}

/** "A dan B", "A, B, dan C", or how many when they are more. */
function storesSaid(names: readonly string[]): string {
  if (names.length > 3) return `${formatNumber(names.length)} toko`;
  return names.length === 3 ? `${names[0]!}, ${names[1]!}, dan ${names[2]!}` : names.join(' dan ');
}

/**
 * Whether a figure passed its value: told once while it stands past it, or once in the day or month
 * it is counted over. A day or month that ended since it last looked is judged first: a payment late
 * in the evening passed it too. `fired` is what to keep so it is not told again; the same as before
 * when nothing changed.
 */
export async function figureNews(
  db: TenantDb,
  when: FigureWhen,
  on: {
    readonly storeIds: readonly string[];
    readonly readable: Readable;
    readonly now: number;
    readonly fired: string | null;
    readonly lookedAt: number;
    /** They named the stores, so the news does too. */
    readonly chosen: boolean;
  },
): Promise<News | { readonly answer: null; readonly fired: string | null }> {
  const today = storeDayOf(on.now);
  const month = today.slice(0, 7);
  const spans: Span[] = [];
  if (when.over === 'now') {
    spans.push({ period: 'past', from: today, to: today, said: 'now' });
  } else if (when.over === 'day') {
    const before = storeDayOf(on.now - DAY_MS);
    if (storeDayOf(on.lookedAt) === before) {
      spans.push({ period: before, from: before, to: before, said: 'dayBefore' });
    }
    spans.push({ period: today, from: today, to: today, said: 'day' });
  } else {
    const lastBefore = storeDayOf(Date.parse(`${month}-01`) - DAY_MS);
    const before = lastBefore.slice(0, 7);
    if (storeDayOf(on.lookedAt).startsWith(before)) {
      spans.push({ period: before, from: `${before}-01`, to: lastBefore, said: 'monthBefore' });
    }
    spans.push({ period: month, from: `${month}-01`, to: today, said: 'month' });
  }
  // Every day starts at nothing: "at most" says something only once the day or month is over.
  const isLastDay = storeDayOf(on.now + DAY_MS).slice(0, 7) !== month;
  const allButOver = clock(on.now).slice(11) >= LATE_CLOCK && (when.over === 'day' || isLastDay);
  let { fired } = on;
  for (const { period, from, to, said } of spans) {
    const counting = said === 'day' || said === 'month';
    if (when.over !== 'now' && fired === period) continue;
    if (counting && when.is === 'atMost' && !allButOver) continue;
    const figure = await runMeasure(
      db,
      {
        measure: when.measure,
        from,
        to,
        by: 'total',
        storeIds: [...on.storeIds],
        ...(when.filter === undefined ? {} : { filter: when.filter }),
      },
      on.readable,
      on.now,
    );
    const past = when.is === 'atLeast' ? figure.total >= when.value : figure.total <= when.value;
    if (!past) {
      if (said === 'now') fired = null;
      continue;
    }
    if (fired === period) continue;
    serverWords();
    const amount = (value: number) =>
      figure.unit === 'rupiah' ? formatMoney(value) : formatNumber(value);
    const words = Object.values(when.filter ?? {}).filter((one) => one !== undefined);
    const name = `${figureName(when.measure)}${words.length === 0 ? '' : ` (${words.join(', ')})`}`;
    const place =
      on.chosen || figure.stores.length === 1
        ? ` di ${storesSaid(figure.stores.map((one) => one.name))}`
        : '';
    const asked =
      when.is === 'atLeast'
        ? `mencapai ${amount(when.value)} atau lebih`
        : `${said === 'now' ? 'tinggal' : 'hanya'} ${amount(when.value)} atau kurang`;
    return {
      answer: `${name}${place} ${PERIOD_SAID[said]} **${amount(figure.total)}**. Anda minta dikabari jika ${asked}.`,
      reads: [
        {
          permission: measurePermission(when.measure),
          storeIds: figure.stores.map((one) => one.id),
        },
      ],
      followUps: [],
      fired: period,
    };
  }
  return { answer: null, fired };
}
