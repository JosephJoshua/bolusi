// Which automatic WhatsApp messages a store owes its customers right now (product-scope.md,
// "WhatsApp that sends itself"), read from the server's records. Only the server runs it; the
// templates and the sending are the server's too (apps/server/src/whatsapp/automatic.ts).
//
// A message is due only to a customer who said Ya on that servisan, whose phone is in the store and
// whose number can take WhatsApp, and only while nobody told them already:
//   price   a rise the customer can answer on the status page, two minutes after it was asked for,
//           so a slip taken back with Batalkan never reaches them
//   pickup  two hours after the phone was ready, then on the store's reminder days, until the
//           phone counts as not collected; held while the latest Cek HP did not find the phone, and
//           on a day the store is closed
//
// `occasion` names the moment a message is for, so the server sends each one once.
import type { Kysely } from 'kysely';

import {
  customerContacts,
  type CustomerContact,
  type CustomerRecord,
} from '../shared/same-customer.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import {
  AUTO_READY_AFTER_MS,
  MAX_ASKED_LINES,
  REPAIR_OP,
  REPAIR_UNDO_GRACE_MS,
  type MessageAbout,
} from './constants.js';
import { customerAnswersPrice } from './customer-status.js';
import { REMINDED_PAST_LIMIT_MS, uncollectedBefore } from './flows.js';
import { readyToCollect, standingOf } from './machine.js';
import { notFoundCheck, storeUncollectedDays } from './queries.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  dayClock,
  pickupReminderDue,
  reminderStep,
} from './reminders.js';
import type { RepairDatabase } from './schema.js';
import { currentHours, openOn } from './store-hours.js';
import { readStoreHours } from './store-hours.queries.js';

type Db = Kysely<RepairDatabase>;

export interface DueMessage {
  readonly ticketId: string;
  readonly about: MessageAbout;
  readonly occasion: string;
  /** Country code first, digits only. */
  readonly to: string;
  readonly customerName: string;
  readonly statusCode: string;
  /** The customer heard about this phone being ready before, so this one reminds. */
  readonly reminder: boolean;
  /** A cancelled servisan's phone is taken back, not collected repaired. */
  readonly cancelled: boolean;
  /** The price changes it asks about that nobody asked about yet; none in a pickup message. */
  readonly lineIds: readonly string[];
}

/**
 * The messages due at `now`, of the whole store or of one servisan, whatever the hour: the server
 * keeps to the store's sending hours.
 */
export async function dueMessages(
  db: Db,
  store: { readonly tenantId: string; readonly storeId: string },
  now: number,
  ticketId?: string,
): Promise<DueMessage[]> {
  const { tenantId, storeId } = store;
  const agreedNow = await db
    .selectFrom('repairTicketMessages as m')
    .innerJoin('repairTickets as t', 't.id', 'm.ticketId')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select([
      't.id',
      't.outcome',
      't.location',
      't.outAt',
      't.readyAt',
      't.statusCode',
      't.claimOfTicketId',
      't.customerId',
      'c.name',
      'c.phone',
    ])
    .select((eb) => notFoundCheck(eb, storeId).as('missingSince'))
    .where('m.agreed', '=', 1)
    .where('m.tenantId', '=', tenantId)
    .where('m.storeId', '=', storeId)
    .where('t.storeId', '=', storeId)
    .where('t.location', '=', 'in_store')
    .where('t.statusCode', 'is not', null)
    .$if(ticketId !== undefined, (qb) => qb.where('t.id', '=', ticketId as string))
    .orderBy('t.id')
    .execute();
  if (agreedNow.length === 0) return [];
  const contactOf = await customerContacts(db, storeId);
  const agreed = await notStopped(db, storeId, agreedNow, contactOf);
  if (agreed.length === 0) return [];
  const ids = agreed.map((row) => row.id);
  const [waiting, reminders, settings, uncollectedDays, hours] = await Promise.all([
    db
      .selectFrom('repairQuoteLines')
      .select(['id', 'ticketId', 'amount', 'createdAt', 'askedAt'])
      .where('ticketId', 'in', ids)
      .where('storeId', '=', storeId)
      .where('status', '=', 'proposed')
      .orderBy('createdAt')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('repairTicketEvents')
      .select((eb) => ['ticketId', eb.fn.max('at').as('at')])
      .where('ticketId', 'in', ids)
      .where('storeId', '=', storeId)
      .where('kind', '=', REPAIR_OP.pickupReminded)
      .groupBy('ticketId')
      .execute(),
    db
      .selectFrom('repairStoreReminders')
      .select('pickupDaysJson')
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst(),
    storeUncollectedDays(db, store),
    readStoreHours(db, store),
  ]);
  const open = openOn(currentHours(hours), now) !== null;
  const remindedAt = new Map(reminders.map((row) => [row.ticketId, Number(row.at)]));
  const days =
    settings === undefined
      ? DEFAULT_REMINDER_SETTINGS.pickupDays
      : (JSON.parse(settings.pickupDaysJson) as number[]);
  const clock = dayClock(now);

  return agreed.flatMap((ticket): DueMessage[] => {
    const customer = contactOf(ticket);
    const to = whatsAppNumber(customer.phone);
    const { statusCode } = ticket;
    if (to === null || statusCode === null) return [];
    const cancelled = ticket.outcome === 'cancelled';
    const message = {
      ticketId: ticket.id,
      to,
      customerName: customer.name,
      statusCode,
      cancelled,
      lineIds: [],
    };
    const lines = waiting.filter((line) => line.ticketId === ticket.id);
    if (lines.length > 0 && !cancelled) {
      // The phone cannot go home before the price is settled, so nothing else is said meanwhile.
      const unasked = lines.filter(
        (line) =>
          line.askedAt === null && customerAnswersPrice(ticket, { amount: Number(line.amount) }),
      );
      const last = unasked.at(-1);
      if (last === undefined || now < Number(last.createdAt) + REPAIR_UNDO_GRACE_MS) return [];
      return [
        {
          ...message,
          about: 'price',
          occasion: `line:${last.id}`,
          reminder: false,
          lineIds: unasked.slice(-MAX_ASKED_LINES).map((line) => line.id),
        },
      ];
    }
    if (!readyToCollect(standingOf(ticket)) || ticket.readyAt === null) return [];
    // Not on its shelf at the latest check: staff look for it before the customer comes for it.
    if (ticket.missingSince !== null) return [];
    // Nobody is there to hand it over today: they are told on the next open day.
    if (!open) return [];
    const readyAt = Number(ticket.readyAt);
    // Not collected for this long is the owners' to decide, as in "Perlu dikabari".
    if (readyAt < uncollectedBefore(uncollectedDays, now) - REMINDED_PAST_LIMIT_MS) return [];
    const last = remindedAt.get(ticket.id);
    const reminded = last !== undefined && last >= readyAt ? last : null;
    const { nth } = reminderStep(readyAt, days, clock);
    if (nth === 0) {
      return reminded === null && now >= readyAt + AUTO_READY_AFTER_MS
        ? [{ ...message, about: 'pickup', occasion: `ready:${String(readyAt)}`, reminder: false }]
        : [];
    }
    return pickupReminderDue(readyAt, reminded, days, clock)
      ? [
          {
            ...message,
            about: 'pickup',
            occasion: `day:${String(readyAt)}:${String(days[nth - 1])}`,
            reminder: reminded !== null,
          },
        ]
      : [];
  });
}

/**
 * Without the servisan whose customer wrote BERHENTI since their Ya about another servisan, under
 * another of their records: the stop came before the records were joined, so it was not recorded on
 * this one.
 */
async function notStopped<Row extends CustomerRecord & { readonly id: string }>(
  db: Db,
  storeId: string,
  rows: readonly Row[],
  contactOf: (own: CustomerRecord) => CustomerContact,
): Promise<readonly Row[]> {
  const shared = rows.flatMap((row) => {
    const contact = contactOf(row);
    return contact.names.length > 1 ? [contact.keptId] : [];
  });
  if (shared.length === 0) return rows;
  const said = await db
    .selectFrom('repairTicketEvents as e')
    .innerJoin('repairTickets as t', 't.id', 'e.ticketId')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select(['e.ticketId', 'e.at', 'e.detailJson', 't.customerId', 'c.name', 'c.phone'])
    .where('e.storeId', '=', storeId)
    .where('t.storeId', '=', storeId)
    .where('e.kind', '=', REPAIR_OP.messagesAgreedSet)
    .where((eb) => eb.or([eb('c.id', 'in', shared), eb('c.joinedInto', 'in', shared)]))
    .orderBy('e.at')
    .orderBy('e.id')
    .execute();
  const yesAt = new Map<string, number>();
  const stopAt = new Map<string, number>();
  for (const event of said) {
    const { agreed, byCustomer } = JSON.parse(event.detailJson) as {
      agreed?: boolean;
      byCustomer?: boolean;
    };
    if (agreed === true) yesAt.set(event.ticketId, Number(event.at));
    else if (byCustomer === true) stopAt.set(contactOf(event).keptId, Number(event.at));
  }
  return rows.filter(
    (row) => (stopAt.get(contactOf(row).keptId) ?? -1) <= (yesAt.get(row.id) ?? 0),
  );
}

/**
 * What people put around BERHENTI without changing what they ask. Any other word may make it about
 * something else ("HP saya berhenti di logo", "jangan berhenti"), so it stays an ordinary reply.
 */
const AROUND_STOP = new Set(
  (
    'tolong mohon minta mau ingin saya sy aku ya iya dong deh saja aja ok oke halo hai maaf ' +
    'kak ka kakak pak bapak bu ibu mas mbak bang abang min admin ' +
    'kirim kirimi kirimkan mengirim dikirim terima menerima pesan pesannya chat wa whatsapp kabar otomatis ' +
    'terimakasih kasih makasih trims'
  ).split(' '),
);
const MAX_STOP_WORDS = 7;

/** Whether a customer's reply asks to stop the messages; anything else is an ordinary reply. */
export function asksToStop(text: string): boolean {
  if (text.includes('?')) return false;
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word !== '');
  const stops = (word: string) => word === 'berhenti' || word === 'stop';
  return (
    words.length <= MAX_STOP_WORDS &&
    words.some(stops) &&
    words.every((word) => stops(word) || AROUND_STOP.has(word))
  );
}

/**
 * The servisan in the store whose customer still gets automatic messages and has `number` on any of
 * their records, leaving out one whose customer said Ya after `writtenAt`.
 */
export async function ticketsMessagedAt(
  db: Db,
  store: { readonly tenantId: string; readonly storeId: string },
  number: string,
  writtenAt: number,
): Promise<string[]> {
  const rows = await db
    .selectFrom('repairTicketMessages as m')
    .innerJoin('repairTickets as t', 't.id', 'm.ticketId')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select(['t.id', 't.customerId', 'c.name', 'c.phone'])
    .where('m.agreed', '=', 1)
    .where('m.tenantId', '=', store.tenantId)
    .where('m.storeId', '=', store.storeId)
    .where('t.location', '=', 'in_store')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('repairTicketEvents as e')
            .select('e.id')
            .whereRef('e.ticketId', '=', 't.id')
            .where('e.kind', '=', REPAIR_OP.messagesAgreedSet)
            .where('e.at', '>', writtenAt),
        ),
      ),
    )
    .orderBy('t.id')
    .execute();
  const contactOf = await customerContacts(db, store.storeId);
  return rows
    .filter((row) => contactOf(row).phones.some((phone) => whatsAppNumber(phone) === number))
    .map((row) => row.id);
}
