// The attendance queries ("Absen"). Everything is this store's.
//
// - `attendanceSetting`: the store's start time and spot now, for whoever clocks or sets them.
// - `attendance`: every clock between two moments, with how far each was from the spot now, and the
//   ones added afterwards for who forgot. The clock screen reads today's; Gaji reads a month's.
// - `schedules` and `unclosedDay`: each person's week, and the reader's last day left open.
import { z } from 'zod';

import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import { storeDayBounds, storeDayOf, zMediaRef, zUuid, type MediaRef } from '@bolusi/schemas';

import type { RepairDatabase } from '../repair/schema.js';
import type { StoreHoursRecord } from '../repair/store-hours.js';
import { readStoreHours } from '../repair/store-hours.queries.js';
import { userNames } from '../shared/user-names.js';
import {
  LATE_GRACE_MINUTES,
  LEAVE_KINDS,
  clockDistance,
  type AttendanceKind,
  type LeaveKind,
  type ClockPlace,
  type Spot,
} from './attendance.js';
import { PAY_PERMISSION } from './constants.js';
import type { PayDatabase } from './schema.js';
import { zWorkWeek, type ScheduleSet } from './schedule.js';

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
  /** How far from the store's spot now; null without a fix or a spot. */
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
   * Leave standing on any day read, by first day; empty where it is not read (today's screen, a
   * flagged clock).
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
  qctx: Qctx,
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
    .select(['id', 'userId', 'kind', 'fromDay', 'toDay', 'note', 'createdBy', 'createdAt'])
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
      note: row.note,
      createdBy: row.createdBy,
      createdAt: Number(row.createdAt),
    }));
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
): Promise<QueryPage<AttendanceRead>> {
  const setting = await settingOf(qctx);
  const starts = await startsOf(qctx);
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
    query = query.where('at', '>=', input.from).where('at', '<', input.to);
  }
  const rows = await query.orderBy('at').orderBy('id').limit(ATTENDANCE_MAX).execute();
  const added = 'ids' in input ? [] : await addedClocks(qctx, input.from, input.to);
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
      distance: clockDistance(place, setting.spot),
      added: null,
    };
  });
  const clocks = [
    ...made,
    ...added.map((clock) => ({ ...clock, name: names.get(clock.userId) ?? null })),
  ].sort((a, b) => a.at - b.at);
  const leaves = withLeave && !('ids' in input) ? await leavesOf(qctx, input.from, input.to) : [];
  const firstClocks = withLeave && !('ids' in input) ? await firstClocksOf(qctx, input.to) : [];
  return {
    rows: [{ setting, starts, schedules, hours, clocks, leaves, firstClocks }],
    nextCursor: null,
  };
}

/** The store day `at` falls on, for the clock screen: everyone at the store reads who is in. */
export const attendanceTodayQuery = {
  name: 'attendanceToday',
  permission: PAY_PERMISSION.clock,
  input: z.object({ at: z.number().int() }).strict(),
  handler: (input: { readonly at: number }, qctx: Qctx): Promise<QueryPage<AttendanceRead>> => {
    const day = storeDayBounds(input.at);
    return attendanceHandler({ from: day.start, to: day.end }, qctx);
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

/** How far back a day never closed is still asked about: a week. */
const UNCLOSED_DAYS = 7;

/**
 * The reader's last working day before the store day of `at`, when they clocked in on it and never
 * out: Absen asks them when they went home. No row when it was closed, or more than a week ago.
 */
export const unclosedDayQuery = {
  name: 'unclosedDay',
  permission: PAY_PERMISSION.clock,
  input: z.object({ at: z.number().int() }).strict(),
  handler: async (
    input: { readonly at: number },
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly inAt: number }>> => {
    const to = storeDayBounds(input.at).start;
    const from = to - UNCLOSED_DAYS * 86_400_000;
    const made = await qctx.db
      .selectFrom('payAttendance')
      .select(['kind', 'at'])
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('userId', '=', qctx.userId)
      .where('at', '>=', from)
      .where('at', '<', to)
      .orderBy('at', 'desc')
      .limit(1)
      .execute();
    const added = (await addedClocks(qctx, from, to, qctx.userId)).at(-1);
    const last = [...made, ...(added === undefined ? [] : [added])]
      .map((clock) => ({ kind: clock.kind, at: Number(clock.at) }))
      .sort((a, b) => b.at - a.at)[0];
    return { rows: last?.kind === 'in' ? [{ inAt: last.at }] : [], nextCursor: null };
  },
} as const;
