// The tools of Tanya AI that read what the app's own screens show (docs/ai.md, "What it can look
// up"): pay, attendance, requests to approve, stock movements, Kiriman, Stok opname, supplier orders
// and returns. Each runs the screen's own query as the person (app-reads.ts), and its rows are
// worded as that screen words them.
import { formatNumber } from '@bolusi/i18n';
import { approvalsModule, inventoryModule, payModule, purchasingModule } from '@bolusi/modules';
import {
  APPROVAL_PERMISSION,
  approvalKindKey,
  approvalStatusLabel,
  ta,
  type ApprovalRow,
} from '@bolusi/modules/approvals';
import {
  INVENTORY_PERMISSION,
  movementChange,
  movementTitle,
  placeQty,
  ti,
} from '@bolusi/modules/inventory';
import {
  attendanceDays,
  clockTimes,
  formerStillListed,
  lateTallies,
  lateText,
  leaveKindText,
  ownStatement,
  PAY_PERMISSION,
  tpay,
  type PayKey,
  type PersonDay,
} from '@bolusi/modules/pay';
import { orderChip, PURCHASING_PERMISSION, tp } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION, REPAIR_TICKET_ENTITY } from '@bolusi/modules/repair';
import { SALES_SALE_ENTITY } from '@bolusi/modules/sales';
import {
  ASK_RECORDS_MAX,
  storeDayOf,
  type AskEntry,
  type AskEntryKind,
  type ChatCardRef,
} from '@bolusi/schemas';
import { z } from 'zod';

import {
  accountedFor,
  appReads,
  formerStaff,
  salariesAt,
  staffOf,
  type AppReads,
  type Staff,
} from './app-reads.js';
import { dayStart } from './catalog.js';
import { searchItems } from './records.js';
import {
  at,
  day,
  listed,
  looks,
  over,
  storeIds,
  storesFor,
  tool,
  ToolRefusal,
  type ToolOutcome,
  type ToolRun,
} from './tool-kit.js';

const DAY_MS = 86_400_000;
/** The longest stretch of attendance read at once. */
const ATTENDANCE_DAYS_MAX = 62;
/** The goods on a record are read while no more than this many records are listed. */
const DETAILED_MAX = 3;
/** The most changes to one item, or Kiriman, read at a store. */
const MOVES_MAX = 2_000;
const TRANSFERS_MAX = 500;
/** The most pages of a store's counts gone through for the days asked. */
const OPNAME_PAGES_MAX = 6;
/** The goods named on one record, and the differences of one count. */
const LINES_MAX = 4;

type Figure = AskEntry['figures'][number];
type Unit = Figure['unit'];

const figure = (label: string, value: number, unit: Unit = 'rp'): Figure => ({
  label,
  value,
  unit,
});
/** Those that say something: a figure of nothing is left out. */
const said = (...figures: readonly Figure[]): Figure[] => figures.filter((one) => one.value !== 0);
const facts = (...all: readonly (string | null | undefined)[]): string[] =>
  all.filter((one): one is string => one !== null && one !== undefined && one.trim() !== '');
const pieces = (count: number): string => `${formatNumber(count)} buah`;
/** The first few goods, and how many more there are. */
const goods = (lines: readonly string[]): string[] =>
  lines.length <= LINES_MAX
    ? [...lines]
    : [
        ...lines.slice(0, LINES_MAX - 1),
        `${formatNumber(lines.length - LINES_MAX + 1)} barang lainnya`,
      ];

/** An entry with what most have none of left out. */
type EntryOf = Pick<AskEntry, 'id' | 'storeId' | 'title'> & Partial<AskEntry>;

const storeNameOf = ({ person }: ToolRun, id: string): string =>
  person.stores.find((one) => one.id === id)?.name ?? '';

/** Every word of `words` is in `text`; no words match everything. */
function says(text: string, words: string | undefined): boolean {
  const lower = text.toLowerCase();
  return (words ?? '')
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '' && !HONORIFICS.has(word))
    .every((word) => lower.includes(word));
}
const HONORIFICS: ReadonlySet<string> = new Set([
  'pak',
  'bapak',
  'bu',
  'ibu',
  'kak',
  'mas',
  'mbak',
]);

const UNIT_KEY = { rp: 'Rp', pieces: 'pieces', change: 'change', count: 'count' } as const;

/** An entry as the model reads it: the same words, a customer it knows of as a mark. */
function entryRead({ names }: ToolRun, entry: AskEntry): object {
  const hidden = (words: readonly string[]): string[] => words.map((one) => names.hide(one));
  return {
    title: entry.title,
    store: entry.storeName,
    ...(entry.customerName === null ? {} : { customer: names.mark(entry.customerName) }),
    ...(entry.at === null ? {} : { day: at(entry.at) }),
    ...(entry.value === null ? {} : { [UNIT_KEY[entry.value.unit]]: entry.value.value }),
    ...(entry.status === null ? {} : { status: entry.status.text }),
    ...(entry.facts.length === 0 ? {} : { facts: hidden(entry.facts) }),
    ...(entry.lines.length === 0 ? {} : { lines: hidden(entry.lines) }),
    ...Object.fromEntries(entry.figures.map((one) => [one.label, one.value])),
  };
}

/** What a tool found, listed for the person and told to the model. */
function entries(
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
      shown.map((one) => entryRead(on, one)),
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

const newestFirst = (a: EntryOf, b: EntryOf): number => (b.at ?? 0) - (a.at ?? 0);
const within = (when: number, during: ReturnType<typeof over>): boolean =>
  during === undefined || (when >= during.fromMs && when < during.beforeMs);

// ── pay ─────────────────────────────────────────────────────────────────────────────────────

const month = z
  .string()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)
  .describe('YYYY-MM');

/** The last moment of a month that has passed, or now for the running one. */
function momentOf(asked: string | undefined, now: number): number {
  if (asked === undefined) return now;
  const [year, index] = asked.split('-').map(Number) as [number, number];
  const next =
    index === 12
      ? `${String(year + 1)}-01`
      : `${String(year)}-${String(index + 1).padStart(2, '0')}`;
  if (dayStart(`${asked}-01`) > now) throw new ToolRefusal('That month has not started yet.');
  return Math.min(now, dayStart(`${next}-01`) - 1);
}

/** The staff of a store a name asks for; everyone when none is given. */
const named = (staff: readonly Staff[], name: string | undefined): Staff[] =>
  staff.filter((one) => says(one.name, name));

const paid = (when: boolean) =>
  when
    ? ({ text: tpay('pay.board.paid'), alert: false, good: true } as const)
    : { text: tpay('pay.person.unpaid'), alert: false };
const kasbonFigure = (balance: number): Figure =>
  figure(
    balance < 0 ? tpay('pay.person.kasbonOver') : tpay('pay.person.kasbon'),
    Math.abs(balance),
  );
/** PPh 21 held back, or too much of it given back. */
const taxFigure = (amount: number): Figure =>
  figure(amount < 0 ? tpay('pay.payout.pph21Refund') : tpay('pay.payout.pph21'), Math.abs(amount));
const LEFT = 'Sudah tidak bekerja';
const COMMISSION_OWED = 'Komisi belum dibayar';
const TOTAL_PAID = 'Total dibayar';

/** A store's staff now, and those who left: a last pay or a kasbon may still be theirs. */
interface StoreStaff {
  readonly staff: readonly Staff[];
  readonly former: readonly Staff[];
}

/** What each person earned and owes at a store, for whoever reads everyone's pay. */
async function payRows(
  { db }: ToolRun,
  app: AppReads,
  storeId: string,
  { staff, former }: StoreStaff,
  when: { readonly at: number; readonly current: boolean; readonly named: boolean },
): Promise<EntryOf[]> {
  const people = [...staff, ...former];
  const page = await app.read(payModule.queries.payPeople, storeId, {
    userIds: people.map((one) => one.id),
    at: when.at,
  });
  const names = new Map(people.map((one) => [one.id, one.name]));
  const left = new Set(former.map((one) => one.id));
  // Gaji shows the salary as it is set now; a month gone by had its own.
  const then = when.current ? null : await salariesAt(db, storeId, when.at);
  return page.rows[0]!.people.flatMap((one): EntryOf[] => {
    const salary =
      then === null
        ? (one.terms?.salary ?? null)
        : (one.paid?.salary ?? then.get(one.userId) ?? null);
    const kasbon = when.current ? one.kasbon?.balance : undefined;
    const owed = when.current ? one.commissionOwed : 0;
    const listed = left.has(one.userId)
      ? one.paid !== null ||
        (when.current &&
          formerStillListed(one.lastPayRecord, { kasbon: kasbon ?? 0, commission: owed }, when.at))
      : one.paid !== null || salary !== null || owed !== 0 || (kasbon ?? 0) !== 0 || when.named;
    if (!listed) return [];
    return [
      {
        id: `${storeId}:${one.userId}`,
        storeId,
        title: names.get(one.userId) ?? '',
        status: paid(one.paidThisMonth),
        facts: facts(
          left.has(one.userId) ? LEFT : null,
          salary === null ? tpay('pay.board.noTerms') : null,
        ),
        // The first three stand for everyone, so they can be compared down the list.
        figures: [
          ...(salary === null ? [] : [figure(tpay('pay.terms.salary'), salary)]),
          ...(one.paid !== null
            ? [figure('Komisi dibayar', one.paid.commission)]
            : when.current
              ? [figure(COMMISSION_OWED, owed)]
              : []),
          // Kasbon they may not read is left out, never said to be nothing.
          ...(kasbon === undefined ? [] : [kasbonFigure(kasbon)]),
          ...(one.paid === null
            ? []
            : [
                ...said(
                  figure(COMMISSION_OWED, owed),
                  figure('Dipotong kasbon', one.paid.deduction),
                  figure(tpay('pay.payout.bpjs'), one.paid.bpjs),
                  taxFigure(one.paid.pph21),
                ),
                figure(TOTAL_PAID, one.paid.paid),
              ]),
        ],
      },
    ];
  });
}

/** Who still owes kasbon at a store, for whoever keeps kasbon but reads nobody's pay. */
async function kasbonRows(
  app: AppReads,
  storeId: string,
  { staff, former }: StoreStaff,
  byName: boolean,
): Promise<EntryOf[]> {
  const people = [...staff, ...former];
  const { rows } = await app.read(payModule.queries.kasbonBalances, storeId, {
    userIds: people.map((one) => one.id),
  });
  const names = new Map(people.map((one) => [one.id, one.name]));
  const left = new Set(former.map((one) => one.id));
  return rows
    .filter((row) => row.balance !== 0 || (byName && !left.has(row.userId)))
    .sort((a, b) => b.balance - a.balance)
    .map((row) => ({
      id: `${storeId}:${row.userId}`,
      storeId,
      title: names.get(row.userId) ?? '',
      facts: facts(
        left.has(row.userId) ? LEFT : null,
        row.balance === 0 ? tpay('pay.board.noKasbon') : null,
      ),
      figures: said(
        kasbonFigure(row.balance),
        figure(tpay('pay.kasbon.installment'), row.installment),
      ),
    }));
}

/** The person's own pay, as "Gaji saya" reads it. */
async function ownPay(on: ToolRun, app: AppReads): Promise<ToolOutcome> {
  const { person, db, now } = on;
  if (!app.holds(PAY_PERMISSION.own, person.storeId)) {
    throw new ToolRefusal('This person has no pay of their own here.');
  }
  const own = await ownStatement(
    db,
    { tenantId: person.tenantId, storeId: person.storeId, userId: person.userId },
    now,
  );
  const standing = own.payouts.filter((one) => one.voidedAt === null);
  return entries(on, app, 'pay', [
    {
      id: `${person.storeId}:${person.userId}`,
      storeId: person.storeId,
      title: 'Gaji Anda',
      status: paid(own.paidThisMonth),
      facts: facts(own.terms === null ? tpay('pay.board.noTerms') : null),
      figures: [
        ...(own.terms === null ? [] : [figure(tpay('pay.terms.salary'), own.terms.salary)]),
        ...said(
          figure(COMMISSION_OWED, own.commission.owed),
          kasbonFigure(own.kasbon?.balance ?? 0),
        ),
      ],
    },
    ...standing.slice(0, 6).map((one): EntryOf => ({
      id: one.id,
      storeId: person.storeId,
      title: `Gaji ${monthName(one.month)}`,
      at: one.createdAt,
      value: { value: one.paid, unit: 'rp' },
      figures: said(
        figure(tpay('pay.payout.salary'), one.salary),
        figure(tpay('pay.payout.commission'), one.commission),
        figure('Dipotong kasbon', one.deduction),
        figure(tpay('pay.payout.bpjs'), one.bpjs),
        taxFigure(one.pph21),
      ),
    })),
  ]);
}

const monthOnly = (index: string): string => tpay(`pay.month.m${index}` as PayKey);

/** "November 2026". */
function monthName(of: string): string {
  const [year = '', index = ''] = of.split('-');
  return `${monthOnly(index)} ${year}`;
}

/** "18 Des", or "18 Des 2025" in another year: a day inside a row's words. */
function shortDay(ms: number, now: number): string {
  const [year = '', index = '', date = ''] = storeDayOf(ms).split('-');
  const short = `${String(Number(date))} ${monthOnly(index).slice(0, 3)}`;
  return year === storeDayOf(now).slice(0, 4) ? short : `${short} ${year}`;
}

/** The days a list covers: "Hari ini", "29 Nov", "1 Nov sampai 30 Nov". */
function daysAbout(from: string, to: string, now: number): string {
  if (from !== to) {
    return `${shortDay(dayStart(from), now)} sampai ${shortDay(dayStart(to), now)}`;
  }
  return from === storeDayOf(now) ? 'Hari ini' : shortDay(dayStart(from), now);
}

// ── attendance ──────────────────────────────────────────────────────────────────────────────

/** How someone's day went, in a word or two. */
function dayStatus(one: PersonDay): { readonly text: string; readonly alert: boolean } | null {
  if (one.late > 0) return { text: lateText(one.late), alert: true };
  if (one.leave !== null) return { text: leaveKindText(one.leave.kind), alert: false };
  return one.absent ? { text: tpay('pay.attendance.absent'), alert: true } : null;
}

/** How many came, and how many did not, so nobody has to be counted off a list. */
interface DayCount {
  came: number;
  late: number;
  onLeave: number;
  missing: number;
  notInYet: number;
}

interface AttendanceOf {
  readonly rows: readonly EntryOf[];
  /** Of the one day asked; null for several. */
  readonly count: DayCount | null;
  /** On the day asked, at work or on leave by another store's books. */
  readonly elsewhere: readonly string[];
}

/** What stands out goes first, then who is away, then who came. */
const dayRank = (row: EntryOf): number =>
  row.status === null || row.status === undefined ? 2 : row.status.alert ? 0 : 1;

async function attendanceRows(
  on: ToolRun,
  app: AppReads,
  storeId: string,
  asked: { readonly from: string; readonly to: string; readonly name?: string | undefined },
  former: readonly Staff[],
): Promise<AttendanceOf> {
  const today = storeDayOf(on.now);
  const page = await app.read(payModule.queries.attendance, storeId, {
    from: dayStart(asked.from),
    to: dayStart(asked.to) + DAY_MS,
  });
  const staff = await staffOf(on.db, storeId);
  const names = new Map([...former, ...staff].map((one) => [one.id, one.name]));
  const accounted = await accountedFor(
    on.db,
    staff.map((one) => one.id),
    asked,
  );
  const days = attendanceDays(page.rows[0]!, (id) => names.get(id) ?? null, [], {
    firstDay: asked.from,
    lastDay: asked.to,
    today,
    staff,
  }).map((of) => ({
    ...of,
    people: of.people.filter((one) => !one.absent || !accounted(one.userId, of.day)),
  }));
  if (asked.from === asked.to) {
    const people = days[0]?.people ?? [];
    const here = new Set(people.map((one) => one.userId));
    const others = staff.filter((one) => !here.has(one.id));
    // Today is not over: whoever has not clocked in yet is not missing, only not here yet.
    const waited =
      asked.from === today ? others.filter((one) => !accounted(one.id, asked.from)) : [];
    const rows = [
      ...people.map((one): EntryOf => ({
        id: `${storeId}:${one.userId}`,
        storeId,
        title: one.name,
        status: dayStatus(one),
        facts: facts(clockTimes(one), one.leave?.note),
      })),
      ...waited.map((one): EntryOf => ({
        id: `${storeId}:${one.id}`,
        storeId,
        title: one.name,
        status: { text: 'Belum absen', alert: true },
      })),
    ];
    return {
      rows: rows.filter((row) => says(row.title, asked.name)),
      count: {
        came: people.filter((one) => one.clocks.length > 0).length,
        late: people.filter((one) => one.late > 0).length,
        onLeave: people.filter((one) => one.clocks.length === 0 && one.leave !== null).length,
        missing: people.filter((one) => one.absent).length,
        notInYet: waited.length,
      },
      elsewhere: others
        .filter((one) => accounted(one.id, asked.from) && says(one.name, asked.name))
        .map((one) => one.name),
    };
  }
  const tallies = new Map(lateTallies(days).map((one) => [one.userId, one]));
  const present = new Map<string, { name: string; days: number }>();
  for (const one of days.flatMap((of) => of.people)) {
    const before = present.get(one.userId)?.days ?? 0;
    present.set(one.userId, { name: one.name, days: before + (one.clocks.length > 0 ? 1 : 0) });
  }
  const rows = [...present].map(([userId, one]): EntryOf => {
    const tally = tallies.get(userId);
    const away = Object.entries(tally?.leave ?? {}) as [
      Parameters<typeof leaveKindText>[0],
      number,
    ][];
    return {
      id: `${storeId}:${userId}`,
      storeId,
      title: one.name,
      figures: [
        figure('Hari masuk', one.days, 'count'),
        figure(TIMES_LATE, tally?.times ?? 0, 'count'),
        figure(DAYS_MISSING, tally?.absent ?? 0, 'count'),
        ...said(
          figure('Menit terlambat', tally?.minutes ?? 0, 'count'),
          ...away.map(([kind, count]) =>
            figure(`Hari ${leaveKindText(kind).toLowerCase()}`, count, 'count'),
          ),
        ),
      ],
    };
  });
  return {
    rows: rows.filter((row) => says(row.title, asked.name)),
    count: null,
    elsewhere: [],
  };
}

const TIMES_LATE = 'Kali terlambat';
const DAYS_MISSING = 'Hari tidak masuk';
const figureOf = (row: EntryOf, label: string): number =>
  row.figures?.find((one) => one.label === label)?.value ?? 0;
/** Those missing most first, then those late most, in every store together. */
const mostMissed = (a: EntryOf, b: EntryOf): number =>
  figureOf(b, DAYS_MISSING) - figureOf(a, DAYS_MISSING) ||
  figureOf(b, TIMES_LATE) - figureOf(a, TIMES_LATE) ||
  a.title.localeCompare(b.title, 'id');

// ── approvals ───────────────────────────────────────────────────────────────────────────────

/** The records a request may be about that open on a page of their own. */
const TARGET_CARDS: Readonly<Record<string, ChatCardRef['kind']>> = {
  [REPAIR_TICKET_ENTITY]: 'repair.ticket',
  [SALES_SALE_ENTITY]: 'sales.sale',
};

function approvalEntry(
  storeId: string,
  row: ApprovalRow,
  now: number,
  servisan: ReadonlyMap<string, { readonly number: string; readonly customer: string | null }>,
): EntryOf {
  const ticket = servisan.get(row.targetId);
  const card = TARGET_CARDS[row.targetType];
  return {
    id: row.id,
    storeId,
    title: ta(approvalKindKey(row.kind)),
    customerName: ticket?.customer ?? row.subject?.customer ?? null,
    at: row.requestedAt,
    value: row.amount === 0 ? null : { value: row.amount, unit: 'rp' },
    status: { text: approvalStatusLabel(row.status), alert: row.status === 'waiting' },
    facts: facts(
      row.targetName,
      ticket === undefined ? row.subject?.label : `Servisan ${ticket.number}`,
      row.mine ? 'Anda yang meminta' : `Diminta oleh ${row.requestedByName ?? 'karyawan'}`,
      shortDay(row.requestedAt, now),
      `Alasan: ${row.reason}`,
      row.decidedByName === null ? null : `Dijawab oleh ${row.decidedByName}`,
      row.note,
    ),
    lines: goods((row.subject?.lines ?? []).map((line) => `${pieces(line.qty)} ${line.name}`)),
    record: card === undefined ? null : { kind: card, id: row.targetId },
  };
}

// ── goods between stores and from suppliers ─────────────────────────────────────────────────

/** A store's counts of the days asked, newest first. */
async function opnamesOf(app: AppReads, storeId: string, during: ReturnType<typeof over>) {
  const rows = [];
  let cursor = during === undefined ? null : String(during.beforeMs);
  for (let page = 0; page < OPNAME_PAGES_MAX; page += 1) {
    const read = await app.read(inventoryModule.queries.listOpnames, storeId, { cursor });
    rows.push(...read.rows);
    cursor = read.nextCursor;
    // With no days asked, the newest page is enough to say how the counting goes.
    if (cursor === null || during === undefined || Number(cursor) < during.fromMs) break;
  }
  return rows.filter((row) => within(row.startedAt, during));
}

/** Every store's name: a Kiriman may come from one the person does not ask about. */
async function everyStore({ db }: ToolRun): Promise<ReadonlyMap<string, string>> {
  const rows = await db.selectFrom('stores').select(['id', 'name']).execute();
  return new Map(rows.map((row) => [row.id, row.name]));
}

export const APP_TOOLS = {
  staff_pay: tool({
    description:
      "Read staff pay (Gaji) of one month: monthly salary, unpaid commission, kasbon still owed, whether that month is paid and what was paid. mine = the person's own pay slips. Someone who only keeps kasbon sees only kasbon. Use it for gaji, komisi, kasbon.",
    args: z.object({
      whose: z.enum(['staff', 'mine']).describe('"mine" only for the pay of the person asking'),
      name: z.string().optional().describe("a staff member's name"),
      month: month.optional().describe('YYYY-MM; leave out for the running month'),
      storeIds,
    }),
    private: true,
    look: (args) => looks('pay', args.name),
    async run(args, on) {
      const app = appReads(on);
      if (args.whose === 'mine') return ownPay(on, app);
      const reads = await on.person.readable(PAY_PERMISSION.read);
      const asked = await storesFor(
        on,
        [PAY_PERMISSION.read, PAY_PERMISSION.advances],
        args.storeIds,
      );
      const moment = momentOf(args.month, on.now);
      const month = storeDayOf(moment).slice(0, 7);
      const current = month === storeDayOf(on.now).slice(0, 7);
      // Kasbon is only known as it stands now: a month gone by is read where pay is.
      const ids = current ? asked : asked.filter((id) => reads.includes(id));
      if (ids.length === 0) {
        throw new ToolRefusal('This person may read kasbon only as it stands now.');
      }
      const byName = args.name !== undefined;
      const former = named(await formerStaff(on.db), args.name);
      const rows: EntryOf[] = [];
      for (const id of ids) {
        const people = { staff: named(await staffOf(on.db, id), args.name), former };
        if (people.staff.length + former.length === 0) continue;
        rows.push(
          ...(reads.includes(id)
            ? await payRows(on, app, id, people, { at: moment, current, named: byName })
            : await kasbonRows(app, id, people, byName)),
        );
      }
      const total = (label: string): number =>
        rows.reduce((sum, row) => sum + figureOf(row, label), 0);
      const without = (permission: string): string[] =>
        ids.filter((id) => !on.person.holds(permission, id)).map((id) => storeNameOf(on, id));
      const [noPay, noKasbon] = [without(PAY_PERMISSION.read), without(PAY_PERMISSION.advances)];
      return entries(
        on,
        app,
        'pay',
        rows,
        {
          month,
          ...(noPay.length === ids.length
            ? {}
            : {
                totalSalaryRp: total(tpay('pay.terms.salary')),
                totalPaidRp: total(TOTAL_PAID),
                ...(current ? { totalCommissionOwedRp: total(COMMISSION_OWED) } : {}),
              }),
          ...(noPay.length === 0 ? {} : { salaryAndCommissionNotAllowedIn: noPay }),
          ...(!current || noKasbon.length === ids.length
            ? {}
            : { totalKasbonRp: total(tpay('pay.person.kasbon')) }),
          ...(!current || noKasbon.length === 0 ? {} : { kasbonNotAllowedIn: noKasbon }),
          ...(rows.length === 0 && byName
            ? { hint: 'No staff member of these stores goes by that name.' }
            : {}),
        },
        { about: monthName(month) },
      );
    },
  }),

  attendance: tool({
    description: `Read staff attendance (Absensi). One day (from = to): who is in and when, who is late, on leave, missing, or has not clocked in yet today. Several days (at most ${String(ATTENDANCE_DAYS_MAX)}): each person's days present, times late, days missing and days of leave.`,
    args: z.object({
      from: day,
      to: day.describe('YYYY-MM-DD, included'),
      name: z.string().optional().describe("a staff member's name"),
      storeIds,
    }),
    private: true,
    look: (args) => looks('attendance', args.name),
    async run(args, on) {
      const during = over(args.from, args.to, on.now)!;
      if (during.beforeMs - during.fromMs > ATTENDANCE_DAYS_MAX * DAY_MS) {
        throw new ToolRefusal(`Ask at most ${String(ATTENDANCE_DAYS_MAX)} days at once.`);
      }
      const ids = await storesFor(on, PAY_PERMISSION.attendance, args.storeIds);
      const app = appReads(on);
      const former = await formerStaff(on.db);
      const rows: EntryOf[] = [];
      const counts: Record<string, DayCount> = {};
      const elsewhere = new Set<string>();
      for (const id of ids) {
        const read = await attendanceRows(on, app, id, args, former);
        rows.push(...read.rows);
        if (read.count !== null) counts[storeNameOf(on, id)] = read.count;
        for (const name of read.elsewhere) elsewhere.add(name);
      }
      const one = args.from === args.to;
      rows.sort(one ? (a, b) => dayRank(a) - dayRank(b) : mostMissed);
      // Someone listed in one of the stores asked is not said to be somewhere else.
      const away = [...elsewhere].filter((name) => !rows.some((row) => row.title === name));
      return entries(
        on,
        app,
        'attendance',
        rows,
        {
          from: args.from,
          to: args.to,
          ...(one ? { counts } : {}),
          ...(away.length === 0 ? {} : { atAnotherStoreThatDay: away }),
          ...(rows.length === 0 ? { hint: 'Nobody clocked in on these days.' } : {}),
        },
        { about: daysAbout(args.from, args.to, on.now) },
      );
    },
  }),

  find_approvals: tool({
    description:
      'List requests for approval (Minta persetujuan: diskon, batal, Bayar nanti, kasbon, retur). waiting: those waiting that this person may answer or asked for. mine: every request this person made and what came of it.',
    args: z.object({ which: z.enum(['waiting', 'mine']), storeIds }),
    private: true,
    look: () => looks('approvals'),
    async run(args, on) {
      const ids = await storesFor(on, APPROVAL_PERMISSION.use, args.storeIds);
      const app = appReads(on);
      const rows: EntryOf[] = [];
      let waitingForThem = 0;
      for (const id of ids) {
        const page = await app.read(
          approvalsModule.queries.approvalRequests,
          id,
          args.which === 'mine' ? { mine: true } : {},
        );
        const about = page.rows
          .filter((row) => row.targetType === REPAIR_TICKET_ENTITY)
          .map((row) => row.targetId);
        const tickets =
          about.length === 0 || !app.holds(REPAIR_PERMISSION.read, id)
            ? []
            : await on.db
                .selectFrom('repairTickets as t')
                .leftJoin('repairCustomers as c', 'c.id', 't.customerId')
                .select(['t.id', 't.ticketNumber', 'c.name'])
                .where('t.id', 'in', about)
                .where('t.storeId', '=', id)
                .execute();
        const servisan = new Map(
          tickets.map((row) => [row.id, { number: row.ticketNumber, customer: row.name }]),
        );
        waitingForThem += page.rows.filter((row) => row.canDecide).length;
        rows.push(...page.rows.map((row) => approvalEntry(id, row, on.now, servisan)));
      }
      return entries(on, app, 'approvals', rows.sort(newestFirst), {
        ...(args.which === 'waiting'
          ? { forThisPersonToAnswer: waitingForThem, theirOwn: rows.length - waitingForThem }
          : {}),
      });
    },
  }),

  stock_moves: tool({
    description:
      'Read the stock history of a spare part or item: each change with who, when and what for (servisan, sale, delivery, Kiriman, opname count), newest first, and the stock now. Use it for "kenapa stok LCD A15 berkurang", "siapa yang ambil".',
    args: z.object({
      words: z.string().min(1).describe('the item in their words'),
      from: day.optional(),
      to: day.optional(),
      storeIds,
    }),
    look: (args) => looks('stockMoves', args.words),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.read, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const [item, ...others] = await searchItems(on.db, args.words);
      const app = appReads(on);
      if (item === undefined) {
        return entries(on, app, 'stockMoves', [], {
          hint: 'No item goes by that; try other words.',
        });
      }
      const rows: EntryOf[] = [];
      /** What each kind of change came to, so nothing listed has to be counted up. */
      const changes: Record<string, { times: number; pieces: number }> = {};
      const stockNow: Record<string, number> = {};
      let cut = false;
      for (const id of ids) {
        const part = (
          await app.read(inventoryModule.queries.getItem, id, {
            itemId: item.id,
            ...(during === undefined
              ? {}
              : { movedFrom: during.fromMs, movedBefore: during.beforeMs }),
            movements: MOVES_MAX,
          })
        ).rows[0];
        if (part === undefined) continue;
        cut ||= part.movements.length === MOVES_MAX;
        stockNow[storeNameOf(on, id)] = part.onHand;
        for (const move of part.movements) {
          const change = placeQty(move, 'stock');
          const sum = (changes[move.kind] ??= { times: 0, pieces: 0 });
          sum.times += 1;
          sum.pieces += change;
          rows.push({
            id: move.id,
            storeId: id,
            title: movementTitle(move),
            at: move.at,
            value: { value: change, unit: 'change' },
            facts: facts(
              move.userName,
              change === 0 && move.kind !== 'counted' ? movementChange(move) : null,
              move.note,
            ),
            record: { kind: 'inventory.item', id: item.id },
          });
        }
      }
      return entries(
        on,
        app,
        'stockMoves',
        rows.sort(newestFirst),
        {
          item: item.name,
          stockNow,
          ...(cut
            ? { incomplete: 'Only the newest changes were read: ask for fewer days for totals.' }
            : { changes }),
          otherItemsLikeIt: others.slice(0, 4).map((one) => one.name),
        },
        { about: item.name },
      );
    },
  }),

  find_transfers: tool({
    description:
      'List goods sent between stores (Kiriman): number, from and to, pieces, what has not arrived. open = still on the way, short or over; all = the finished and cancelled ones too.',
    args: z.object({
      which: z.enum(['open', 'all']),
      words: z.string().optional().describe('Kiriman number or a store name'),
      from: day.optional().describe('sent from this day'),
      to: day.optional(),
      storeIds,
    }),
    look: (args) => looks('transfers', args.words),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.read, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const app = appReads(on);
      const stores = await everyStore(on);
      const seen = new Map<string, EntryOf>();
      let cut = false;
      for (const id of ids) {
        const page = await app.read(inventoryModule.queries.listTransfers, id, {
          filter: args.which,
          sentFrom: during?.fromMs ?? null,
          sentBefore: during?.beforeMs ?? null,
          limit: TRANSFERS_MAX,
        });
        cut ||= args.which === 'all' && page.rows.length === TRANSFERS_MAX;
        for (const row of page.rows) {
          // Sent between two of the stores asked, it is on both their lists.
          if (seen.has(row.id)) continue;
          const title = `${stores.get(row.fromStoreId) ?? '?'} ke ${stores.get(row.toStoreId) ?? '?'}`;
          if (!says(`${row.transferNumber} ${title}`, args.words)) continue;
          seen.set(row.id, {
            id: row.id,
            storeId: id,
            title,
            at: row.sentAt,
            value: { value: row.sentQty, unit: 'pieces' },
            status: {
              text:
                row.stage === 'partial'
                  ? `${formatNumber(row.missingQty)} dari ${pieces(row.sentQty)} belum sampai`
                  : ti(`inventory.transfer.stage.${row.stage}`),
              alert: row.stage === 'partial' || row.stage === 'over',
              ...(row.stage === 'done' ? { good: true as const } : {}),
            },
            facts: facts(
              row.transferNumber,
              `Dikirim ${shortDay(row.sentAt, on.now)}`,
              row.expectedOn === null || row.stage === 'done' || row.stage === 'cancelled'
                ? null
                : `Perkiraan tiba ${shortDay(row.expectedOn, on.now)}`,
              row.sentByName === null ? null : `Pengirim ${row.sentByName}`,
            ),
            record: { kind: 'inventory.transfer', id: row.id },
          });
        }
      }
      const rows = [...seen.values()].sort(newestFirst);
      const more = cut
        ? { incomplete: 'Only the newest Kiriman were read: ask for days to find older ones.' }
        : {};
      if (rows.length > DETAILED_MAX) return entries(on, app, 'transfers', rows, more);
      const detailed: EntryOf[] = [];
      for (const row of rows) {
        const lines = (
          await app.read(inventoryModule.queries.getTransfer, row.storeId, { transferId: row.id })
        ).rows[0]?.lines;
        detailed.push({
          ...row,
          lines: goods((lines ?? []).map((line) => `${pieces(line.sent)} ${line.name}`)),
        });
      }
      return entries(on, app, 'transfers', detailed, more);
    },
  }),

  find_opnames: tool({
    description:
      'List stock counts (Stok opname): number, how far the counting is, who started it, and for the newest what is missing or found with the largest differences.',
    args: z.object({ from: day.optional(), to: day.optional(), storeIds }),
    look: () => looks('opnames'),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.read, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const app = appReads(on);
      /** The approved ones that wrote off what nobody counted. */
      const asZero = new Map<string, boolean>();
      const rows: EntryOf[] = [];
      for (const id of ids) {
        for (const row of await opnamesOf(app, id, during)) {
          asZero.set(row.id, row.stage === 'approved' && row.missingAsZero);
          rows.push({
            id: row.id,
            storeId: id,
            title: row.opnameNumber,
            at: row.startedAt,
            status: {
              text: ti(`inventory.opname.stage.${row.stage}`),
              alert: row.stage === 'submitted',
            },
            facts: facts(
              `${formatNumber(row.countedCount)} dari ${formatNumber(row.partCount)} barang dihitung`,
              `Dimulai ${shortDay(row.startedAt, on.now)}`,
              row.startedByName === null ? null : `Oleh ${row.startedByName}`,
              row.note,
            ),
          });
        }
      }
      rows.sort(newestFirst);
      const detailed: EntryOf[] = [];
      for (const [index, row] of rows.entries()) {
        const reviewed =
          index < DETAILED_MAX && app.holds(INVENTORY_PERMISSION.manageOpname, row.storeId)
            ? (
                await app.read(inventoryModule.queries.opnameReview, row.storeId, {
                  opnameId: row.id,
                  missingAsZero: asZero.get(row.id) === true,
                })
              ).rows[0]
            : undefined;
        const off = (reviewed?.lines ?? [])
          .filter((line) => line.difference !== null && line.difference !== 0)
          .sort((a, b) => Math.abs(b.difference!) - Math.abs(a.difference!));
        detailed.push(
          reviewed === undefined
            ? row
            : {
                ...row,
                facts: facts(
                  ...(row.facts ?? []),
                  reviewed.uncountedWithStock === 0
                    ? null
                    : asZero.get(row.id) === true
                      ? `${formatNumber(reviewed.uncountedWithStock)} barang tidak dihitung, dianggap 0`
                      : `${formatNumber(reviewed.uncountedWithStock)} barang berstok belum dihitung`,
                  reviewed.unpricedLoss === true ? 'Sebagian yang kurang belum ada harganya' : null,
                ),
                lines: goods(
                  off.map((line) => {
                    const name = line.place === 'rusak' ? `${line.name} (Rusak)` : line.name;
                    return line.difference! < 0
                      ? `${name}, kurang ${formatNumber(-line.difference!)}`
                      : `${name}, lebih ${formatNumber(line.difference!)}`;
                  }),
                ),
                figures: [
                  figure('Kurang', reviewed.missingQty, 'pieces'),
                  figure('Lebih', reviewed.foundQty, 'pieces'),
                  ...(reviewed.lossValue === null
                    ? []
                    : said(figure('Nilai yang kurang', reviewed.lossValue))),
                ],
              },
        );
      }
      return entries(on, app, 'opnames', detailed);
    },
  }),

  find_orders: tool({
    description:
      'List orders of parts from suppliers (Belanja): supplier, number, pieces ordered and arrived, days overdue. open = drafts and those still to arrive, done = arrived or cancelled. It holds no prices: what is owed is in find_bills.',
    args: z.object({
      which: z.enum(['open', 'done']),
      words: z.string().optional().describe('supplier or order number'),
      from: day.optional().describe('ordered from this day'),
      to: day.optional(),
      storeIds,
    }),
    look: (args) => looks('orders', args.words),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.receive, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const app = appReads(on);
      const rows: EntryOf[] = [];
      const overdue = new Map<string, number>();
      let count = 0;
      for (const id of ids) {
        const page = await app.read(purchasingModule.queries.listOrders, id, {
          filter: args.which,
          now: on.now,
          limit: 200,
          ...(args.words === undefined ? {} : { text: args.words }),
          ...(during === undefined
            ? {}
            : { orderedFrom: during.fromMs, orderedBefore: during.beforeMs }),
        });
        count += page.total;
        for (const row of page.rows) {
          const chip = orderChip(row);
          overdue.set(row.id, row.overdueDays ?? 0);
          rows.push({
            id: row.id,
            storeId: id,
            title: row.supplierName,
            at: row.orderedAt ?? row.createdAt,
            value: { value: row.orderedQty, unit: 'pieces' },
            status: {
              text: chip.label,
              alert: chip.tone === 'danger' || chip.tone === 'warning',
              ...(chip.tone === 'success' ? { good: true as const } : {}),
            },
            facts: facts(
              row.orderNumber,
              row.orderedAt === null
                ? `Dibuat ${shortDay(row.createdAt, on.now)}`
                : `Dipesan ${shortDay(row.orderedAt, on.now)}`,
              row.receivedQty === 0 ? null : `${pieces(row.receivedQty)} sudah diterima`,
            ),
          });
        }
      }
      rows.sort((a, b) => overdue.get(b.id)! - overdue.get(a.id)! || newestFirst(a, b));
      const detailed: EntryOf[] = [];
      for (const row of rows) {
        const lines =
          rows.length > DETAILED_MAX
            ? undefined
            : (
                await app.read(purchasingModule.queries.getOrder, row.storeId, {
                  orderId: row.id,
                  now: on.now,
                })
              ).rows[0]?.lines;
        detailed.push({
          ...row,
          lines: goods((lines ?? []).map((line) => `${pieces(line.qty)} ${line.name}`)),
        });
      }
      return entries(on, app, 'orders', detailed, {}, { found: count });
    },
  }),

  find_returns: tool({
    description:
      'List parts sent back to suppliers (Retur): supplier, reason, pieces, and how many are still with the supplier. open = something still there.',
    args: z.object({
      which: z.enum(['open', 'all']),
      words: z.string().optional().describe('supplier, reason or number'),
      from: day.optional(),
      to: day.optional(),
      storeIds,
    }),
    look: (args) => looks('returns', args.words),
    async run(args, on) {
      const ids = await storesFor(on, PURCHASING_PERMISSION.buy, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const app = appReads(on);
      let count = 0;
      const rows: EntryOf[] = [];
      for (const id of ids) {
        const page = await app.read(purchasingModule.queries.listReturns, id, {
          filter: args.which,
          limit: 500,
          ...(args.words === undefined ? {} : { text: args.words }),
          ...(during === undefined ? {} : { sentFrom: during.fromMs, sentBefore: during.beforeMs }),
        });
        count += page.total;
        rows.push(
          ...page.rows.map((row): EntryOf => ({
            id: row.id,
            storeId: id,
            title: row.supplierName,
            at: row.sentAt,
            value: { value: row.sent, unit: 'pieces' },
            status: {
              text: tp(`purchasing.return.stage.${row.open > 0 ? 'open' : 'settled'}`),
              alert: false,
            },
            facts: facts(
              row.returnNumber,
              `Dikirim ${shortDay(row.sentAt, on.now)}`,
              row.orderNumber === null ? null : `Pesanan ${row.orderNumber}`,
              row.open > 0 && row.open < row.sent ? `${pieces(row.open)} masih di supplier` : null,
              row.reason,
            ),
          })),
        );
      }
      return entries(on, app, 'returns', rows.sort(newestFirst), {}, { found: count });
    },
  }),
} as const;
