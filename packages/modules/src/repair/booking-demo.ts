// The demo shop's bookings ("Janji"): who still comes today and the next days, who did not come,
// and what became of others. Its steps are refused by the bookings' own machine, as the rules do.
import { storeDayBounds } from '@bolusi/schemas';

import { HOUR_MS, bookingStepRefusal, slotRefusal, type BookingStep } from './booking-machine.js';
import type { BookingRow } from './bookings.queries.js';
import { REPAIR_REFUSALS } from './rules.js';

const DAY_MS = 24 * HOUR_MS;

type Input = Record<string, unknown>;

export interface DemoBookings {
  readonly queries: Record<'listBookings' | 'getBooking', (input: Input) => Promise<unknown>>;
  readonly commands: Record<
    'makeBooking' | 'changeBooking' | 'cancelBooking' | 'recordBookingReminder',
    (input: Input) => { readonly bookingId: string }
  >;
  /** The customer came and their phone was taken in as `ticket`. */
  readonly arrived: (bookingId: string, ticket: { id: string; number: string }) => void;
  /** The booked hour a servisan came from; null for one without a booking. */
  readonly bookedAt: (ticketId: string) => number | null;
}

export function demoBookings({
  now,
  notify,
  actorName,
}: {
  readonly now: number;
  readonly notify: () => void;
  readonly actorName: () => string;
}): DemoBookings {
  let rows = seedBookings(now);
  let made = 0;
  const find = (bookingId: string): BookingRow => {
    const found = rows.find((row) => row.id === bookingId);
    if (found === undefined)
      throw Object.assign(new Error('not found'), { code: 'ENTITY_NOT_FOUND' });
    return found;
  };
  const patch = (bookingId: string, changed: Partial<BookingRow>): { bookingId: string } => {
    rows = rows.map((row) => (row.id === bookingId ? { ...row, ...changed } : row));
    notify();
    return { bookingId };
  };
  const requireStep = (step: BookingStep, booking: BookingRow): void => {
    const refusal = bookingStepRefusal(step, booking);
    if (refusal !== null) throw REPAIR_REFUSALS.refuse(refusal);
  };
  const requireSlot = (at: number): void => {
    const refusal = slotRefusal(at, now);
    if (refusal !== null) throw REPAIR_REFUSALS.refuse(refusal);
  };
  const details = (input: Input) => {
    const device = input['device'] as { brand: string; model: string };
    return {
      customerName: String(input['customerName']),
      customerPhone: (input['customerPhone'] as string | null) ?? null,
      deviceBrand: device.brand,
      deviceModel: device.model,
      repairTypes: input['repairTypes'] as BookingRow['repairTypes'],
      problem: String(input['problem']),
      at: Number(input['at']),
    };
  };
  const inOrder = (): BookingRow[] => [...rows].sort((a, b) => a.at - b.at || a.madeAt - b.madeAt);
  return {
    queries: {
      listBookings: (input) =>
        Promise.resolve({
          rows: inOrder().filter((row) => row.at >= Number(input['from'])),
          nextCursor: null,
        }),
      getBooking: (input) =>
        Promise.resolve({ rows: [find(String(input['bookingId']))], nextCursor: null }),
    },
    commands: {
      makeBooking: (input) => {
        const booking = details(input);
        requireSlot(booking.at);
        made += 1;
        const id = `b-new-${String(made)}`;
        rows = [...rows, { ...OPEN, ...booking, id, madeAt: now, madeByName: actorName() }];
        notify();
        return { bookingId: id };
      },
      changeBooking: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('change', booking);
        const changed = details(input);
        if (changed.at !== booking.at) requireSlot(changed.at);
        return patch(booking.id, {
          ...changed,
          ...(changed.at === booking.at ? {} : { remindedAt: null, remindedByName: null }),
        });
      },
      cancelBooking: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('cancel', booking);
        return patch(booking.id, { cancelledAt: now, cancelledByName: actorName() });
      },
      recordBookingReminder: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('remind', booking);
        return patch(booking.id, { remindedAt: now, remindedByName: actorName() });
      },
    },
    arrived: (bookingId, ticket) => {
      requireStep('arrive', find(bookingId));
      patch(bookingId, { arrivedAt: now, ticketId: ticket.id, ticketNumber: ticket.number });
    },
    bookedAt: (ticketId) => rows.find((row) => row.ticketId === ticketId)?.at ?? null,
  };
}

const OPEN = {
  remindedAt: null,
  remindedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  arrivedAt: null,
  ticketId: null,
  ticketNumber: null,
} as const;

function seedBookings(now: number): BookingRow[] {
  const today = storeDayBounds(now).start;
  const at = (days: number, hour: number): number => today + days * DAY_MS + hour * HOUR_MS;
  const screen = { item: 'screen', label: null };
  const battery = { item: 'battery', label: null };
  const chargingPort = { item: 'chargingPort', label: null };
  const seed = (
    id: string,
    when: number,
    who: readonly [name: string, phone: string | null],
    device: readonly [brand: string, model: string],
    repairTypes: BookingRow['repairTypes'],
    problem: string,
    more: Partial<BookingRow> = {},
  ): BookingRow => ({
    ...OPEN,
    id,
    at: when,
    customerName: who[0],
    customerPhone: who[1],
    deviceBrand: device[0],
    deviceModel: device[1],
    repairTypes,
    problem,
    madeAt: Math.min(when, now) - 26 * HOUR_MS,
    madeByName: 'Siti Rahayu',
    ...more,
  });
  return [
    seed(
      'b-1',
      at(0, 14),
      ['Yohana Wenda', '+6281344556601'],
      ['Samsung', 'Galaxy A14'],
      [screen],
      'Layar retak, sentuhan tidak jalan',
      { remindedAt: now - 20 * HOUR_MS, remindedByName: 'Siti Rahayu' },
    ),
    seed(
      'b-2',
      at(0, 16),
      ['Markus Kogoya', '+6282198765502'],
      ['Xiaomi', 'Redmi Note 12'],
      [battery, chargingPort],
      'Baterai cepat habis dan sulit dicas',
    ),
    seed(
      'b-3',
      at(1, 10),
      ['Nurhayati Saleh', '+6281248123403'],
      ['OPPO', 'A57'],
      [],
      'HP mati sendiri saat dipakai',
    ),
    seed('b-4', at(1, 10), ['Agus Setiawan', null], ['vivo', 'Y22'], [screen], 'Layar bergaris'),
    seed(
      'b-5',
      at(3, 9),
      ['Dorkas Mambrasar', '+6285244110905'],
      ['Apple', 'iPhone 11'],
      [battery],
      'Kesehatan baterai tinggal 71%',
    ),
    seed(
      'b-6',
      at(-1, 15),
      ['Bernadus Yikwa', '+6281398001206'],
      ['Infinix', 'Hot 30'],
      [chargingPort],
      'Tidak bisa dicas',
    ),
    seed(
      'b-7',
      at(-2, 11),
      ['Lina Karubaba', '+6282334455607'],
      ['Samsung', 'Galaxy A05'],
      [screen],
      'Layar pecah',
      { cancelledAt: at(-3, 16), cancelledByName: 'Siti Rahayu', madeAt: at(-4, 10) },
    ),
  ];
}
