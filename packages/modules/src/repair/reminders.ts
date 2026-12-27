// Reminding customers (owner decision, 2026-11-28, product-scope.md "Reminders and a customer's
// past repairs"): a phone waiting to be collected is due a reminder some whole days after it was
// ready, and a phone that went home repaired can be followed by a review ask. The counter opens
// WhatsApp and presses send, and that tap is recorded; a store that turned on "WhatsApp otomatis"
// has the server send the pickup reminders instead (auto-messages.ts).
//
// Days are the store's days, counted on the store's clock (WIT) whatever the device's zone, so a phone ready at
// 21:00 is due on the morning three days later, not at 21:00. Platform-free: the phone, the PC
// and the queries share it.
import { STORE_UTC_OFFSET_MS } from '@bolusi/schemas';

import {
  DEFAULT_PICKUP_REMINDER_DAYS,
  DEFAULT_REVIEW_DAYS,
  MAX_PICKUP_REMINDERS,
  MAX_REVIEW_DAYS,
  MAX_REVIEW_LINK,
  MAX_UNCOLLECTED_DAYS,
  MIN_UNCOLLECTED_DAYS,
  REPAIR_OP,
} from './constants.js';

const DAY_MS = 86_400_000;

export interface ReminderSettings {
  /** Days after a phone was ready when its customer is due a reminder, rising. */
  readonly pickupDays: readonly number[];
  /** Days after pickup when a review is asked for. */
  readonly reviewDays: number;
  /** Where customers leave a review; null keeps the review ask off. */
  readonly reviewLink: string | null;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  pickupDays: DEFAULT_PICKUP_REMINDER_DAYS,
  reviewDays: DEFAULT_REVIEW_DAYS,
  reviewLink: null,
};

/** The store day `ms` falls on, as a whole number of days: equal for two times on one local day. */
export function storeDay(ms: number, offsetMs: number): number {
  return Math.floor((ms + offsetMs) / DAY_MS);
}

/** Where a board view's due list stands: today in store days, and the offset that counts them. */
export interface DayClock {
  readonly today: number;
  readonly offsetMs: number;
}

export function dayClock(now: number): DayClock {
  // The store's clock (WIT), whatever the device's own zone.
  const offsetMs = STORE_UTC_OFFSET_MS;
  return { today: storeDay(now, offsetMs), offsetMs };
}

/**
 * Whether a phone ready at `readyAt` and last reminded at `remindedAt` is due a reminder today:
 * some reminder day has come and nobody reminded the customer on or after it. A message sent the
 * day it was ready covers no reminder day. Mirrors the `pickupDue` filter of `listTickets`.
 */
export function pickupReminderDue(
  readyAt: number,
  remindedAt: number | null,
  days: readonly number[],
  clock: DayClock,
): boolean {
  const ready = storeDay(readyAt, clock.offsetMs);
  const last = remindedAt === null ? -1 : storeDay(remindedAt, clock.offsetMs);
  return days.some((day) => ready + day <= clock.today && last < ready + day);
}

/** Where a phone due a reminder stands: whole store days since it was ready, and which reminder is due. */
export interface ReminderStep {
  readonly waited: number;
  /** 1 for the first reminder day, 2 for the second…; 0 before the first. */
  readonly nth: number;
}

export function reminderStep(
  readyAt: number,
  days: readonly number[],
  clock: DayClock,
): ReminderStep {
  const waited = clock.today - storeDay(readyAt, clock.offsetMs);
  return { waited, nth: days.filter((day) => day <= waited).length };
}

/** One reminder in a servisan's history. */
interface ReminderEvent {
  readonly kind: string;
  readonly at: number;
  readonly actorName: string | null;
  readonly detail?: Readonly<Record<string, unknown>> | undefined;
}

export interface ReminderSummary {
  readonly count: number;
  readonly lastAt: number;
  readonly lastBy: string | null;
  /** The latest was the store's automatic message, by no one. */
  readonly automatic: boolean;
}

/**
 * How often the customer was reminded since the phone was last ready, and the latest one; null
 * when never. Read from the servisan's history, which keeps every reminder.
 */
export function reminderSummary(
  events: readonly ReminderEvent[],
  readyAt: number | null,
): ReminderSummary | null {
  if (readyAt === null) return null;
  const reminders = events.filter(
    (event) => event.kind === REPAIR_OP.pickupReminded && event.at >= readyAt,
  );
  const last = reminders.at(-1);
  return last === undefined
    ? null
    : {
        count: reminders.length,
        lastAt: last.at,
        lastBy: last.actorName,
        automatic: last.detail?.['automatic'] === true,
      };
}

/** Whether the customer was already asked for a review on this servisan. */
export function reviewAsked(events: readonly Pick<ReminderEvent, 'kind'>[]): boolean {
  return events.some((event) => event.kind === REPAIR_OP.reviewAsked);
}

// ── the settings form ─────────────────────────────────────────────────────────────────────────

/** What the owner typed: one box per reminder, the review days and the link. */
export interface ReminderDraft {
  readonly pickupDays: readonly string[];
  readonly reviewDays: string;
  readonly reviewLink: string;
}

export type ReminderDraftProblem =
  | { readonly field: 'pickupDays'; readonly index: number; readonly issue: 'range' | 'order' }
  | { readonly field: 'reviewDays'; readonly issue: 'range' }
  | { readonly field: 'reviewLink'; readonly issue: 'link' };

export function reminderDraft(settings: ReminderSettings): ReminderDraft {
  return {
    pickupDays: Array.from({ length: MAX_PICKUP_REMINDERS }, (_, i) =>
      settings.pickupDays[i] === undefined ? '' : String(settings.pickupDays[i]),
    ),
    reviewDays: String(settings.reviewDays),
    reviewLink: settings.reviewLink ?? '',
  };
}

const DIGITS = /^\d+$/;

/** A web address customers open: https only, so the message never carries anything else. */
export function reviewLinkProblem(link: string): boolean {
  return link.length > MAX_REVIEW_LINK || !/^https:\/\/[^\s]+$/.test(link);
}

/** An address copied without its start, such as "g.page/toko", gets the https:// it stands for. */
function wholeLink(typed: string): string {
  return /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(typed) ? `https://${typed}` : typed;
}

/**
 * The settings a draft saves, or what is wrong with it. An empty reminder box drops that reminder;
 * the rest must rise. An empty link turns the review ask off.
 */
export function parseReminderDraft(
  draft: ReminderDraft,
): { readonly settings: ReminderSettings } | { readonly problem: ReminderDraftProblem } {
  const pickupDays: number[] = [];
  for (const [index, text] of draft.pickupDays.entries()) {
    const typed = text.trim();
    if (typed === '') continue;
    const day = DIGITS.test(typed) ? Number(typed) : NaN;
    if (!(day >= MIN_UNCOLLECTED_DAYS && day <= MAX_UNCOLLECTED_DAYS)) {
      return { problem: { field: 'pickupDays', index, issue: 'range' } };
    }
    if (pickupDays.length > 0 && day <= pickupDays.at(-1)!) {
      return { problem: { field: 'pickupDays', index, issue: 'order' } };
    }
    pickupDays.push(day);
  }
  const reviewText = draft.reviewDays.trim();
  const reviewDays = DIGITS.test(reviewText) ? Number(reviewText) : NaN;
  if (!(reviewDays >= 1 && reviewDays <= MAX_REVIEW_DAYS)) {
    return { problem: { field: 'reviewDays', issue: 'range' } };
  }
  const link = wholeLink(draft.reviewLink.trim());
  if (link !== '' && reviewLinkProblem(link)) {
    return { problem: { field: 'reviewLink', issue: 'link' } };
  }
  return { settings: { pickupDays, reviewDays, reviewLink: link === '' ? null : link } };
}

export function sameReminderDraft(a: ReminderDraft, b: ReminderDraft): boolean {
  return (
    a.reviewDays === b.reviewDays &&
    a.reviewLink === b.reviewLink &&
    a.pickupDays.length === b.pickupDays.length &&
    a.pickupDays.every((day, i) => day === b.pickupDays[i])
  );
}

export function sameReminderSettings(a: ReminderSettings, b: ReminderSettings): boolean {
  return (
    a.reviewDays === b.reviewDays &&
    a.reviewLink === b.reviewLink &&
    a.pickupDays.length === b.pickupDays.length &&
    a.pickupDays.every((day, i) => day === b.pickupDays[i])
  );
}
