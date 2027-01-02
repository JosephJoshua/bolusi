// "Janji" on Servisan, shared by the phone and the PC: the store's bookings by day, today's first,
// those customers asked for on the store's page, those whose customer did not come, and what became of
// the rest; one opened, answered or reminded by WhatsApp, taken in, booked again or cancelled; and the
// form that makes or changes one. Screens only draw it.
import { formatDay, formatDayInText, formatDayTimeInText, formatTime } from '@bolusi/i18n';
import { storeDayBounds, type StoreHours } from '@bolusi/schemas';
import { useCallback, useMemo, useRef, useState } from 'react';

import {
  useActionRunner,
  useDoneNote,
  useShopSynonyms,
  useLiveQuery,
  useTick,
  type ActionRunner,
  type LiveSource,
  type QueryState,
} from '../screen-kit/index.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { DomainError, isNotHereCode } from '@bolusi/core';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { reordersOf } from '../inventory/reorder-view.js';
import type { InventoryRuntime } from '../inventory/runtime.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import {
  HOUR_MS,
  MAX_BOOKING_DAYS,
  bookingAllows,
  bookingHours,
  bookingStatus,
  isRequest,
  slotRefusal,
  type BookingStatus,
  type BookingStep,
} from './booking-machine.js';
import {
  askedHour,
  bookingAnswerUrl,
  bookingDevice,
  bookingMessageUrl,
  weekdayName,
  type BookingAnswer,
  lastAnswer,
} from './booking-message.js';
import type { BookingRow } from './bookings.queries.js';
import { bookingPartStandings, type BookingPartStanding } from './booking-part.js';
import { REPAIR_PERMISSION } from './constants.js';
import { normalizePhone } from './contact.js';
import {
  bookingIntakeDraft,
  emptyIntakeDraft,
  stepProblems,
  type IntakeDraft,
  type IntakeProblem,
} from './flows.js';
import { tn } from './i18n.js';
import {
  DEFAULT_INTAKE_OPTIONS,
  storeIntakeOptions,
  type IntakeOptionLists,
} from './intake-options.js';
import { repairTypeLabel } from './labels.js';
import {
  useIntakeOptionSettings,
  useRepairQuery,
  useRepairRuntime,
  useStoreDisplayName,
  useStoreHours,
  type RepairRuntime,
} from './runtime.js';
import {
  closedForHour,
  currentHours,
  openDayFrom,
  openOn,
  type StoreHoursRecord,
} from './store-hours.js';

const DAY_MS = 24 * HOUR_MS;
/** How far back the list reads: customers who did not come lately, and what became of the others. */
const HISTORY_DAYS = 30;
/** How often an open list looks at the clock again, as hours pass with no change. */
const CLOCK_MS = 5 * 60_000;

/**
 * The list's filter: who waits for an answer to what they asked for, who is still expected, who did
 * not come, and who came or was cancelled.
 */
export type BookingFilter = 'requests' | 'upcoming' | 'missed' | 'done';
const BOOKING_FILTERS: readonly BookingFilter[] = ['requests', 'upcoming', 'missed', 'done'];

const FILTER_OF: Readonly<Record<BookingStatus, BookingFilter>> = {
  requested: 'requests',
  booked: 'upcoming',
  missed: 'missed',
  arrived: 'done',
  cancelled: 'done',
};

/** A customer who was offered another time is expected, not waiting for the store to answer. */
function filterOf(row: Pick<ListedBooking, 'status' | 'next'>): BookingFilter {
  return row.status === 'requested' && row.next === null ? 'upcoming' : FILTER_OF[row.status];
}

export function bookingFilterLabel(filter: BookingFilter): string {
  return tn(`repair.booking.filter.${filter}`);
}

/** A booking as the list shows it: the row, where it stands now and what it needs. */
export interface ListedBooking extends BookingRow {
  readonly status: BookingStatus;
  /** "Samsung Galaxy A14". */
  readonly device: string;
  /** The repairs asked for, or the problem told when none was picked. */
  readonly work: string;
  /**
   * The one step its row offers: a request to answer, a customer due today, or a message due. Null
   * for none, as while a customer thinks over another time.
   */
  readonly next: 'confirm' | 'propose' | 'arrive' | 'remind' | 'change' | null;
  /** Their hour passed: they have not come yet, or nobody answered what they asked for in time. */
  readonly late: boolean;
  /**
   * The store is closed at that hour, or was, though it was agreed to or asked for: they must be told,
   * and never that they did not come.
   */
  readonly closed: boolean;
  /** The latest message to the customer said how it stands now. */
  readonly told: boolean;
  /** Whether the part its repair needs is there; null for none needed, or none this person sees. */
  readonly partStanding: BookingPartStanding | null;
}

/** How the part of each booking still to come stands (`bookingPartStandings`). */
export async function readPartStandings(
  inventory: Pick<InventoryRuntime, 'query'>,
  now: number,
): Promise<ReadonlyMap<string, BookingPartStanding>> {
  const waited = (await inventory.query('waitedItems', { now })).rows;
  const itemIds = waited.filter((item) => item.bookings.length > 0).map((item) => item.id);
  const reorders = await reordersOf(inventory, itemIds, now).catch((cause: unknown) => {
    // What is ordered is kept only on devices whose staff take deliveries in.
    if (cause instanceof DomainError && isNotHereCode(cause.code)) return null;
    throw cause;
  });
  return bookingPartStandings(waited, reorders);
}

const NO_STANDINGS: ReadonlyMap<string, BookingPartStanding> = new Map();

/**
 * `bookings`, each with whether its part is there, for whoever reads the store's Barang. Read apart
 * from the bookings, as it changes with the stock and with what is asked for.
 */
function useWithParts(
  bookings: readonly ListedBooking[],
  now: () => number,
): readonly ListedBooking[] {
  const { inventory } = useRepairRuntime();
  const source = inventory?.hasPermission(INVENTORY_PERMISSION.read) === true ? inventory : null;
  const tick = useTick(CLOCK_MS);
  const wanted = bookings.flatMap(({ id, part, at, status }) =>
    part === null ? [] : [`${id}:${part.itemId}:${String(at)}:${status}`],
  );
  const read = useLiveQuery(
    source ?? NOTHING_LIVE,
    async () =>
      source === null || wanted.length === 0 ? NO_STANDINGS : readPartStandings(source, now()),
    `bookingParts:${wanted.join(',')}:${String(tick)}`,
  );
  const standings = read.status === 'ready' ? read.data : NO_STANDINGS;
  return useMemo(
    () =>
      bookings.map((booking) => {
        const standing = standings.get(booking.id);
        return standing === undefined || standing.itemId !== booking.part?.itemId
          ? booking
          : { ...booking, partStanding: standing };
      }),
    [bookings, standings],
  );
}

const NOTHING_LIVE: LiveSource = { subscribe: () => () => undefined };

async function readHours(rt: Pick<RepairRuntime, 'query'>): Promise<StoreHoursRecord> {
  return (await rt.query('storeHours', {})).rows[0]!;
}

export function listedBooking(
  booking: BookingRow,
  now: number,
  hours: StoreHoursRecord,
): ListedBooking {
  const { at, remindedAt } = booking;
  const status = bookingStatus(booking, now);
  const closed = status !== 'arrived' && status !== 'cancelled' && closedForHour(hours, at);
  // A message says the store is closed when it was sent while it was: said before that, or after the
  // store opened again, it was about something else.
  const told =
    remindedAt !== null &&
    closedForHour(hours, at, remindedAt) === closed &&
    (closed || status !== 'missed' || remindedAt >= at);
  return {
    ...booking,
    status,
    device: bookingDevice(booking),
    work:
      booking.repairTypes.length === 0
        ? booking.problem
        : booking.repairTypes.map((type) => repairTypeLabel({ ...type, grade: null })).join(', '),
    next: nextStep(booking, status, { closed, told }, now, hours),
    late: (status === 'booked' || status === 'requested') && now >= booking.at + HOUR_MS,
    closed,
    told,
    partStanding: null,
  };
}

/**
 * A request is agreed to while its hour is still ahead, else another is proposed; once one is, the
 * customer is the one to answer. Today's customers are taken in when they come. On the last day the
 * store is open before it, one not reminded yet is due a message; so is one who did not come, until someone wrote to them about it.
 */
function nextStep(
  booking: BookingRow,
  status: BookingStatus,
  { closed, told }: Pick<ListedBooking, 'closed' | 'told'>,
  now: number,
  hours: StoreHoursRecord,
): ListedBooking['next'] {
  const today = storeDayBounds(now);
  const reachable = whatsAppNumber(booking.customerPhone) !== null;
  if (status === 'requested') {
    if (closed || slotRefusal(booking.at, now) !== null) return 'propose';
    return booking.proposedAt === null ? 'confirm' : null;
  }
  if (status === 'booked') {
    // Whoever comes when the store is closed is told so at once, not the day before; then, or with
    // no number to write to, the time is what is left to change.
    if (closed) return reachable && !told ? 'remind' : 'change';
    if (booking.at < today.end) return 'arrive';
    const nextOpen = openDayFrom(currentHours(hours), today.end);
    return reachable && !told && booking.at < nextOpen + DAY_MS ? 'remind' : null;
  }
  return status === 'missed' && reachable && !told ? 'remind' : null;
}

/** The bookings of one day, as the list groups them. */
export interface BookingDay {
  readonly key: string;
  /** "Hari ini", "Besok", "Selasa, 22 Des". */
  readonly title: string;
  readonly rows: readonly ListedBooking[];
}

/** "Hari ini", "Besok", "Kemarin", or with its weekday: "Selasa, 22 Des". */
export function bookingDayLabel(at: number, now: number): string {
  const days = (storeDayBounds(at).start - storeDayBounds(now).start) / DAY_MS;
  const day = formatDay(at, now);
  return Math.abs(days) <= 1 ? day : `${weekdayName(at)}, ${day}`;
}

/** "Besok jam 10.00": the hour a booking is for. */
export function bookingTime(at: number, now: number): string {
  return tn('repair.booking.dayTime', { day: bookingDayLabel(at, now), time: formatTime(at) });
}

/** `bookingTime` inside a sentence: "besok jam 10.00", "Selasa, 22 Des jam 10.00". */
export function bookingTimeInText(at: number, now: number): string {
  const label = bookingDayLabel(at, now);
  return tn('repair.booking.dayTime', {
    day: label === formatDay(at, now) ? formatDayInText(at, now) : label,
    time: formatTime(at),
  });
}

/** Rows in the order given, under a heading for each day. */
export function bookingDays(rows: readonly ListedBooking[], now: number): BookingDay[] {
  const days: { key: string; title: string; rows: ListedBooking[] }[] = [];
  for (const row of rows) {
    const key = String(storeDayBounds(row.at).start);
    const last = days.at(-1);
    if (last?.key === key) last.rows.push(row);
    else days.push({ key, title: bookingDayLabel(row.at, now), rows: [row] });
  }
  return days;
}

/** How bookings are searched and sorted. */
export const BOOKING_ROWS: RowsHow<ListedBooking, object> = {
  id: (row) => row.id,
  document: (row) => ({
    text: [row.customerName, row.device, row.work, row.problem],
    numbers: [row.customerPhone ?? ''],
    codes: [row.ticketNumber ?? ''],
  }),
  value: (row) => row.at,
};

const NONE: readonly ListedBooking[] = [];

export interface Bookings {
  readonly query: QueryState<readonly ListedBooking[]>;
  readonly retry: () => void;
  /** When the store is open, for a time to be picked. */
  readonly hours: StoreHours;
  /** This person takes phones in, so they make and change bookings; others only read them. */
  readonly canBook: boolean;
  /** "Perlu dijawab" only where the store has a request to answer, or was looking at it. */
  readonly filters: readonly BookingFilter[];
  readonly filter: BookingFilter;
  readonly setFilter: (filter: BookingFilter) => void;
  /** The rows of each tab. */
  readonly counts: Readonly<Record<BookingFilter, number>>;
  readonly search: string;
  readonly setSearch: (text: string) => void;
  /** The filter's rows: the next to come first, or the latest first once they are past. */
  readonly inFilter: readonly ListedBooking[];
  /** Those the search leaves, by day. */
  readonly days: readonly BookingDay[];
  /** Writes the message and opens WhatsApp with `open`; false when nothing could open it. */
  readonly remind: SendMessage;
  /** "Setujui", and the message that says so; false when only the message could not be opened. */
  readonly confirm: SendMessage;
  /** The new time of a booking that was moved. */
  readonly tellMoved: SendMessage;
  /** The intake filled in from a booking, for the phone the customer brought. */
  readonly intake: (booking: BookingRow) => IntakeDraft;
  readonly runner: ActionRunner;
}

/** The WhatsApp link with a message written: the app's own on a phone. */
type LinkOf = (number: string, text: string) => string;

/** False when WhatsApp did not open; null when the step itself was refused, as the runner says. */
type SendMessage = (
  booking: ListedBooking,
  open: (url: string) => Promise<unknown> | void,
  link?: LinkOf,
) => Promise<boolean | null>;

/** Janji's list; `openedId`: the booking it opens on, in the list that holds it. */
export function useBookings(now: () => number, openedId: string | null = null): Bookings {
  const canBook = useRepairRuntime().hasPermission(REPAIR_PERMISSION.intake);
  const [picked, setFilter] = useState<BookingFilter | null>(null);
  const [search, setSearch] = useState('');
  const [nonce, setNonce] = useState(0);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const synonyms = useShopSynonyms();
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt) => {
      const at = now();
      const from = storeDayBounds(at).start - HISTORY_DAYS * DAY_MS;
      const hours = await readHours(rt);
      return (await rt.query('listBookings', { from })).rows.map((row) =>
        listedBooking(row, at, hours),
      );
    },
    `bookings:${String(nonce)}:${String(tick)}`,
  );
  const all = useWithParts(query.status === 'ready' ? query.data : NONE, now);
  const count = (one: BookingFilter): number => all.filter((row) => filterOf(row) === one).length;
  // The list that held the booking when it was opened: answering or cancelling it moves the booking,
  // not the person looking at it.
  const openedIn = useRef<{ readonly id: string; readonly filter: BookingFilter } | null>(null);
  if (openedId === null) openedIn.current = null;
  const opened = all.find((row) => row.id === openedId);
  if (opened !== undefined && openedIn.current?.id !== opened.id) {
    openedIn.current = { id: opened.id, filter: filterOf(opened) };
  }
  // Customers waiting for an answer come first, until someone looks elsewhere.
  const filter =
    picked ??
    (openedId !== null && openedIn.current?.id === openedId
      ? openedIn.current.filter
      : count('requests') > 0
        ? 'requests'
        : 'upcoming');
  const inFilter = useMemo(() => {
    const rows = all.filter((row) => filterOf(row) === filter);
    return filter === 'upcoming' || filter === 'requests' ? rows : rows.reverse();
  }, [all, filter]);
  const found = new Set(
    viewRows(inFilter, everyRow(tableView({}, { text: search })), BOOKING_ROWS, synonyms).rows.map(
      (row) => row.id,
    ),
  );
  const { remind, confirm, tellMoved, runner } = useBookingMessages(now);
  const options = useOfferedOptions();
  return {
    query,
    retry,
    hours: useStoreHours(),
    canBook,
    filters: BOOKING_FILTERS.filter(
      (one) => one !== 'requests' || filter === one || count(one) > 0,
    ),
    filter,
    setFilter,
    counts: {
      requests: count('requests'),
      upcoming: count('upcoming'),
      missed: count('missed'),
      done: count('done'),
    },
    search,
    setSearch,
    inFilter,
    // By day whatever the search ranked: the hours a customer may have are read in order.
    days: bookingDays(
      inFilter.filter((row) => found.has(row.id)),
      now(),
    ),
    remind,
    confirm,
    tellMoved,
    intake: (booking) => bookingIntakeDraft(booking, options.lists),
    runner,
  };
}

type Numbered = { readonly phone: string | null };

/**
 * The bookings a customer still has to come for or be answered on, the next first. A booking keeps a
 * name and a number, not a customer, so theirs are those under a number of any of their `records`.
 */
export function customerBookings(
  records: readonly Numbered[],
  bookings: readonly ListedBooking[],
): readonly ListedBooking[] {
  const phones = new Set(records.flatMap(({ phone }) => normalizePhone(phone ?? '') ?? []));
  return bookings.filter(
    (row) =>
      (row.status === 'requested' || row.status === 'booked') &&
      phones.has(normalizePhone(row.customerPhone ?? '') ?? ''),
  );
}

export function useCustomerBookings(
  records: readonly Numbered[],
  now: () => number,
): readonly ListedBooking[] {
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt) => {
      const at = now();
      const hours = await readHours(rt);
      const { rows } = await rt.query('listBookings', { from: storeDayBounds(at).start });
      return rows.map((row) => listedBooking(row, at, hours));
    },
    `customerBookings:${String(tick)}`,
  );
  return query.status === 'ready' ? customerBookings(records, query.data) : NONE;
}

interface BookingMessages {
  readonly remind: SendMessage;
  readonly resend: SendMessage;
  readonly confirm: SendMessage;
  readonly propose: (at: number, ...send: Parameters<SendMessage>) => ReturnType<SendMessage>;
  readonly decline: SendMessage;
  /** "Batalkan janji": a customer still to come is told; one who did not come is not. */
  readonly cancel: SendMessage;
  /** The new time of a booking that was moved. */
  readonly tellMoved: SendMessage;
  readonly runner: ActionRunner;
}

function useBookingMessages(now: () => number): BookingMessages {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const storeName = useStoreDisplayName();
  const { say } = useDoneNote();
  // Opening WhatsApp with the message is the reminder, so it is recorded once the app opened.
  const remind: SendMessage = async (booking, open, link = whatsAppUrl) => {
    const url = bookingMessageUrl(booking, storeName, now(), link);
    if (url === null) return false;
    try {
      await open(url);
    } catch {
      return false;
    }
    await runner.run(() => runtime.run('recordBookingReminder', { bookingId: booking.id }));
    return true;
  };
  const tell = async (
    booking: BookingRow,
    kind: BookingAnswer,
    open: (url: string) => Promise<unknown> | void,
    link: LinkOf = whatsAppUrl,
  ): Promise<boolean> => {
    const url = bookingAnswerUrl(booking, kind, storeName, link);
    if (url === null) return true;
    try {
      await open(url);
      return true;
    } catch {
      return false;
    }
  };
  // An answer is the record; the message tells the customer of it, so it opens once that is made.
  const answer = async (
    booking: BookingRow,
    kind: BookingAnswer,
    record: () => Promise<unknown>,
    done: string,
    open: (url: string) => Promise<unknown> | void,
    link?: LinkOf,
  ): Promise<boolean | null> => {
    if ((await runner.run(record)) === undefined) return null;
    say(done);
    return tell(booking, kind, open, link);
  };
  const bookingOf = ({ id }: BookingRow) => ({ bookingId: id });
  return {
    remind,
    resend: async (booking, open, link) => {
      const last = lastAnswer(booking);
      return last === null ? null : tell(booking, last, open, link);
    },
    runner,
    confirm: (booking, open, link) =>
      answer(
        booking,
        { kind: 'agreed' },
        () => runtime.run('confirmBooking', { ...bookingOf(booking), at: booking.at }),
        tn('repair.booking.agreed', {
          name: booking.customerName,
          time: bookingTimeInText(booking.at, now()),
        }),
        open,
        link,
      ),
    propose: (at, booking, open, link) =>
      answer(
        booking,
        { kind: 'proposed', at },
        () => runtime.run('proposeBookingTime', { ...bookingOf(booking), at }),
        tn('repair.booking.proposed', {
          name: booking.customerName,
          time: bookingTimeInText(at, now()),
        }),
        open,
        link,
      ),
    decline: (booking, open, link) =>
      answer(
        booking,
        { kind: 'declined' },
        () => runtime.run('cancelBooking', { ...bookingOf(booking), declines: true }),
        tn('repair.booking.declined', { name: booking.customerName }),
        open,
        link,
      ),
    cancel: async (booking, open, link) => {
      const record = () => runtime.run('cancelBooking', bookingOf(booking));
      const done = tn('repair.booking.cancelled', { name: booking.customerName });
      if (tellsCancel(booking)) {
        return answer(booking, { kind: 'cancelled' }, record, done, open, link);
      }
      if ((await runner.run(record)) === undefined) return null;
      say(done);
      return true;
    },
    tellMoved: (booking, open, link) => tell(booking, { kind: 'moved' }, open, link),
  };
}

/** Whether cancelling it opens WhatsApp for the customer: one still to come, with a number. */
function tellsCancel(booking: ListedBooking): boolean {
  return booking.status === 'booked' && whatsAppNumber(booking.customerPhone) !== null;
}

/** What "Batalkan janji", or "Tolak" on a request, asks before it is done. */
export function bookingCancelAsk(
  booking: ListedBooking,
  now: number,
): { readonly title: string; readonly message: string; readonly confirm: string } {
  const name = { name: booking.customerName };
  if (booking.status === 'requested') {
    return {
      title: tn('repair.booking.declineTitle', name),
      message: tn('repair.booking.declineMessage', {
        time: bookingTimeInText(askedHour(booking), now),
      }),
      confirm: tn('repair.booking.decline'),
    };
  }
  const time = { time: bookingTimeInText(booking.at, now) };
  return {
    title: tn('repair.booking.cancelTitle', name),
    message: tellsCancel(booking)
      ? tn('repair.booking.cancelMessage', time)
      : tn('repair.booking.cancelMessageOnly', time),
    confirm: tn('repair.booking.cancel'),
  };
}

/** What "Usulkan jam lain" says over its days: what they asked for, not what was proposed since. */
export function proposeHint(booking: BookingRow, now: number): string {
  return tn('repair.booking.proposeHint', {
    name: booking.customerName,
    time: bookingTimeInText(askedHour(booking), now),
  });
}

/** What waits in "Janji" now, for the board's line and the count on "Janji". */
export interface BookingsToday {
  /** Customers who asked on the store's page and were not answered yet. */
  readonly requests: number;
  /** Today's bookings still to come. */
  readonly count: number;
  /** The first of them. */
  readonly next: ListedBooking | null;
}

const NO_BOOKINGS: BookingsToday = { requests: 0, count: 0, next: null };

async function readBookingsToday(rt: RepairRuntime, at: number): Promise<BookingsToday> {
  const today = storeDayBounds(at);
  const hours = await readHours(rt);
  const rows = (await rt.query('listBookings', { from: today.start })).rows.map((row) =>
    listedBooking(row, at, hours),
  );
  const expected = rows.filter((row) => row.status === 'booked' && row.at < today.end);
  return {
    requests: rows.filter((row) => row.status === 'requested' && row.next !== null).length,
    count: expected.length,
    next: expected[0] ?? null,
  };
}

export function useBookingsToday(now: () => number, enabled = true): BookingsToday {
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    (rt) => (enabled ? readBookingsToday(rt, now()) : Promise.resolve(NO_BOOKINGS)),
    `bookingsToday:${String(enabled)}:${String(tick)}`,
  );
  return query.status === 'ready' ? query.data : NO_BOOKINGS;
}

/**
 * `useBookingsToday` for the app's own bar, over its places: a customer who asked for a time waits
 * for the answer whatever place the staff are in. None while nobody is signed in.
 */
export function useBookingsWaiting(
  runtime: RepairRuntime | null,
  now: () => number,
): BookingsToday {
  const tick = useTick(CLOCK_MS);
  const state = useLiveQuery<LiveSource, BookingsToday>(
    runtime ?? NOTHING_LIVE,
    async () => (runtime === null ? NO_BOOKINGS : readBookingsToday(runtime, now())),
    `bookingsWaiting:${String(tick)}`,
  );
  return state.status === 'ready' ? state.data : NO_BOOKINGS;
}

/** The count on "Janji": answers owed and customers still to come today; null for nothing. */
export function bookingsCount(today: BookingsToday): { count: number; label: string } | null {
  const parts = [
    ...(today.requests === 0 ? [] : [tn('repair.booking.asked', { count: today.requests })]),
    ...(today.count === 0 ? [] : [tn('repair.booking.today', { count: today.count })]),
  ];
  return parts.length === 0
    ? null
    : // Each count stays with its noun where the line wraps.
      {
        count: today.requests + today.count,
        label: parts.map((part) => part.replaceAll(' ', '\u00a0')).join(', '),
      };
}

/** What may be done with an opened booking, besides cancelling it. */
export type BookingMove =
  | 'confirm'
  | 'propose'
  | 'arrive'
  | 'remind'
  | 'rebook'
  | 'change'
  | 'ticket'
  | 'resend'
  | 'tellMoved';

export interface BookingMoves {
  /** The move in the bar; `next` when it is due, not only the likeliest of the others. */
  readonly lead: { readonly move: BookingMove; readonly next: boolean } | null;
  /** Another answer a waiting customer may get, in sight beside the first. */
  readonly beside: 'propose' | null;
  /** Under "Lainnya". */
  readonly others: readonly BookingMove[];
}

/**
 * The step its row offers leads, so the list and the page never name two. One who did not come and
 * was written to is booked again; any other booking has no step due, and is likeliest to be changed.
 */
export function bookingMoves(
  booking: ListedBooking,
  may: {
    readonly answer: boolean;
    readonly arrive: boolean;
    readonly change: boolean;
    readonly remind: boolean;
    readonly resend: boolean;
    /** It was just given another time, which the customer is not told of yet. */
    readonly tellMoved?: boolean;
  },
): BookingMoves {
  const missed = booking.status === 'missed';
  const moves: BookingMove[] = [
    ...(may.tellMoved === true ? ['tellMoved' as const] : []),
    ...(booking.ticketId === null ? [] : ['ticket' as const]),
    // An hour that went by, or when the store is closed, cannot be agreed to.
    ...(may.answer && !booking.late && !booking.closed ? ['confirm' as const] : []),
    ...(may.answer ? ['propose' as const] : []),
    // Turned down, there is nothing left but to tell them so.
    ...(may.resend && booking.status === 'cancelled' ? ['resend' as const] : []),
    ...(may.change ? [missed ? ('rebook' as const) : ('change' as const)] : []),
    ...(may.arrive ? ['arrive' as const] : []),
    ...(may.remind ? ['remind' as const] : []),
    ...(may.resend && booking.status !== 'cancelled' ? ['resend' as const] : []),
  ];
  const due = may.tellMoved === true ? 'tellMoved' : (booking.next ?? (missed ? 'rebook' : null));
  const next = due !== null && moves.includes(due);
  const lead = next ? due : (moves[0] ?? null);
  const beside = lead === 'confirm' && booking.proposedAt === null ? 'propose' : null;
  return {
    lead: lead === null ? null : { move: lead, next },
    beside,
    others: moves.filter((move) => move !== lead && move !== beside),
  };
}

export function bookingMoveLabel(move: BookingMove, booking: ListedBooking): string {
  switch (move) {
    case 'confirm':
      return tn(
        booking.proposedAt === null ? 'repair.booking.agree' : 'repair.booking.customerAgreed',
      );
    case 'propose':
      return tn('repair.booking.propose');
    case 'resend':
      return tn(
        booking.status === 'cancelled' && !isRequest(booking)
          ? 'repair.message.notify'
          : 'repair.booking.resend',
      );
    case 'tellMoved':
      return tn('repair.message.notify');
    case 'arrive':
      return tn('repair.booking.arrive');
    case 'rebook':
      return tn('repair.booking.rebook');
    case 'change':
      return tn('repair.booking.edit');
    case 'ticket':
      return tn('repair.booking.openTicket', { number: booking.ticketNumber ?? '' });
    case 'remind': {
      if (booking.closed || booking.status === 'missed') {
        return tn(booking.told ? 'repair.booking.contactAgain' : 'repair.booking.contactLong');
      }
      return tn(booking.told ? 'repair.booking.remindAgain' : 'repair.booking.remindLong');
    }
  }
}

export interface BookingView {
  readonly query: QueryState<ListedBooking>;
  readonly retry: () => void;
  readonly booking: ListedBooking | null;
  /** What this person may do with it as it stands: its next step, then the others. */
  readonly moves: BookingMoves;
  readonly canCancel: boolean;
  readonly remind: SendMessage;
  readonly confirm: SendMessage;
  /** The last answer's message once more, for when WhatsApp did not open or was closed. */
  readonly resend: SendMessage;
  /** "Batalkan janji", or "Tolak" on a request, and the message that says so. */
  readonly cancel: SendMessage;
  readonly tellMoved: SendMessage;
  readonly part: BookingPartSteps;
  /** The intake filled in from the booking, for the phone the customer brought. */
  readonly intake: () => IntakeDraft | null;
  readonly runner: ActionRunner;
}

/** The sparepart the repair needs: picked from the store's Barang, and asked for at once. */
export interface BookingPartSteps {
  /** This person may pick it, or take it off. */
  readonly canSet: boolean;
  readonly set: (part: BookingRow['part']) => void;
  /** Asks the store it is restocked from for what is missing; null when there is nothing to ask. */
  readonly ask: { readonly label: string; readonly run: () => void } | null;
  /** Where a missing part is got in when no store can be asked for it here. */
  readonly hint: string | null;
}

/** The chip under the part a booking needs, and on its row, where it also says what it is about. */
export function bookingPartFlag(
  row: Pick<ListedBooking, 'partStanding'>,
  where: 'row' | 'page',
): BookingFlag | null {
  const page = where === 'page';
  switch (row.partStanding?.state) {
    case undefined:
      return null;
    case 'here':
      return {
        text: tn(page ? 'repair.booking.part.here' : 'repair.booking.part.hereRow'),
        tone: 'success',
        icon: 'check',
      };
    case 'coming':
      return {
        text: tn(page ? 'repair.booking.part.coming' : 'repair.booking.part.comingRow'),
        tone: 'neutral',
        icon: 'clock',
      };
    case 'drafted':
      return { text: tn('repair.booking.part.drafted'), tone: 'warning', icon: 'warning' };
    case 'missing':
      return {
        text: tn(page ? 'repair.booking.part.missing' : 'repair.booking.part.missingRow'),
        tone: 'warning',
        icon: 'warning',
      };
  }
}

function useBookingPart(
  booking: ListedBooking | null,
  canSet: boolean,
  runner: ActionRunner,
): BookingPartSteps {
  const runtime = useRepairRuntime();
  const { say } = useDoneNote();
  // The shortage already asked for: it is not asked for again before a new one is read.
  const [asked, setAsked] = useState<BookingPartStanding | null>(null);
  const { inventory } = runtime;
  const may = (permission: string): boolean => inventory?.hasPermission(permission) === true;
  const part = booking?.part ?? null;
  const standing = booking?.partStanding ?? null;
  const missing = standing?.state === 'missing' ? standing : null;
  const source = missing?.source ?? null;
  const asks = source !== null && may(INVENTORY_PERMISSION.transfer) && !missing!.consigned;
  return {
    canSet: canSet && may(INVENTORY_PERMISSION.read),
    set: (picked) => {
      if (booking === null) return;
      void runner.run(() => runtime.run('setBookingPart', { bookingId: booking.id, part: picked }));
    },
    ask:
      !asks || part === null || inventory === undefined || asked === missing
        ? null
        : {
            label: tn('repair.booking.part.ask', {
              count: missing!.short,
              store: source.name ?? tn('repair.booking.part.store'),
            }),
            run: () => {
              setAsked(missing);
              void runner
                .run(() =>
                  inventory.run('requestStock', {
                    fromStoreId: source.id,
                    note: null,
                    lines: [{ itemId: part.itemId, qty: missing!.short }],
                  }),
                )
                .then((sent) => {
                  if (sent === undefined) setAsked(null);
                  else say(tn('repair.booking.part.asked', { part: part.name }));
                });
            },
          },
    hint:
      missing === null || asks
        ? null
        : tn(
            missing.consigned
              ? 'repair.booking.part.hintConsigned'
              : source !== null
                ? 'repair.booking.part.hintAsk'
                : 'repair.booking.part.hint',
          ),
  };
}

/** Whether the customer of a booking just moved to `movedTo` is still to be told, and can be. */
export function owesMovedNews(
  booking: Pick<ListedBooking, 'at' | 'status' | 'customerPhone'>,
  movedTo: number | null,
): boolean {
  return (
    movedTo === booking.at &&
    booking.status === 'booked' &&
    whatsAppNumber(booking.customerPhone) !== null
  );
}

/** `canArrive`: phones are taken in here, not on a visit to another store. */
export function useBookingView(
  bookingId: string,
  now: () => number,
  canArrive = true,
  /** The hour it was just moved to, for the customer to be told. */
  movedTo: number | null = null,
): BookingView {
  const runtime = useRepairRuntime();
  const messages = useBookingMessages(now);
  const { remind, resend, confirm, runner } = messages;
  const [toldOf, setToldOf] = useState<number | null>(null);
  const options = useOfferedOptions();
  const [nonce, setNonce] = useState(0);
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt) => {
      const booking = (await rt.query('getBooking', { bookingId })).rows[0]!;
      return [listedBooking(booking, now(), await readHours(rt))];
    },
    `booking:${bookingId}:${String(nonce)}:${String(tick)}`,
  );
  const booking = useWithParts(query.status === 'ready' ? query.data : NONE, now)[0] ?? null;
  const canBook = runtime.hasPermission(REPAIR_PERMISSION.intake);
  const allows = (step: BookingStep): boolean =>
    canBook && booking !== null && bookingAllows(step, booking);
  return {
    query: query.status === 'ready' ? { status: 'ready', data: booking! } : query,
    retry: () => setNonce((n) => n + 1),
    booking,
    moves:
      booking === null
        ? { lead: null, beside: null, others: [] }
        : bookingMoves(booking, {
            answer: allows('propose'),
            arrive: canArrive && allows('arrive'),
            change: allows('change'),
            remind: allows('remind') && whatsAppNumber(booking.customerPhone) !== null,
            resend:
              canBook &&
              lastAnswer(booking) !== null &&
              whatsAppNumber(booking.customerPhone) !== null,
            tellMoved: toldOf !== movedTo && owesMovedNews(booking, movedTo),
          }),
    canCancel: allows('cancel'),
    part: useBookingPart(booking, allows('part'), runner),
    remind,
    resend,
    confirm,
    cancel: (row, open, link) =>
      (row.status === 'requested' ? messages.decline : messages.cancel)(row, open, link),
    tellMoved: async (row, open, link) => {
      const opened = await messages.tellMoved(row, open, link);
      if (opened === true) setToldOf(row.at);
      return opened;
    },
    intake: () => (booking === null ? null : bookingIntakeDraft(booking, options.lists)),
    runner,
  };
}

/** The store's lists; the built-in ones stand in until they are read. */
function useOfferedOptions(): { readonly lists: IntakeOptionLists; readonly loading: boolean } {
  const settings = useIntakeOptionSettings();
  return useMemo(
    () => ({
      lists:
        settings.status === 'ready' ? storeIntakeOptions(settings.data) : DEFAULT_INTAKE_OPTIONS,
      loading: settings.status === 'loading',
    }),
    [settings],
  );
}

/** An hour a booking may start at, with how many customers have it already. */
export interface BookingHour {
  readonly at: number;
  /** "10.00". */
  readonly label: string;
  readonly booked: number;
}

/** The day of a new booking, as quick picks; any other day is picked on the calendar. */
export type BookingDayPick = 'today' | 'tomorrow' | 'other';

/** The form's parts, top to bottom. */
export type BookingFormPart = 'time' | 'customer' | 'device' | 'condition';
const FORM_PARTS: readonly BookingFormPart[] = ['time', 'customer', 'device', 'condition'];

/** The day and the hour a booking is for, as its form and "Usulkan jam lain" pick them. */
export interface BookingTimePick {
  readonly dayPicks: readonly { readonly value: BookingDayPick; readonly label: string }[];
  readonly dayPick: BookingDayPick;
  readonly pickDay: (pick: BookingDayPick) => void;
  /** Null after "Hari lain" until its day is picked, so no day is booked that nobody chose. */
  readonly day: number | null;
  readonly setDay: (day: number) => void;
  readonly lastDay: number;
  /** The store is closed all of that day, so the calendar does not offer it. */
  readonly closedOn: (day: number) => boolean;
  readonly hours: readonly BookingHour[];
  readonly at: number | null;
  readonly setAt: (at: number) => void;
  /** The store is closed on the day picked, or its hours that day are over. */
  readonly closedDay: string | null;
  /** What to say when the day or the hour is still to pick, once that was checked. */
  readonly timeProblem: string | undefined;
}

/**
 * `own`: the hour the booking keeps unless another is picked. `from`: a day to open on where it
 * still has hours. `not`: the hour that is being asked away from.
 */
function useBookingTime(
  openedAt: number,
  storeHours: StoreHours,
  booking: ListedBooking | null,
  { own, from, not }: { own: number | null; from: number | null; not: number | null },
  checked: boolean,
): BookingTimePick & { readonly moved: boolean } {
  const today = storeDayBounds(openedAt).start;
  const offered = (day: number): number[] =>
    bookingHours(day, openedAt, storeHours).filter((hour) => hour !== not);
  const [start] = useState(() => {
    if (own !== null) return storeDayBounds(own).start;
    if (from !== null && offered(from).length > 0) return storeDayBounds(from).start;
    // Today while the store still has hours left, else the next day it is open.
    for (let day = today; day <= today + MAX_BOOKING_DAYS * DAY_MS; day += DAY_MS) {
      if (offered(day).length > 0) return day;
    }
    return today;
  });
  const [day, setDayStart] = useState<number | null>(start);
  const [at, setAt] = useState<number | null>(own);
  const offersToday = offered(openedAt).length > 0 || start === today;
  const offersTomorrow = offered(today + DAY_MS).length > 0 || start === today + DAY_MS;
  // A closed day has no choice of its own: picked under "Hari lain", it stays there.
  const pickOf = (one: number): BookingDayPick =>
    one === today && offersToday
      ? 'today'
      : one === today + DAY_MS && offersTomorrow
        ? 'tomorrow'
        : 'other';
  const [dayPick, setDayPick] = useState<BookingDayPick>(() => pickOf(start));
  const taken = useRepairQuery(
    async (rt) =>
      day === null
        ? []
        : (await rt.query('listBookings', { from: day })).rows
            // A time only asked for is not booked yet, and one who came already does not come then.
            .filter(
              (row) =>
                row.id !== booking?.id &&
                row.cancelledAt === null &&
                row.arrivedAt === null &&
                !isRequest(row),
            )
            .map((row) => row.at),
    `bookedHours:${String(day)}`,
  );
  const booked = taken.status === 'ready' ? taken.data : [];
  const free = day === null ? [] : offered(day);
  // A booking being changed keeps its own hour on offer even once it began.
  const starts =
    own === null || storeDayBounds(own).start !== day || free.includes(own) ? free : [own, ...free];

  const setDay = (next: number): void => {
    const to = storeDayBounds(next).start;
    setDayStart(to);
    // The hour stays picked where the new day still has it.
    const same = at === null ? null : to + (at - storeDayBounds(at).start);
    setAt(same !== null && (offered(to).includes(same) || same === own) ? same : null);
  };
  return {
    dayPicks: [
      ...(offersToday ? [{ value: 'today' as const, label: formatDay(today, openedAt) }] : []),
      ...(offersTomorrow
        ? [{ value: 'tomorrow' as const, label: formatDay(today + DAY_MS, openedAt) }]
        : []),
      { value: 'other', label: tn('repair.booking.otherDay') },
    ],
    dayPick,
    pickDay: (pick) => {
      setDayPick(pick);
      if (pick !== 'other') setDay(pick === 'today' ? today : today + DAY_MS);
      else if (dayPick !== 'other') {
        setDayStart(null);
        setAt(null);
      }
    },
    day,
    setDay: (next) => {
      setDay(next);
      setDayPick(pickOf(storeDayBounds(next).start));
    },
    lastDay: today + MAX_BOOKING_DAYS * DAY_MS,
    closedOn: (one) => openOn(storeHours, one) === null,
    hours: starts.map((hour) => ({
      at: hour,
      label: formatTime(hour),
      booked: booked.filter((one) => one === hour).length,
    })),
    at,
    setAt,
    closedDay:
      day !== null && starts.length === 0
        ? tn('repair.booking.closedDay', { day: bookingDayLabel(day, openedAt) })
        : null,
    timeProblem:
      checked && at === null
        ? tn(day === null ? 'repair.booking.pickDay' : 'repair.booking.pickHour')
        : undefined,
    moved: at !== own || day !== start,
  };
}

export interface ProposeTime {
  readonly time: BookingTimePick;
  readonly dirty: boolean;
  /** Records it and opens WhatsApp with the question. */
  readonly send: () => void;
  readonly runner: ActionRunner;
}

/** "Usulkan jam lain": the customer is asked on WhatsApp whether another time suits them. */
export function useProposeTime(
  booking: ListedBooking,
  now: () => number,
  hours: StoreHours,
  send: { readonly open: (url: string) => Promise<unknown> | void; readonly link?: LinkOf },
  /** `opened` is false when WhatsApp could not be. */
  onSent: (opened: boolean) => void,
): ProposeTime {
  const [openedAt] = useState(now);
  const [checked, setChecked] = useState(false);
  const { propose, runner } = useBookingMessages(now);
  const { moved, ...time } = useBookingTime(
    openedAt,
    hours,
    booking,
    { own: null, from: booking.at, not: booking.at },
    checked,
  );
  return {
    time,
    dirty: moved,
    runner,
    send: () => {
      setChecked(true);
      if (time.at === null) return;
      void propose(time.at, booking, send.open, send.link).then((sent) => {
        if (sent !== null) onSent(sent);
      });
    },
  };
}

export interface BookingForm extends BookingTimePick {
  /** Who comes and with what: the intake's own fields, so its screens draw them. */
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  /** The lists its fields offer; a booking asks for no part grade yet. */
  readonly options: IntakeOptionLists;
  readonly loading: boolean;
  /** Problems to show on their fields, once their part was checked. */
  readonly problem: (problem: IntakeProblem) => boolean;
  /** Shows what `parts` still miss and brings the first into sight; true when nothing is. */
  readonly check: (parts: readonly BookingFormPart[]) => boolean;
  /** Where the first thing to fix is, new each time saving was refused, to bring it into sight. */
  readonly refused: { readonly part: BookingFormPart } | null;
  /** Something typed or picked would be lost. */
  readonly dirty: boolean;
  readonly save: () => void;
  readonly runner: ActionRunner;
}

/** Makes a booking, or changes `booking` (a missed one is booked again this way). */
export function useBookingForm(
  booking: ListedBooking | null,
  now: () => number,
  hours: StoreHours,
  /** `movedTo`: the hour it has now, when it had another before. */
  onSaved: (bookingId: string, movedTo: number | null) => void,
): BookingForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const { lists, loading } = useOfferedOptions();
  const options = useMemo(() => ({ ...lists, grades: [] }), [lists]);
  const [openedAt] = useState(now);
  const moves = booking === null || booking.status === 'missed';
  const [start] = useState(() =>
    booking === null ? emptyIntakeDraft() : bookingIntakeDraft(booking, null),
  );
  const [draft, setDraft] = useState(start);
  const [refused, setRefused] = useState<BookingForm['refused']>(null);
  const [checked, setChecked] = useState<readonly BookingFormPart[]>([]);
  const { moved, ...time } = useBookingTime(
    openedAt,
    hours,
    booking,
    { own: moves ? null : booking.at, from: null, not: null },
    checked.includes('time'),
  );
  const { at } = time;
  const missing = (part: BookingFormPart): boolean =>
    part === 'time' ? at === null : stepProblems(draft, part, options).length > 0;
  const problems = checked.flatMap((part) =>
    part === 'time' ? [] : stepProblems(draft, part, options),
  );
  const check = (parts: readonly BookingFormPart[]): boolean => {
    const first = parts.find(missing);
    if (first === undefined) return true;
    setChecked((before) => [...before, ...parts]);
    setRefused({ part: first });
    return false;
  };
  const save = (): void => {
    if (loading || !check(FORM_PARTS) || at === null) return;
    const { customer, device } = draft;
    const names = new Map([
      ...options.repairTypes.map((type) => [type.id, type.label] as const),
      ...(booking?.repairTypes ?? []).map((type) => [type.item, type.label] as const),
    ]);
    const details = {
      customerName: customer.name.trim(),
      customerPhone: customer.phone?.trim() === '' ? null : customer.phone,
      device: { brand: device.brand.trim(), model: device.model.trim() },
      repairTypes: draft.repairTypes.map((item) => ({ item, label: names.get(item) ?? null })),
      problem: draft.complaint.trim(),
      at,
    };
    void runner
      .run(() =>
        booking === null
          ? runtime.run('makeBooking', details)
          : runtime.run('changeBooking', { bookingId: booking.id, ...details }),
      )
      .then((saved) => {
        if (saved === undefined) return;
        const movedTo = booking === null || booking.at === at ? null : at;
        const time = bookingTimeInText(at, now());
        say(
          movedTo === null
            ? tn('repair.booking.saved', { name: details.customerName, time })
            : tn('repair.booking.movedDone', { time }),
        );
        onSaved(saved.bookingId, movedTo);
      });
  };
  return {
    draft,
    update: (patch) => setDraft((current) => ({ ...current, ...patch })),
    options,
    loading,
    ...time,
    problem: (problem) => problems.includes(problem),
    check,
    refused,
    dirty: draft !== start || moved,
    save,
    runner,
  };
}

/** How a booking stands, as the chip on its row and page; null when there is nothing to say. */
export interface BookingFlag {
  readonly text: string;
  readonly tone: 'success' | 'warning' | 'neutral';
  readonly icon: 'check' | 'close' | 'warning' | 'clock';
}

export function bookingFlag(
  row: Pick<
    ListedBooking,
    'status' | 'told' | 'late' | 'closed' | 'proposedAt' | 'requestedAt' | 'confirmedAt'
  >,
): BookingFlag | null {
  // Once the day is over, "Sudah dihubungi" is all that is left to say.
  if (row.closed && !(row.status === 'missed' && row.told)) {
    return { text: tn('repair.booking.closed'), tone: 'warning', icon: 'warning' };
  }
  switch (row.status) {
    case 'requested':
      if (row.late) return { text: tn('repair.booking.askLate'), tone: 'warning', icon: 'warning' };
      return row.proposedAt === null
        ? { text: tn('repair.booking.unanswered'), tone: 'warning', icon: 'warning' }
        : { text: tn('repair.booking.waitsReply'), tone: 'neutral', icon: 'clock' };
    case 'arrived':
      return { text: tn('repair.booking.came'), tone: 'success', icon: 'check' };
    case 'cancelled':
      return {
        text: tn(isRequest(row) ? 'repair.booking.wasDeclined' : 'repair.booking.wasCancelled'),
        tone: 'neutral',
        icon: 'close',
      };
    case 'missed':
      return row.told
        ? { text: tn('repair.booking.contacted'), tone: 'neutral', icon: 'check' }
        : { text: tn('repair.booking.missed'), tone: 'warning', icon: 'warning' };
    case 'booked':
      if (row.late) return { text: tn('repair.booking.late'), tone: 'warning', icon: 'warning' };
      return row.told
        ? { text: tn('repair.booking.reminded'), tone: 'success', icon: 'check' }
        : null;
  }
}

/** The one step a row offers: answer them, take them in, remind them, or ask them to come another time. */
export function bookingStepLabel(row: Pick<ListedBooking, 'next' | 'status' | 'closed'>): string {
  if (row.next === 'confirm') return tn('repair.booking.agree');
  if (row.next === 'propose') return tn('repair.booking.proposeShort');
  if (row.next === 'arrive') return tn('repair.booking.arrive');
  if (row.next === 'change') return tn('repair.booking.changeShort');
  return tn(
    row.status === 'missed' || row.closed ? 'repair.booking.contact' : 'repair.booking.remind',
  );
}

/** Who wrote it down, answered, reminded the customer or cancelled it, and when. */
export function bookingLog(row: BookingRow, now: number): string[] {
  const line = (
    key: 'madeBy' | 'proposedBy' | 'confirmedBy' | 'remindedBy' | 'cancelledBy' | 'declinedBy',
    name: string | null,
    at: number | null,
  ): string[] =>
    at === null
      ? []
      : [tn(`repair.booking.${key}`, { name: name ?? '-', time: formatDayTimeInText(at, now) })];
  return [
    ...(row.requestedAt === null
      ? line('madeBy', row.madeByName, row.madeAt)
      : [
          tn('repair.booking.askedAt', {
            slot: bookingTimeInText(askedHour(row), now),
            time: formatDayTimeInText(row.requestedAt, now),
          }),
        ]),
    ...line('proposedBy', row.proposedByName, row.proposedAt),
    ...line('confirmedBy', row.confirmedByName, row.confirmedAt),
    ...line('remindedBy', row.remindedByName, row.remindedAt),
    ...line(isRequest(row) ? 'declinedBy' : 'cancelledBy', row.cancelledByName, row.cancelledAt),
  ];
}
