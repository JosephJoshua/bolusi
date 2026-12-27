// What the store already knows of whoever hands a phone in, the same on the phone and the PC: a
// customer registered under the very name typed, a booking still open under their number, and the
// phone itself, still in the store under another servisan or here before.
import { formatDay, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';
import { useRef, useState } from 'react';

import { useSettledValue } from '../screen-kit/settled.js';

import { bookingTimeInText, useCustomerBookings, type ListedBooking } from './bookings-view.js';
import type { BookingRow } from './bookings.queries.js';
import { imeiInvalid, normalizeImei, recordedAs, sameName } from './contact.js';
import { PHONE_VISITS_MAX, samePhone } from './customer-repairs.js';
import { bookingIntakeDraft, type IntakeDraft } from './flows.js';
import { tn } from './i18n.js';
import type { IntakeOptionLists } from './intake-options.js';
import type { CustomerRow, TicketSummaryRow } from './queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

// ── the same phone ───────────────────────────────────────────────────────────────────────────

/** The servisan this phone is still in the store under, of those a search for its IMEI found. */
export function stillHere<
  T extends Pick<TicketSummaryRow, 'id' | 'deviceImei' | 'location' | 'ticketNumber' | 'createdAt'>,
>(found: readonly T[], imei: string, ticketId: string | undefined): T | null {
  return samePhone(found, imei, ticketId).find((row) => row.location === 'in_store') ?? null;
}

export interface KnownPhone {
  readonly ticketId: string;
  /** A warning while the phone is in the store already; else only for the counter to know. */
  readonly tone: 'warning' | 'info';
  /** "HP ini masih di toko: SQ5-0001", or "HP ini pernah masuk toko: 3 Okt 2026 · SQ5-0001". */
  readonly message: string;
}

/**
 * What the store knows of the phone being taken in, by its IMEI: that it is in the store already,
 * or the last time it was here. A claim is of an earlier servisan as it is, so only the first.
 */
export function useKnownPhone(draft: IntakeDraft): KnownPhone | null {
  const typed = draft.claimOf?.imei || draft.device.imei;
  const imei = imeiInvalid(typed) ? null : normalizeImei(typed);
  const { ticketId } = draft;
  const read = useRepairQuery(
    async (rt) =>
      imei === null
        ? []
        : samePhone(
            (await rt.query('searchTickets', { text: imei, limit: PHONE_VISITS_MAX })).rows,
            imei,
            ticketId,
          ),
    `knownPhone:${imei ?? ''}:${ticketId ?? ''}`,
  );
  if (imei === null || read.status !== 'ready') return null;
  return knownPhone(read.data, imei, ticketId, draft.claimOf !== null);
}

export function knownPhone(
  found: readonly TicketSummaryRow[],
  imei: string,
  ticketId: string | undefined,
  claim: boolean,
): KnownPhone | null {
  const here = stillHere(found, imei, ticketId);
  if (here !== null)
    return {
      ticketId: here.id,
      tone: 'warning',
      message: tn('repair.device.stillHere', { number: here.ticketNumber }),
    };
  const [last] = samePhone(found, imei, ticketId);
  if (last === undefined || claim) return null;
  return {
    ticketId: last.id,
    tone: 'info',
    message: tn('repair.device.beenHere', {
      last: joinFactsWhole([formatDay(last.createdAt), keepCodeWhole(last.ticketNumber)]),
    }),
  };
}

// ── their booking ────────────────────────────────────────────────────────────────────────────

/**
 * The intake with a booking's data where nothing was typed yet, and the booking it came for: what
 * the counter wrote with the customer in front of them stands.
 */
export function withBooking(
  draft: IntakeDraft,
  booking: BookingRow,
  options: Pick<IntakeOptionLists, 'repairTypes'> | null,
): IntakeDraft {
  const booked = bookingIntakeDraft(booking, options);
  const { customer, device } = draft;
  const phoneTyped = device.brand.trim() !== '' || device.model.trim() !== '';
  return {
    ...draft,
    customer:
      customer.kind === 'new' && customer.name.trim() === ''
        ? { ...customer, name: booking.customerName }
        : customer,
    device: phoneTyped
      ? device
      : { ...device, brand: booked.device.brand, model: booked.device.model },
    complaint: draft.complaint.trim() === '' ? booked.complaint : draft.complaint,
    repairTypes: draft.repairTypes.length === 0 ? booked.repairTypes : draft.repairTypes,
    bookingId: booking.id,
  };
}

/**
 * "Bukan janji ini": the intake without the booking, and without the phone, complaint and repairs it
 * filled in. What the counter changed since stands, and so does the customer, who is in sight.
 */
export function withoutBooking(
  draft: IntakeDraft,
  booking: BookingRow,
  options: Pick<IntakeOptionLists, 'repairTypes'> | null,
): IntakeDraft {
  const booked = bookingIntakeDraft(booking, options);
  const { device } = draft;
  const samePhone = device.brand === booked.device.brand && device.model === booked.device.model;
  const sameTypes =
    draft.repairTypes.length === booked.repairTypes.length &&
    draft.repairTypes.every((type) => booked.repairTypes.includes(type));
  return {
    ...draft,
    device: samePhone ? { ...device, brand: '', model: '' } : device,
    complaint: draft.complaint === booked.complaint ? '' : draft.complaint,
    repairTypes: sameTypes ? [] : draft.repairTypes,
    bookingId: null,
  };
}

/** Takes the booking off the intake (`withoutBooking`). */
export function useDropBooking(
  draft: IntakeDraft,
  setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void,
  options: Pick<IntakeOptionLists, 'repairTypes'>,
): () => void {
  const runtime = useRepairRuntime();
  const { bookingId } = draft;
  return () => {
    if (bookingId === null) return;
    void Promise.resolve()
      .then(() => runtime.query('getBooking', { bookingId }))
      .then(({ rows }) => rows[0] ?? null)
      // A booking that cannot be read still comes off.
      .catch(() => null)
      .then((booking) =>
        setDraft((current) =>
          current.bookingId !== bookingId
            ? current
            : booking === null
              ? { ...current, bookingId: null }
              : withoutBooking(current, booking, options),
        ),
      );
  };
}

export interface KnownBooking {
  readonly id: string;
  /** "Janji Maria: Samsung Galaxy A14, besok jam 10.00". */
  readonly message: string;
  /** Fills the intake in from it. */
  readonly use: () => void;
}

/** The bookings still open under the customer's number, until one is used for this intake. */
export function useKnownBookings(
  draft: IntakeDraft,
  setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void,
  options: Pick<IntakeOptionLists, 'repairTypes'>,
  now: () => number,
): readonly KnownBooking[] {
  const { phone } = draft.customer;
  const found = useCustomerBookings(phone === null ? NO_RECORDS : [{ phone }], now);
  if (draft.bookingId !== null || draft.claimOf !== null || draft.storeJob !== null) return [];
  return found.map((booking: ListedBooking) => ({
    id: booking.id,
    message: tn('repair.booking.known', {
      name: booking.customerName,
      device: booking.device,
      time: bookingTimeInText(booking.at, now()),
    }),
    use: () => setDraft((current) => withBooking(current, booking, options)),
  }));
}

const NO_RECORDS = [] as const;

// ── the same customer ────────────────────────────────────────────────────────────────────────

/**
 * The customers registered under the very name typed. One with the same number too is left out:
 * saving takes that one by itself (`openTicket`).
 */
export function sameNamed<T extends Pick<CustomerRow, 'name' | 'phone' | 'joined'>>(
  found: readonly T[],
  typed: { readonly name: string; readonly phone: string },
): readonly T[] {
  return found.filter(
    (row) =>
      [row, ...row.joined].some((record) => sameName(record.name, typed.name)) &&
      !recordedAs(row, typed),
  );
}

export interface SameCustomerAsk {
  /** Who "Pelanggan yang sama?" is asked about; null while it is not asked. */
  readonly rows: readonly CustomerRow[] | null;
  /** New each time the question held the intake back, so it comes into sight again. */
  readonly token: object | null;
  /** Goes on with `proceed`, unless a customer of this very name is registered: then it asks. */
  readonly before: (proceed: () => void) => void;
  /** "Bukan, pelanggan baru". */
  readonly answerNew: () => void;
}

/** How many of one name are looked at. */
const SAME_NAME_MAX = 50;

/** "Pelanggan yang sama?", asked before a new customer is registered under a name already there. */
export function useSameCustomerAsk(draft: IntakeDraft): SameCustomerAsk {
  const runtime = useRepairRuntime();
  const typed = draft.customer.kind === 'new' ? draft.customer : null;
  const key = typed === null ? null : typed.name.trim();
  const current = useRef(key);
  current.current = key;
  const answered = useRef<string | null>(null);
  const [asked, setAsked] = useState<{
    readonly key: string;
    readonly rows: readonly CustomerRow[];
  } | null>(null);
  const before = (proceed: () => void): void => {
    if (typed === null || key === null || answered.current === key) {
      proceed();
      return;
    }
    void Promise.resolve()
      .then(() =>
        runtime.query('searchCustomers', { text: typed.name.trim(), limit: SAME_NAME_MAX }),
      )
      .then(({ rows }) => sameNamed(rows, typed))
      // A list that cannot be read never holds an intake back.
      .catch((): readonly CustomerRow[] => [])
      .then((rows) => {
        // Typed on meanwhile: the next press asks about what stands then.
        if (current.current !== key) return;
        if (rows.length === 0) proceed();
        else setAsked({ key, rows });
      });
  };
  const shown = asked !== null && asked.key === key ? asked : null;
  return {
    rows: shown?.rows ?? null,
    token: shown,
    before,
    answerNew: () => {
      answered.current = key;
      setAsked(null);
    },
  };
}

/** The registered customers offered as a new one is typed, once the typing settles. */
export function useOfferedCustomers(
  draft: IntakeDraft,
  leftOut: string | undefined,
): readonly CustomerRow[] {
  const { customer } = draft;
  const typed = customer.kind === 'new' ? [customer.name, customer.phone].join(' ').trim() : '';
  // Matched once the counter pauses typing, not on every key; a cleared name clears them at once.
  const settled = useSettledValue(typed);
  const text = typed.length < 2 ? '' : settled;
  const matches = useRepairQuery(
    async (rt) =>
      text.length < 2 ? [] : (await rt.query('searchCustomers', { text, limit: 5 })).rows,
    `customers:${text}`,
  );
  return matches.status === 'ready' ? matches.data.filter((row) => row.id !== leftOut) : [];
}
