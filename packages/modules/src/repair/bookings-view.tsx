// "Janji" on Servisan, shared by the phone and the PC: the store's bookings by day, today's first,
// those whose customer did not come, and what became of the rest; one opened, reminded by WhatsApp,
// taken in, booked again or cancelled; and the form that makes or changes one. Screens only draw it.
import { formatDay, formatDayInText, formatDayTimeInText, formatTime } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import { useCallback, useMemo, useState } from 'react';

import {
  useActionRunner,
  useDoneNote,
  useShopSynonyms,
  useTick,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';
import { everyRow, tableView, viewRows, type RowsHow } from '../screen-kit/table-view.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import {
  HOUR_MS,
  MAX_BOOKING_DAYS,
  bookingAllows,
  bookingHours,
  bookingStatus,
  type BookingStatus,
} from './booking-machine.js';
import { bookingDevice, bookingMessageUrl, weekdayName } from './booking-message.js';
import type { BookingRow } from './bookings.queries.js';
import { REPAIR_PERMISSION } from './constants.js';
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
} from './runtime.js';

const DAY_MS = 24 * HOUR_MS;
/** How far back the list reads: customers who did not come lately, and what became of the others. */
const HISTORY_DAYS = 30;
/** How often an open list looks at the clock again, as hours pass with no change. */
const CLOCK_MS = 5 * 60_000;

/** The list's filter: who is still expected, who did not come, and who came or was cancelled. */
export type BookingFilter = 'upcoming' | 'missed' | 'done';
export const BOOKING_FILTERS: readonly BookingFilter[] = ['upcoming', 'missed', 'done'];

const FILTER_OF: Readonly<Record<BookingStatus, BookingFilter>> = {
  booked: 'upcoming',
  missed: 'missed',
  arrived: 'done',
  cancelled: 'done',
};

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
  /** The one step its row offers: the customer is due today, or a message is. Null for none. */
  readonly next: 'arrive' | 'remind' | null;
  /** Their hour passed today and they have not come yet. */
  readonly late: boolean;
}

export function listedBooking(booking: BookingRow, now: number): ListedBooking {
  const status = bookingStatus(booking, now);
  return {
    ...booking,
    status,
    device: bookingDevice(booking),
    work:
      booking.repairTypes.length === 0
        ? booking.problem
        : booking.repairTypes.map((type) => repairTypeLabel({ ...type, grade: null })).join(', '),
    next: nextStep(booking, status, now),
    late: status === 'booked' && now >= booking.at + HOUR_MS,
  };
}

/**
 * Today's customers are taken in when they come. The day before, one not reminded yet is due a
 * message; so is one who did not come, until someone wrote to them about it.
 */
function nextStep(booking: BookingRow, status: BookingStatus, now: number): ListedBooking['next'] {
  const today = storeDayBounds(now);
  const reachable = whatsAppNumber(booking.customerPhone) !== null;
  if (status === 'booked') {
    if (booking.at < today.end) return 'arrive';
    return reachable && booking.remindedAt === null && booking.at < today.end + DAY_MS
      ? 'remind'
      : null;
  }
  if (status !== 'missed' || !reachable) return null;
  return booking.remindedAt === null || booking.remindedAt < booking.at ? 'remind' : null;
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
  /** This person takes phones in, so they make and change bookings; others only read them. */
  readonly canBook: boolean;
  readonly filter: BookingFilter;
  readonly setFilter: (filter: BookingFilter) => void;
  readonly counts: Readonly<Record<BookingFilter, number>>;
  readonly search: string;
  readonly setSearch: (text: string) => void;
  /** The filter's rows: the next to come first, or the latest first once they are past. */
  readonly inFilter: readonly ListedBooking[];
  /** Those the search leaves, by day. */
  readonly days: readonly BookingDay[];
  /** Writes the message and opens WhatsApp with `open`; false when nothing could open it. */
  readonly remind: SendReminder;
  /** The intake filled in from a booking, for the phone the customer brought. */
  readonly intake: (booking: BookingRow) => IntakeDraft;
  readonly runner: ActionRunner;
}

type SendReminder = (
  booking: BookingRow,
  open: (url: string) => Promise<void> | void,
  link?: (number: string, text: string) => string,
) => Promise<boolean>;

export function useBookings(now: () => number): Bookings {
  const canBook = useRepairRuntime().hasPermission(REPAIR_PERMISSION.intake);
  const [filter, setFilter] = useState<BookingFilter>('upcoming');
  const [search, setSearch] = useState('');
  const [nonce, setNonce] = useState(0);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const synonyms = useShopSynonyms();
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt) => {
      const at = now();
      const from = storeDayBounds(at).start - HISTORY_DAYS * DAY_MS;
      return (await rt.query('listBookings', { from })).rows.map((row) => listedBooking(row, at));
    },
    `bookings:${String(nonce)}:${String(tick)}`,
  );
  const all = query.status === 'ready' ? query.data : NONE;
  const inFilter = useMemo(() => {
    const rows = all.filter((row) => FILTER_OF[row.status] === filter);
    return filter === 'upcoming' ? rows : rows.reverse();
  }, [all, filter]);
  const count = (one: BookingFilter): number =>
    all.filter((row) => FILTER_OF[row.status] === one).length;
  const found = new Set(
    viewRows(inFilter, everyRow(tableView({}, { text: search })), BOOKING_ROWS, synonyms).rows.map(
      (row) => row.id,
    ),
  );
  const { remind, runner } = useBookingReminder(now);
  const options = useOfferedOptions();
  return {
    query,
    retry,
    canBook,
    filter,
    setFilter,
    counts: { upcoming: count('upcoming'), missed: count('missed'), done: count('done') },
    search,
    setSearch,
    inFilter,
    // By day whatever the search ranked: the hours a customer may have are read in order.
    days: bookingDays(
      inFilter.filter((row) => found.has(row.id)),
      now(),
    ),
    remind,
    intake: (booking) => bookingIntakeDraft(booking, options.lists),
    runner,
  };
}

/** Opening WhatsApp with the message is the reminder, so it is recorded once the app opened. */
function useBookingReminder(now: () => number): {
  readonly remind: SendReminder;
  readonly runner: ActionRunner;
} {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const storeName = useStoreDisplayName();
  const remind: SendReminder = async (booking, open, link = whatsAppUrl) => {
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
  return { remind, runner };
}

/** Today's bookings still to come, for the board's line and the count on "Janji". */
export interface BookingsToday {
  readonly count: number;
  /** The first of them. */
  readonly next: ListedBooking | null;
}

export function useBookingsToday(now: () => number): BookingsToday {
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt): Promise<BookingsToday> => {
      const at = now();
      const today = storeDayBounds(at);
      const rows = (await rt.query('listBookings', { from: today.start })).rows
        .filter((row) => row.at < today.end)
        .map((row) => listedBooking(row, at))
        .filter((row) => row.status === 'booked');
      return { count: rows.length, next: rows[0] ?? null };
    },
    `bookingsToday:${String(tick)}`,
  );
  return query.status === 'ready' ? query.data : { count: 0, next: null };
}

/** What may be done with an opened booking, besides cancelling it. */
export type BookingMove = 'arrive' | 'remind' | 'rebook' | 'change' | 'ticket';

export interface BookingMoves {
  /** The move in the bar; `next` when it is due, not only the likeliest of the others. */
  readonly lead: { readonly move: BookingMove; readonly next: boolean } | null;
  /** Under "Lainnya". */
  readonly others: readonly BookingMove[];
}

/**
 * The step its row offers leads, so the list and the page never name two. One who did not come and
 * was written to is booked again; any other booking has no step due, and is likeliest to be changed.
 */
export function bookingMoves(
  booking: ListedBooking,
  may: { readonly arrive: boolean; readonly change: boolean; readonly remind: boolean },
): BookingMoves {
  const missed = booking.status === 'missed';
  const moves: BookingMove[] = [
    ...(booking.ticketId === null ? [] : ['ticket' as const]),
    ...(may.change ? [missed ? ('rebook' as const) : ('change' as const)] : []),
    ...(may.arrive ? ['arrive' as const] : []),
    ...(may.remind ? ['remind' as const] : []),
  ];
  const due = booking.next ?? (missed ? 'rebook' : null);
  const next = due !== null && moves.includes(due);
  const lead = next ? due : (moves[0] ?? null);
  return {
    lead: lead === null ? null : { move: lead, next },
    others: moves.filter((move) => move !== lead),
  };
}

export function bookingMoveLabel(move: BookingMove, booking: ListedBooking): string {
  switch (move) {
    case 'arrive':
      return tn('repair.booking.arrive');
    case 'rebook':
      return tn('repair.booking.rebook');
    case 'change':
      return tn('repair.booking.edit');
    case 'ticket':
      return tn('repair.booking.openTicket', { number: booking.ticketNumber ?? '' });
    case 'remind': {
      const missed = booking.status === 'missed';
      const again = booking.remindedAt !== null && (!missed || booking.remindedAt >= booking.at);
      if (missed) return tn(again ? 'repair.booking.contactAgain' : 'repair.booking.contactLong');
      return tn(again ? 'repair.booking.remindAgain' : 'repair.booking.remindLong');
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
  readonly remind: SendReminder;
  /** "Batalkan janji"; true once done. */
  readonly cancel: () => Promise<boolean>;
  /** The intake filled in from the booking, for the phone the customer brought. */
  readonly intake: () => IntakeDraft | null;
  readonly runner: ActionRunner;
}

/** `canArrive`: phones are taken in here, not on a visit to another store. */
export function useBookingView(
  bookingId: string,
  now: () => number,
  canArrive = true,
): BookingView {
  const runtime = useRepairRuntime();
  const { say } = useDoneNote();
  const { remind, runner } = useBookingReminder(now);
  const options = useOfferedOptions();
  const [nonce, setNonce] = useState(0);
  const tick = useTick(CLOCK_MS);
  const query = useRepairQuery(
    async (rt) => listedBooking((await rt.query('getBooking', { bookingId })).rows[0]!, now()),
    `booking:${bookingId}:${String(nonce)}:${String(tick)}`,
  );
  const booking = query.status === 'ready' ? query.data : null;
  const canBook = runtime.hasPermission(REPAIR_PERMISSION.intake);
  const allows = (step: 'arrive' | 'change' | 'remind'): boolean =>
    canBook && booking !== null && bookingAllows(step, booking);
  return {
    query,
    retry: () => setNonce((n) => n + 1),
    booking,
    moves:
      booking === null
        ? { lead: null, others: [] }
        : bookingMoves(booking, {
            arrive: canArrive && allows('arrive'),
            change: allows('change'),
            remind: allows('remind') && whatsAppNumber(booking.customerPhone) !== null,
          }),
    canCancel: allows('change'),
    remind,
    cancel: async () => {
      if (booking === null) return false;
      const done = await runner.run(() => runtime.run('cancelBooking', { bookingId }));
      if (done === undefined) return false;
      say(tn('repair.booking.cancelled', { name: booking.customerName }));
      return true;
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

export interface BookingForm {
  /** Who comes and with what: the intake's own fields, so its screens draw them. */
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  /** The lists its fields offer; a booking asks for no part grade yet. */
  readonly options: IntakeOptionLists;
  readonly loading: boolean;
  readonly dayPicks: readonly { readonly value: BookingDayPick; readonly label: string }[];
  readonly dayPick: BookingDayPick;
  readonly pickDay: (pick: BookingDayPick) => void;
  /** Null after "Hari lain" until its day is picked, so no day is booked that nobody chose. */
  readonly day: number | null;
  readonly setDay: (day: number) => void;
  readonly lastDay: number;
  readonly hours: readonly BookingHour[];
  readonly at: number | null;
  readonly setAt: (at: number) => void;
  /** Problems to show on their fields, once their part was checked. */
  readonly problem: (problem: IntakeProblem) => boolean;
  /** What to say when the day or the hour is still to pick. */
  readonly timeProblem: string | undefined;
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
  onSaved: (bookingId: string) => void,
): BookingForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const { lists, loading } = useOfferedOptions();
  const options = useMemo(() => ({ ...lists, grades: [] }), [lists]);
  const [openedAt] = useState(now);
  const today = storeDayBounds(openedAt).start;
  const moves = booking === null || booking.status === 'missed';
  const [start] = useState(() => ({
    draft: booking === null ? emptyIntakeDraft() : bookingIntakeDraft(booking, null),
    // Today while the store still has hours left, else tomorrow.
    day: !moves
      ? storeDayBounds(booking.at).start
      : bookingHours(openedAt, openedAt).length > 0
        ? today
        : today + DAY_MS,
    at: moves ? null : booking.at,
  }));
  const [draft, setDraft] = useState(start.draft);
  const [day, setDayStart] = useState<number | null>(start.day);
  const [at, setAt] = useState<number | null>(start.at);
  const pickOf = (one: number): BookingDayPick =>
    one === today ? 'today' : one === today + DAY_MS ? 'tomorrow' : 'other';
  const [dayPick, setDayPick] = useState<BookingDayPick>(() => pickOf(start.day));
  const [refused, setRefused] = useState<BookingForm['refused']>(null);
  const [checked, setChecked] = useState<readonly BookingFormPart[]>([]);

  const taken = useRepairQuery(
    async (rt) =>
      day === null
        ? []
        : (await rt.query('listBookings', { from: day })).rows
            .filter((row) => row.id !== booking?.id && row.cancelledAt === null)
            .map((row) => row.at),
    `bookedHours:${String(day)}`,
  );
  const booked = taken.status === 'ready' ? taken.data : [];
  const free = day === null ? [] : bookingHours(day, openedAt);
  // A booking being changed keeps its own hour on offer even once it began.
  const own = !moves && storeDayBounds(booking.at).start === day ? booking.at : null;
  const starts = own === null || free.includes(own) ? free : [own, ...free];

  const setDay = (next: number): void => {
    const to = storeDayBounds(next).start;
    setDayStart(to);
    // The hour stays picked where the new day still has it.
    const same = at === null ? null : to + (at - storeDayBounds(at).start);
    const kept = same !== null && (bookingHours(to, openedAt).includes(same) || same === start.at);
    setAt(kept ? same : null);
  };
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
        say(
          tn('repair.booking.saved', {
            name: details.customerName,
            time: bookingTimeInText(at, now()),
          }),
        );
        onSaved(saved.bookingId);
      });
  };
  return {
    draft,
    update: (patch) => setDraft((current) => ({ ...current, ...patch })),
    options,
    loading,
    dayPicks: [
      ...(bookingHours(openedAt, openedAt).length > 0 || start.day === today
        ? [{ value: 'today' as const, label: formatDay(today, openedAt) }]
        : []),
      { value: 'tomorrow', label: formatDay(today + DAY_MS, openedAt) },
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
    hours: starts.map((hour) => ({
      at: hour,
      label: formatTime(hour),
      booked: booked.filter((one) => one === hour).length,
    })),
    at,
    setAt,
    problem: (problem) => problems.includes(problem),
    timeProblem:
      checked.includes('time') && at === null
        ? tn(day === null ? 'repair.booking.pickDay' : 'repair.booking.pickHour')
        : undefined,
    check,
    refused,
    dirty: draft !== start.draft || at !== start.at || day !== start.day,
    save,
    runner,
  };
}

/** How a booking stands, as the chip on its row and page; null when there is nothing to say. */
export interface BookingFlag {
  readonly text: string;
  readonly tone: 'success' | 'warning' | 'neutral';
  readonly icon: 'check' | 'close' | 'warning';
}

export function bookingFlag(
  row: Pick<ListedBooking, 'status' | 'remindedAt' | 'at' | 'late'>,
): BookingFlag | null {
  switch (row.status) {
    case 'arrived':
      return { text: tn('repair.booking.came'), tone: 'success', icon: 'check' };
    case 'cancelled':
      return { text: tn('repair.booking.wasCancelled'), tone: 'neutral', icon: 'close' };
    case 'missed':
      return row.remindedAt !== null && row.remindedAt >= row.at
        ? { text: tn('repair.booking.contacted'), tone: 'neutral', icon: 'check' }
        : { text: tn('repair.booking.missed'), tone: 'warning', icon: 'warning' };
    case 'booked':
      if (row.late) return { text: tn('repair.booking.late'), tone: 'warning', icon: 'warning' };
      return row.remindedAt === null
        ? null
        : { text: tn('repair.booking.reminded'), tone: 'success', icon: 'check' };
  }
}

/** The one step a row offers: take them in, remind them, or ask them to come another time. */
export function bookingStepLabel(row: Pick<ListedBooking, 'next' | 'status'>): string {
  if (row.next === 'arrive') return tn('repair.booking.arrive');
  return tn(row.status === 'missed' ? 'repair.booking.contact' : 'repair.booking.remind');
}

/** Who wrote it down, reminded the customer or cancelled it, and when. */
export function bookingLog(row: BookingRow, now: number): string[] {
  const line = (
    key: 'madeBy' | 'remindedBy' | 'cancelledBy',
    name: string | null,
    at: number | null,
  ): string[] =>
    at === null
      ? []
      : [tn(`repair.booking.${key}`, { name: name ?? '-', time: formatDayTimeInText(at, now) })];
  return [
    ...line('madeBy', row.madeByName, row.madeAt),
    ...line('remindedBy', row.remindedByName, row.remindedAt),
    ...line('cancelledBy', row.cancelledByName, row.cancelledAt),
  ];
}
