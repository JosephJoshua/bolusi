// The attendance queries ("Absen"). Everything is this store's.
//
// - `attendanceSetting`: the store's start time and spot now, for whoever clocks or sets them.
// - `attendance`: every clock of the working days (shifts.ts) between two moments, with how far each
//   was from the store (clockDistanceThen), and the ones added afterwards for who forgot. The clock screen reads
//   today's; Gaji reads a month's.
// - `schedules` and `unclosedDay`: each person's week, and the reader's days left open.
// - `personClocks`: one person's clocks around a day, which one added for them has to fit.
// - `leaveUntil`: the last day anyone has leave, which Absensi may be opened up to.
import { z } from 'zod';

import {
  ReadNotHereError,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
} from '@bolusi/core';
import {
  storeDayBounds,
  storeDayOf,
  zMediaRef,
  zStoreDay,
  zUuid,
  type MediaRef,
} from '@bolusi/schemas';

import type { RepairDatabase } from '../repair/schema.js';
import type { StoreHoursRecord } from '../repair/store-hours.js';
import { readStoreHours } from '../repair/store-hours.queries.js';
import { userNames } from '../shared/user-names.js';
import {
  LATE_GRACE_MINUTES,
  LEAVE_KINDS,
  clockDistanceThen,
  type AttendanceKind,
  type LeaveHours,
  type LeaveKind,
  type ClockPlace,
  type Spot,
} from './attendance.js';
import { storeSpots } from './attendance-check.js';
import { clocksAround } from './clock-records.js';
import { PAY_PERMISSION } from './constants.js';
import type { PayDatabase } from './schema.js';
import { zWorkWeek, type ScheduleSet } from './schedule.js';
import { clocksNow, clocksWithin, openDays, shiftRange, type ShiftClock } from './shifts.js';

type Qctx = QueryContext<PayDatabase>;

/** The store's attendance setting now: each part null until an owner sets it. */
export interface AttendanceSetting {
  readonly startMinutes: number | null;
  /** Minutes after the start time before a clock in counts as late. */
  readonly graceMinutes: number;
  readonly spot: Spot | null;
}

export const NO_ATTENDANCE_SETTING: AttendanceSetting = {
  startMinutes: null,
  graceMinutes: LATE_GRACE_MINUTES,
  spot: null,
};

async function settingOf(qctx: Qctx): Promise<AttendanceSetting> {
  const row = await qctx.db
    .selectFrom('payStoreAttendance')
    .select(['startMinutes', 'graceMinutes', 'latE6', 'lngE6'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (row === undefined) return NO_ATTENDANCE_SETTING;
  return {
    startMinutes: row.startMinutes === null ? null : Number(row.startMinutes),
    graceMinutes: Number(row.graceMinutes),
    spot:
      row.latE6 === null || row.lngE6 === null
        ? null
        : { latE6: Number(row.latE6), lngE6: Number(row.lngE6) },
  };
}

export const attendanceSettingQuery = {
  name: 'attendanceSetting',
  permission: PAY_PERMISSION.clock,
  input: z.object({}).strict(),
  handler: async (_input: object, qctx: Qctx): Promise<QueryPage<AttendanceSetting>> => ({
    rows: [await settingOf(qctx)],
    nextCursor: null,
  }),
} as const;

/** The most clocks one read returns: a month of a big store, in and out every day. */
export const ATTENDANCE_MAX = 5_000;

export const attendanceInput = z.object({ from: z.number().int(), to: z.number().int() }).strict();

export interface ClockRow {
  readonly id: string;
  readonly userId: string;
  /** Their name on this device; null for someone it does not know. */
  readonly name: string | null;
  readonly kind: AttendanceKind;
  readonly at: number;
  readonly photo: MediaRef | null;
  /** Where the device was; null where it had no fix. */
  readonly place: ClockPlace | null;
  /** How far from the store it was (clockDistanceThen); null without a fix or a spot. */
  readonly distance: { readonly meters: number; readonly far: boolean } | null;
  /** Added for them afterwards, by whom and why; null for a clock they made themselves. */
  readonly added: { readonly by: string; readonly note: string } | null;
}

/** A start time the owner set, from when it applies (null: no start time from then). */
export interface StartTimeSet {
  readonly from: number;
  readonly startMinutes: number | null;
  readonly graceMinutes: number;
}

/** Someone's leave, standing: its kind, first and last store day, and why. */
export interface LeaveRow {
  readonly id: string;
  readonly userId: string;
  readonly kind: LeaveKind;
  readonly fromDay: string;
  readonly toDay: string;
  /** The hours an izin of part of a day covers; null for whole days. */
  readonly hours: LeaveHours | null;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdAt: number;
}

export interface AttendanceRead {
  readonly setting: AttendanceSetting;
  /**
   * Every start time the owner set, oldest first: a clock in is judged late by the one in force
   * when it was made, so a start time set or changed later never rewrites past days.
   */
  readonly starts: readonly StartTimeSet[];
  /** Every schedule set for anyone here, oldest first: judged as the start times are. */
  readonly schedules: readonly ScheduleSet[];
  /** When the store is open, and the dates it was closed: nobody is missing or late then. */
  readonly hours: StoreHoursRecord;
  /** Oldest first, those added afterwards among them. */
  readonly clocks: readonly ClockRow[];
  /**
   * Leave standing on any day read, by first day. Today's screen reads only the reader's own, where
   * this device holds leave; a flagged clock none.
   */
  readonly leaves: readonly LeaveRow[];
  /**
   * When each person first clocked at this store, up to the end of what is read: a day before it is
   * no missing day of theirs. Empty where leave is not read.
   */
  readonly firstClocks: readonly { readonly userId: string; readonly at: number }[];
}

function photoOf(json: string): MediaRef | null {
  try {
    const parsed = zMediaRef.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function startsOf(qctx: Qctx): Promise<StartTimeSet[]> {
  const rows = await qctx.db
    .selectFrom('payStoreAttendance')
    .select(['startMinutes', 'graceMinutes', 'setAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    from: Number(row.setAt),
    startMinutes: row.startMinutes === null ? null : Number(row.startMinutes),
    graceMinutes: Number(row.graceMinutes),
  }));
}

async function schedulesOf(qctx: Qctx): Promise<ScheduleSet[]> {
  const rows = await qctx.db
    .selectFrom('paySchedules')
    .select(['userId', 'weekJson', 'setAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    userId: row.userId,
    from: Number(row.setAt),
    week: zWorkWeek.parse(JSON.parse(row.weekJson)),
  }));
}

/** The clocks added afterwards between two moments, still standing. */
async function addedClocks(
  qctx: Pick<Qctx, 'db' | 'tenantId' | 'storeId'>,
  from: number,
  to: number,
  userId?: string,
): Promise<Omit<ClockRow, 'name'>[]> {
  let query = qctx.db
    .selectFrom('payClockCorrections')
    .select(['id', 'userId', 'kind', 'at', 'note', 'createdBy'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('voidedAt', 'is', null)
    .where('at', '>=', from)
    .where('at', '<', to);
  if (userId !== undefined) query = query.where('userId', '=', userId);
  const rows = await query.orderBy('at').orderBy('id').limit(ATTENDANCE_MAX).execute();
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    kind: row.kind === 'out' ? 'out' : 'in',
    at: Number(row.at),
    photo: null,
    place: null,
    distance: null,
    added: { by: row.createdBy, note: row.note },
  }));
}

/** Leave standing on any store day from `from` until `to`. */
async function leavesOf(qctx: Qctx, from: number, to: number): Promise<LeaveRow[]> {
  const rows = await qctx.db
    .selectFrom('payLeaves')
    .select([
      'id',
      'userId',
      'kind',
      'fromDay',
      'toDay',
      'fromMinutes',
      'toMinutes',
      'note',
      'createdBy',
      'createdAt',
    ])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('voidedAt', 'is', null)
    .where('fromDay', '<=', storeDayOf(to - 1))
    .where('toDay', '>=', storeDayOf(from))
    .orderBy('fromDay')
    .orderBy('createdAt')
    .limit(ATTENDANCE_MAX)
    .execute();
  return rows
    .filter((row) => (LEAVE_KINDS as readonly string[]).includes(row.kind))
    .map((row) => ({
      id: row.id,
      userId: row.userId,
      kind: row.kind as LeaveKind,
      fromDay: row.fromDay,
      toDay: row.toDay,
      hours:
        row.fromMinutes === null || row.toMinutes === null
          ? null
          : { from: Number(row.fromMinutes), to: Number(row.toMinutes) },
      note: row.note,
      createdBy: row.createdBy,
      createdAt: Number(row.createdAt),
    }));
}

/** The reader's own leave between two moments; none where this device holds nobody's leave. */
async function ownLeaves(qctx: Qctx, from: number, to: number): Promise<LeaveRow[]> {
  try {
    return (await leavesOf(qctx, from, to)).filter((leave) => leave.userId === qctx.userId);
  } catch (cause) {
    if (cause instanceof ReadNotHereError) return [];
    throw cause;
  }
}

async function firstClocksOf(
  qctx: Qctx,
  until: number,
): Promise<{ readonly userId: string; readonly at: number }[]> {
  const rows = await qctx.db
    .selectFrom('payAttendance')
    .select((eb) => ['userId', eb.fn.min('at').as('at')])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('at', '<', until)
    .groupBy('userId')
    .execute();
  return rows.map((row) => ({ userId: row.userId, at: Number(row.at) }));
}

async function attendanceHandler(
  input: { readonly from: number; readonly to: number } | { readonly ids: readonly string[] },
  qctx: Qctx,
  withLeave = false,
  /** Which of the clocks read belong to what is asked: those of its working days. */
  belonging: (clocks: readonly ClockRow[]) => readonly ClockRow[] = (clocks) =>
    'ids' in input ? clocks : clocksWithin(clocks, input),
): Promise<QueryPage<AttendanceRead>> {
  const range = 'ids' in input ? null : shiftRange(input);
  const setting = await settingOf(qctx);
  const starts = await startsOf(qctx);
  const spots = await storeSpots(qctx.db, { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' });
  const schedules = await schedulesOf(qctx);
  const hours = await readStoreHours(qctx.db as unknown as ReadonlyProjectionDb<RepairDatabase>, {
    tenantId: qctx.tenantId,
    storeId: qctx.storeId ?? '',
  });
  let query = qctx.db
    .selectFrom('payAttendance')
    .select(['id', 'userId', 'kind', 'at', 'photoJson', 'latE6', 'lngE6', 'accuracyM'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '');
  if ('ids' in input) {
    if (input.ids.length === 0) {
      return {
        rows: [{ setting, starts, schedules, hours, clocks: [], leaves: [], firstClocks: [] }],
        nextCursor: null,
      };
    }
    query = query.where('id', 'in', [...input.ids]);
  } else {
    const { from, to } = shiftRange(input);
    query = query.where('at', '>=', from).where('at', '<', to);
  }
  const rows = await query.orderBy('at').orderBy('id').limit(ATTENDANCE_MAX).execute();
  const added = range === null ? [] : await addedClocks(qctx, range.from, range.to);
  const names = await userNames(
    qctx.db,
    [...rows, ...added].map((row) => row.userId),
  );
  const made = rows.map((row): ClockRow => {
    const place: ClockPlace | null =
      row.latE6 === null || row.lngE6 === null
        ? null
        : {
            spot: { latE6: Number(row.latE6), lngE6: Number(row.lngE6) },
            accuracyMeters: Number(row.accuracyM ?? 0),
          };
    return {
      id: row.id,
      userId: row.userId,
      name: names.get(row.userId) ?? null,
      kind: row.kind === 'out' ? 'out' : 'in',
      at: Number(row.at),
      photo: photoOf(row.photoJson),
      place,
      distance: clockDistanceThen(place, spots, Number(row.at)),
      added: null,
    };
  });
  const clocks = belonging(
    [...made, ...added.map((clock) => ({ ...clock, name: names.get(clock.userId) ?? null }))].sort(
      (a, b) => a.at - b.at,
    ),
  );
  const leaves = withLeave && !('ids' in input) ? await leavesOf(qctx, input.from, input.to) : [];
  const firstClocks = withLeave && !('ids' in input) ? await firstClocksOf(qctx, input.to) : [];
  return {
    rows: [{ setting, starts, schedules, hours, clocks, leaves, firstClocks }],
    nextCursor: null,
  };
}

/**
 * The working day at `at`, for the clock screen: everyone at the store reads who is in. In the small
 * hours whoever is still on the shift of the day before is in it too.
 */
export const attendanceTodayQuery = {
  name: 'attendanceToday',
  permission: PAY_PERMISSION.clock,
  input: z.object({ at: z.number().int() }).strict(),
  handler: async (
    input: { readonly at: number },
    qctx: Qctx,
  ): Promise<QueryPage<AttendanceRead>> => {
    const day = storeDayBounds(input.at);
    const page = await attendanceHandler({ from: day.start, to: day.end }, qctx, false, (clocks) =>
      clocksNow(clocks, input.at),
    );
    const leaves = await ownLeaves(qctx, day.start, day.end);
    return { ...page, rows: page.rows.map((read) => ({ ...read, leaves })) };
  },
} as const;

/** A month's clocks and leave for Absensi: whoever keeps it. */
export const attendanceQuery = {
  name: 'attendance',
  permission: PAY_PERMISSION.attendance,
  input: attendanceInput,
  handler: (
    input: { readonly from: number; readonly to: number },
    qctx: Qctx,
  ): Promise<QueryPage<AttendanceRead>> => attendanceHandler(input, qctx, true),
} as const;

/** Clocks by id, for the ones the server flagged in Perlu dicek. */
export const clocksByIdQuery = {
  name: 'clocksById',
  permission: PAY_PERMISSION.attendance,
  input: z.object({ ids: z.array(zUuid).max(200) }).strict(),
  handler: (
    input: { readonly ids: readonly string[] },
    qctx: Qctx,
  ): Promise<QueryPage<AttendanceRead>> => attendanceHandler(input, qctx),
} as const;

/** Every schedule set for the store's people, for whoever sets them. */
export const schedulesQuery = {
  name: 'schedules',
  permission: PAY_PERMISSION.attendance,
  input: z.object({}).strict(),
  handler: async (_input: object, qctx: Qctx): Promise<QueryPage<ScheduleSet>> => ({
    rows: await schedulesOf(qctx),
    nextCursor: null,
  }),
} as const;

/**
 * Someone's clocks around the day of a moment, for whoever adds one they forgot: the same the op's
 * rule holds it to.
 */
export const personClocksQuery = {
  name: 'personClocks',
  permission: PAY_PERMISSION.clock,
  input: z.object({ userId: zUuid, at: z.number().int() }).strict(),
  handler: async (
    input: { readonly userId: string; readonly at: number },
    qctx: Qctx,
  ): Promise<QueryPage<ShiftClock>> => ({
    rows: [
      ...(await clocksAround(
        qctx.db,
        { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
        input.userId,
        input.at,
      )),
    ],
    nextCursor: null,
  }),
} as const;

/** How far back a day never closed is still asked about: a week. */
const UNCLOSED_DAYS = 7;

/**
 * The reader's working days of the last week that they came in on and never clocked out of, oldest
 * first: Absen asks when they went home. A shift still running past midnight is not one of them.
 */
export const unclosedDayQuery = {
  name: 'unclosedDay',
  permission: PAY_PERMISSION.clock,
  input: z.object({ at: z.number().int() }).strict(),
  handler: async (
    input: { readonly at: number },
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly inAt: number }>> => {
    const today = storeDayBounds(input.at).start;
    const { to } = shiftRange({ from: today, to: today });
    const from = today - UNCLOSED_DAYS * 86_400_000;
    const made = await qctx.db
      .selectFrom('payAttendance')
      .select(['kind', 'at'])
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('userId', '=', qctx.userId)
      .where('at', '>=', from)
      .where('at', '<', to)
      .execute();
    const added = await addedClocks(qctx, from, to, qctx.userId);
    const clocks = [...made, ...added].map((clock): ShiftClock => ({
      kind: clock.kind === 'out' ? 'out' : 'in',
      at: Number(clock.at),
    }));
    return { rows: openDays(clocks, input.at).map((inAt) => ({ inAt })), nextCursor: null };
  },
} as const;

/** Who came in at a store on the working day before `at` and never clocked out of it, once each. */
export async function leftOpenYesterday(
  scope: { readonly db: Qctx['db']; readonly tenantId: string; readonly storeId: string },
  at: number,
): Promise<readonly { readonly userId: string; readonly inAt: number }[]> {
  const today = storeDayBounds(at).start;
  const { to } = shiftRange({ from: today, to: today });
  // The day before too, so a shift that ended after midnight is not read as yesterday's.
  const from = today - 2 * 86_400_000;
  const made = await scope.db
    .selectFrom('payAttendance')
    .select(['userId', 'kind', 'at'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('at', '>=', from)
    .where('at', '<', to)
    .execute();
  const clocks = new Map<string, ShiftClock[]>();
  for (const { userId, kind, at: clockedAt } of [
    ...made,
    ...(await addedClocks(scope, from, to)),
  ]) {
    const theirs = clocks.get(userId) ?? [];
    clocks.set(userId, theirs);
    theirs.push({ kind: kind === 'out' ? 'out' : 'in', at: Number(clockedAt) });
  }
  const yesterday = storeDayOf(today - 1);
  return [...clocks].flatMap(([userId, theirs]) =>
    openDays(theirs, at)
      .filter((inAt) => storeDayOf(inAt) === yesterday)
      .slice(0, 1)
      .map((inAt) => ({ userId, inAt })),
  );
}

/** The last store day anyone here has leave past a day; no row when none reaches past it. */
export const leaveUntilQuery = {
  name: 'leaveUntil',
  permission: PAY_PERMISSION.attendance,
  input: z.object({ after: zStoreDay }).strict(),
  handler: async (
    input: { readonly after: string },
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly toDay: string }>> => {
    const row = await qctx.db
      .selectFrom('payLeaves')
      .select('toDay')
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('voidedAt', 'is', null)
      .where('toDay', '>', input.after)
      .orderBy('toDay', 'desc')
      .limit(1)
      .executeTakeFirst();
    return { rows: row === undefined ? [] : [{ toDay: row.toDay }], nextCursor: null };
  },
} as const;
