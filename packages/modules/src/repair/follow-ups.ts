// Follow-ups after pickup (owner decision 2026-12-16, product-scope.md "Reminders and a customer's
// past repairs"): a customer whose repair's warranty ends in a few days is told so, and a few
// months after pickup the store asks how the phone is doing. Listed in Pelanggan ("Perlu
// dihubungi"); nothing is sent by the app: the counter opens WhatsApp and presses send, and that tap
// is recorded, so the servisan leaves the list.
//
// Only repaired phones that went home, never a warranty claim nor one claimed on since, and only for a customer with a
// number WhatsApp takes. One not sent within REVIEW_WINDOW_DAYS of falling due is let go.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';

import {
  CHECK_IN_DAYS,
  REPAIR_OP,
  REPAIR_PERMISSION,
  REVIEW_WINDOW_DAYS,
  WARRANTY_NOTICE_DAYS,
} from './constants.js';
import { greetingName } from './greeting.js';
import { tn } from './i18n.js';
import { MAX_WARRANTY_DAYS, warrantyUntil, type RecordedRepairType } from './intake-options.js';
import { claimedOn } from './queries.js';
import { dayClock, storeDay } from './reminders.js';
import type { RepairDatabase } from './schema.js';
import { customerContacts, reachableSql } from '../shared/same-customer.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { paperDate } from '../screen-kit/paper-dates.js';

const DAY_MS = 86_400_000;

export type FollowUpKind = 'warranty' | 'checkIn';

/** The op each follow-up's tap records. */
export const FOLLOW_UP_OP = {
  warranty: REPAIR_OP.warrantyReminded,
  checkIn: REPAIR_OP.checkInAsked,
} as const satisfies Record<FollowUpKind, string>;

export interface FollowUpRow {
  readonly ticketId: string;
  readonly kind: FollowUpKind;
  readonly customerId: string;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly ticketNumber: string;
  /** "Samsung Galaxy A14". */
  readonly device: string;
  readonly returnedAt: number;
  /** When the warranty ends (a `warranty` follow-up), else null. */
  readonly warrantyEnds: number | null;
}

/** Whether a follow-up is due today: from its day, for REVIEW_WINDOW_DAYS store days. */
export function followUpDue(
  kind: FollowUpKind,
  ticket: { readonly returnedAt: number; readonly warrantyEnds: number | null },
  now: number,
): boolean {
  const { today, offsetMs } = dayClock(now);
  const from =
    kind === 'warranty'
      ? ticket.warrantyEnds === null || ticket.warrantyEnds <= now
        ? null
        : storeDay(ticket.warrantyEnds, offsetMs) - WARRANTY_NOTICE_DAYS
      : storeDay(ticket.returnedAt, offsetMs) + CHECK_IN_DAYS;
  return from !== null && from <= today && today < from + REVIEW_WINDOW_DAYS;
}

export const listFollowUpsInput = z.object({ now: z.number().int().nonnegative() }).strict();

/**
 * The follow-ups due today in this store, oldest pickup first. Reads the repairs that went home
 * within the longest warranty or the check-in, then judges each on the store's day.
 */
export async function listFollowUpsHandler(
  input: z.infer<typeof listFollowUpsInput>,
  qctx: QueryContext<RepairDatabase>,
): Promise<QueryPage<FollowUpRow>> {
  const since =
    input.now - (Math.max(MAX_WARRANTY_DAYS, CHECK_IN_DAYS) + REVIEW_WINDOW_DAYS + 1) * DAY_MS;
  const tickets = await qctx.db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select([
      't.id',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
      't.returnedAt',
      't.repairTypesJson',
      'c.id as customerId',
      'c.name as customerName',
      'c.phone as customerPhone',
    ])
    .where('t.tenantId', '=', qctx.tenantId)
    .where('t.storeId', '=', qctx.storeId)
    .where('t.location', '=', 'returned')
    .where('t.outcome', '=', 'repaired')
    .where('t.claimOfTicketId', 'is', null)
    .where((eb) => eb.not(claimedOn(eb)))
    .where('t.returnedAt', '>=', since)
    .where(reachableSql('c', qctx.storeId ?? ''))
    .orderBy('t.returnedAt')
    .orderBy('t.id')
    .execute();
  if (tickets.length === 0) return { rows: [], nextCursor: null };
  const sent = new Set(
    (
      await qctx.db
        .selectFrom('repairTicketEvents')
        .select(['ticketId', 'kind'])
        .where('storeId', '=', qctx.storeId)
        .where('kind', 'in', [REPAIR_OP.warrantyReminded, REPAIR_OP.checkInAsked])
        .where('at', '>=', since)
        .execute()
    ).map((event) => `${event.ticketId}:${event.kind}`),
  );
  const contactOf = await customerContacts(qctx.db, qctx.storeId ?? '');
  const rows: FollowUpRow[] = [];
  for (const ticket of tickets) {
    const { name, phone } = contactOf({
      customerId: ticket.customerId,
      name: ticket.customerName,
      phone: ticket.customerPhone,
    });
    if (phone === null || whatsAppNumber(phone) === null || ticket.returnedAt === null) continue;
    const returnedAt = Number(ticket.returnedAt);
    const types = JSON.parse(ticket.repairTypesJson) as RecordedRepairType[];
    const ends = warrantyUntil(types, returnedAt);
    for (const kind of ['warranty', 'checkIn'] as const) {
      if (sent.has(`${ticket.id}:${FOLLOW_UP_OP[kind]}`)) continue;
      const warrantyEnds = kind === 'warranty' ? ends : null;
      if (!followUpDue(kind, { returnedAt, warrantyEnds }, input.now)) continue;
      rows.push({
        ticketId: ticket.id,
        kind,
        customerId: ticket.customerId,
        customerName: name,
        customerPhone: phone,
        ticketNumber: ticket.ticketNumber,
        device: [ticket.deviceBrand.trim(), ticket.deviceModel.trim()]
          .filter((part) => part !== '')
          .join(' '),
        returnedAt,
        warrantyEnds,
      });
    }
  }
  return { rows, nextCursor: null };
}

export const listFollowUpsQuery = {
  name: 'listFollowUps',
  // Whoever talks to customers: the people who take phones in.
  permission: REPAIR_PERMISSION.intake,
  input: listFollowUpsInput,
  handler: listFollowUpsHandler,
} as const;

/** Why the customer is due a message: "Garansi berakhir 19/12/2026" or "3 bulan setelah servis". */
export function followUpReason(
  row: Pick<FollowUpRow, 'kind' | 'warrantyEnds'>,
  now: number,
): string {
  if (row.kind !== 'warranty' || row.warrantyEnds === null) {
    return tn('repair.followUp.checkInDue', { months: Math.round(CHECK_IN_DAYS / 30) });
  }
  // Due only in its last days, so "besok" says more at the counter than the date does.
  const { today, offsetMs } = dayClock(now);
  const left = storeDay(row.warrantyEnds, offsetMs) - today;
  if (left <= 0) return tn('repair.followUp.warrantyEndsToday');
  if (left === 1) return tn('repair.followUp.warrantyEndsTomorrow');
  return tn('repair.followUp.warrantyEndsIn', { count: left });
}

/** The WhatsApp message, in the app's language like the slips; `storeName` null leaves it out. */
export function followUpMessage(row: FollowUpRow, storeName: string | null): string {
  // "Kak Yakobus", not "Kak Yakobus Mandowen": the first name is how the counter greets them.
  const name = greetingName(row.customerName);
  const values = { name, device: row.device, store: storeName ?? '' };
  const opening =
    row.kind === 'warranty'
      ? tn(storeName === null ? 'repair.followUp.warranty' : 'repair.followUp.warrantyAt', {
          ...values,
          date: paperDate(row.warrantyEnds ?? row.returnedAt),
        })
      : tn(storeName === null ? 'repair.followUp.checkIn' : 'repair.followUp.checkInAt', {
          ...values,
          months: Math.round(CHECK_IN_DAYS / 30),
        });
  return [
    opening,
    tn('repair.message.number', { number: row.ticketNumber }),
    tn(row.kind === 'warranty' ? 'repair.followUp.warrantyAsk' : 'repair.followUp.checkInAsk'),
    tn('repair.message.thanks'),
  ].join('\n');
}

/** The WhatsApp link with the message written, or null when the number cannot take one. */
export function followUpUrl(
  row: FollowUpRow,
  storeName: string | null,
  link: (number: string, text: string) => string = whatsAppUrl,
): string | null {
  const number = whatsAppNumber(row.customerPhone);
  return number === null ? null : link(number, followUpMessage(row, storeName));
}
