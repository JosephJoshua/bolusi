// The demo shop's bookings ("Janji"): who asked on the store's page, who still comes today and the next days, who did not come,
// and what became of others. Its steps are refused by the bookings' own machine, as the rules do.
import { DomainError } from '@bolusi/core';
import { storeDayBounds, type StoreHours } from '@bolusi/schemas';

import {
  HOUR_MS,
  bookingExpected,
  bookingStatus,
  bookingStepRefusal,
  slotRefusal,
  type BookingStep,
} from './booking-machine.js';
import type { WaitingBooking } from './booking-part.js';
import type { BookingRow } from './bookings.queries.js';
import { REPAIR_REFUSALS } from './rules.js';
import { openForHour } from './store-hours.js';

const DAY_MS = 24 * HOUR_MS;

type Input = Record<string, unknown>;

export interface DemoBookings {
  readonly queries: Record<
    'listBookings' | 'getBooking' | 'bookingLink',
    (input: Input) => Promise<unknown>
  >;
  readonly commands: Record<
    | 'makeBooking'
    | 'changeBooking'
    | 'cancelBooking'
    | 'recordBookingReminder'
    | 'confirmBooking'
    | 'proposeBookingTime'
    | 'setBookingPart',
    (input: Input) => { readonly bookingId: string }
  > & { readonly setBookingLink: (input: Input) => { readonly code: string | null } };
  /** The customer came and their phone was taken in as `ticket`. */
  readonly arrived: (bookingId: string, ticket: { id: string; number: string }) => void;
  /** Those still to come whose repair needs a part, the next to come first. */
  readonly needingParts: () => WaitingBooking[];
  /** The booked hour a servisan came from; null for one without a booking. */
  readonly bookedAt: (ticketId: string) => number | null;
}

export function demoBookings({
  now,
  hours,
  notify,
  actorName,
  neededPart,
  isPart,
}: {
  readonly now: number;
  /** When the store is open. */
  readonly hours: () => StoreHours;
  readonly notify: () => void;
  readonly actorName: () => string;
  /** The part Markus's booking needs, which the demo shelf has run out of. */
  readonly neededPart: BookingRow['part'];
  /** Whether the store keeps this part, still on its list. */
  readonly isPart: (itemId: string) => boolean;
}): DemoBookings {
  let rows = seedBookings(now, neededPart);
  let made = 0;
  let link: string | null = 'K7M2Q9XA4BRS';
  const find = (bookingId: string): BookingRow => {
    const found = rows.find((row) => row.id === bookingId);
    if (found === undefined) {
      throw REPAIR_REFUSALS.refuse('bookingNotFound', { code: 'ENTITY_NOT_FOUND' });
    }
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
    if (!openForHour(hours(), at)) throw REPAIR_REFUSALS.refuseOnDevice('bookingClosed');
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
          rows: inOrder().filter(
            (row) => row.at >= Number(input['from']) || bookingStatus(row, now) === 'requested',
          ),
          nextCursor: null,
        }),
      getBooking: (input) => {
        const found = rows.find((row) => row.id === input['bookingId']);
        return found === undefined
          ? Promise.reject(new DomainError('ENTITY_NOT_FOUND'))
          : Promise.resolve({ rows: [found], nextCursor: null });
      },
      bookingLink: () =>
        Promise.resolve({ rows: link === null ? [] : [{ code: link }], nextCursor: null }),
    },
    commands: {
      setBookingLink: ({ on }) => {
        // A new code each time, as the app's is.
        link = on !== true ? null : link === 'K7M2Q9XA4BRS' ? 'P3TW8ZC6HN5D' : 'K7M2Q9XA4BRS';
        notify();
        return { code: link };
      },
      confirmBooking: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('confirm', booking);
        const at = Number(input['at']);
        requireSlot(at);
        return patch(booking.id, { at, confirmedAt: now, confirmedByName: actorName() });
      },
      proposeBookingTime: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('propose', booking);
        const at = Number(input['at']);
        requireSlot(at);
        return patch(booking.id, { at, proposedAt: now, proposedByName: actorName() });
      },
      setBookingPart: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep('part', booking);
        const part = input['part'] as BookingRow['part'];
        if (part !== null && !isPart(part.itemId)) {
          throw REPAIR_REFUSALS.refuse('pricePartNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        return patch(booking.id, { part });
      },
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
          // The part was picked for the phone it named before.
          ...(changed.deviceBrand === booking.deviceBrand &&
          changed.deviceModel === booking.deviceModel
            ? {}
            : { part: null }),
        });
      },
      cancelBooking: (input) => {
        const booking = find(String(input['bookingId']));
        requireStep(input['declines'] === true ? 'decline' : 'cancel', booking);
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
    needingParts: () =>
      inOrder().flatMap((row) =>
        row.part === null || !bookingExpected(row, now)
          ? []
          : [{ bookingId: row.id, itemId: row.part.itemId, at: row.at }],
      ),
    bookedAt: (ticketId) => rows.find((row) => row.ticketId === ticketId)?.at ?? null,
  };
}

const OPEN = {
  requestedAt: null,
  requestedSlotAt: null,
  proposedAt: null,
  proposedByName: null,
  confirmedAt: null,
  confirmedByName: null,
  remindedAt: null,
  remindedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  arrivedAt: null,
  part: null,
  ticketId: null,
  ticketNumber: null,
} as const;

function seedBookings(now: number, neededPart: BookingRow['part']): BookingRow[] {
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
  /** Asked for on the store's page, so nobody at the counter wrote it down. */
  const asked = (minutes: number, slot: number): Partial<BookingRow> => ({
    madeByName: null,
    madeAt: now - minutes * 60_000,
    requestedAt: now - minutes * 60_000,
    requestedSlotAt: slot,
  });
  return [
    seed(
      'b-8',
      at(1, 13),
      ['Ruth Wanimbo', '+6281355512308'],
      ['Samsung', 'Galaxy A15'],
      [],
      'Layar hitam setelah jatuh, tetapi masih bunyi',
      asked(12, at(1, 13)),
    ),
    seed(
      'b-9',
      at(2, 9),
      ['Hendra Gunawan', '+6282144478809'],
      ['Xiaomi', 'Redmi 13C'],
      [],
      'Tidak bisa dicas',
      { ...asked(190, at(1, 16)), proposedAt: now - 40 * 60_000, proposedByName: 'Siti Rahayu' },
    ),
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
      { part: neededPart },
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
      // Has had a servisan here (demo.tsx), so it shows on her customer page too.
      ['Ester Mandowen', '+6282133445566'],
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
