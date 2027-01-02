// What a store's booking page asks a customer, and how it says it (product-scope.md, "Bookings and
// the technician queue"): which phone, what is wrong, when they would like to come, and who they
// are, one question at a time. Platform-free and in the current language, so the page only lays it
// out. The web page loads this entry and not the whole module.
import { formatShortDate, formatTime } from '@bolusi/i18n';
import {
  MAX_BOOKING_PROBLEM,
  PUBLIC_BOOKING_DAYS,
  storeDayBounds,
  type BookingRequestRefusal,
  type PublicBookingPage,
  type PublicBookingRequest,
  type StoreHours,
} from '@bolusi/schemas';

import { storeWhatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { HOUR_MS, pageHours } from './booking-machine.js';
import { weekdayName } from './booking-message.js';
import { normalizePhone, phoneInvalid } from './contact.js';
import { tn } from './i18n.js';

export { registerRepairCatalog, tn } from './i18n.js';

export const BOOKING_PAGE_STEPS = ['device', 'problem', 'when', 'who'] as const;
export type BookingPageStep = (typeof BOOKING_PAGE_STEPS)[number];

/** The brands customers here bring most; any other is typed. */
export const PAGE_BRANDS = [
  'Samsung',
  'Xiaomi',
  'OPPO',
  'vivo',
  'realme',
  'Infinix',
  'iPhone',
] as const;

/** A model of the picked brand as an example, so the customer sees what is asked. */
export function modelExample(brand: BookingPageDraft['brand']): string {
  const examples = {
    Samsung: 'Galaxy A14',
    Xiaomi: 'Redmi 13C',
    OPPO: 'A57',
    vivo: 'Y22',
    realme: 'C55',
    Infinix: 'Hot 30',
    iPhone: 'iPhone 11',
  } as const;
  return brand === null || brand === 'other' ? 'Galaxy A14' : examples[brand];
}

/** What is wrong, as a customer sees it; several may be true at once. */
export const PAGE_PROBLEMS = [
  'screen',
  'battery',
  'charging',
  'dead',
  'camera',
  'sound',
  'water',
  'other',
] as const;
export type PageProblem = (typeof PAGE_PROBLEMS)[number];

export function pageProblemLabel(problem: PageProblem): string {
  return tn(`repair.bookingPage.problem.${problem}`);
}

export interface BookingPageDraft {
  /** One of `PAGE_BRANDS`, "other" to type one, or null while not picked. */
  readonly brand: (typeof PAGE_BRANDS)[number] | 'other' | null;
  readonly otherBrand: string;
  readonly model: string;
  readonly problems: readonly PageProblem[];
  readonly note: string;
  /** The day picked, as its start; the first with hours left until then. */
  readonly day: number | null;
  readonly at: number | null;
  readonly name: string;
  readonly phone: string;
}

export const EMPTY_BOOKING_PAGE: BookingPageDraft = {
  brand: null,
  otherBrand: '',
  model: '',
  problems: [],
  note: '',
  day: null,
  at: null,
  name: '',
  phone: '',
};

export type BookingPageField =
  'brand' | 'otherBrand' | 'model' | 'problems' | 'note' | 'at' | 'name' | 'phone';

/** What `step` still needs, by field, each in the words to show there. */
export function bookingPageProblems(
  draft: BookingPageDraft,
  step: BookingPageStep,
): Partial<Record<BookingPageField, string>> {
  const missing = (field: BookingPageField, absent: boolean) =>
    absent ? { [field]: tn(`repair.bookingPage.missing.${field}`) } : {};
  switch (step) {
    case 'device':
      return {
        ...missing('brand', draft.brand === null),
        ...missing('otherBrand', draft.brand === 'other' && draft.otherBrand.trim() === ''),
        ...missing('model', draft.model.trim() === ''),
      };
    case 'problem':
      return {
        ...missing('problems', draft.problems.length === 0),
        ...missing('note', draft.problems.includes('other') && draft.note.trim() === ''),
      };
    case 'when':
      return missing('at', draft.at === null);
    case 'who':
      return {
        ...missing('name', draft.name.trim() === ''),
        ...missing('phone', normalizePhone(draft.phone) === null || phoneInvalid(draft.phone)),
      };
  }
}

export interface BookingPageDay {
  readonly start: number;
  /** "Hari ini", "Besok", or the weekday. */
  readonly name: string;
  /** "22 Des". */
  readonly date: string;
  readonly hours: readonly { readonly at: number; readonly label: string }[];
}

/** The days a customer may ask for that still have hours. */
export function bookingPageDays(now: number, hours: StoreHours): BookingPageDay[] {
  const today = storeDayBounds(now).start;
  return Array.from({ length: PUBLIC_BOOKING_DAYS }, (_, index) => {
    const start = today + index * 24 * HOUR_MS;
    return {
      start,
      name:
        index === 0
          ? tn('repair.bookingPage.today')
          : index === 1
            ? tn('repair.bookingPage.tomorrow')
            : weekdayName(start),
      date: formatShortDate(start, start),
      hours: pageHours(start, now, hours).map((at) => ({ at, label: formatTime(at) })),
    };
  }).filter((day) => day.hours.length > 0);
}

/** "Selasa, 22 Des jam 10.00": at most weeks ahead, so the year goes without saying. */
export function bookingPageTime(at: number): string {
  return tn('repair.booking.dayTime', {
    day: `${weekdayName(at)}, ${formatShortDate(at, at)}`,
    time: formatTime(at),
  });
}

/** What is sent, once every step has what it needs; null before. */
export function bookingPageRequest(
  draft: BookingPageDraft,
): Omit<PublicBookingRequest, 'key'> | null {
  if (BOOKING_PAGE_STEPS.some((step) => Object.keys(bookingPageProblems(draft, step)).length > 0)) {
    return null;
  }
  // "Lainnya" says nothing itself: what they wrote does.
  const picked = draft.problems.filter((problem) => problem !== 'other').map(pageProblemLabel);
  return {
    name: draft.name.trim(),
    phone: draft.phone.trim(),
    brand:
      draft.brand === 'other'
        ? draft.otherBrand.trim()
        : draft.brand === 'iPhone'
          ? 'Apple'
          : draft.brand!,
    model:
      draft.brand === 'iPhone' && !/iphone|ipad/i.test(draft.model)
        ? `iPhone ${draft.model.trim()}`
        : draft.model.trim(),
    problem: [...(picked.length === 0 ? [] : [picked.join(', ')]), draft.note.trim()]
      .filter((part) => part !== '')
      .join('. ')
      .slice(0, MAX_BOOKING_PROBLEM),
    at: draft.at!,
  };
}

/** Where a refused request goes back to, and why. */
export function bookingPageRefusal(reason: BookingRequestRefusal): {
  readonly step: BookingPageStep;
  readonly message: string;
} {
  return {
    step: reason === 'timePassed' ? 'when' : 'who',
    message: tn(`repair.bookingPage.refused.${reason}`),
  };
}

/** Chat with the store on WhatsApp; null without a usable number. */
export function bookingStoreChatUrl(store: PublicBookingPage['store']): string | null {
  const number = storeWhatsAppNumber(store.phone);
  return number === null ? null : whatsAppUrl(number, tn('repair.bookingPage.chatMessage'));
}
