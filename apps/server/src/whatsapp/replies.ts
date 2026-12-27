// What a servisan's customer wrote to the number the store sends from while the servisan was theirs to
// talk about: from the intake until a few days after the phone went home. An owner's own WhatsApp is
// read here by that owner alone, and a message the customer deleted is not shown.
import type { TenantDb } from '@bolusi/db-server';
import { customerContacts, whatsAppNumber } from '@bolusi/modules/repair';
import type { CustomerReply } from '@bolusi/schemas';

import { storeConnection } from './sends.js';

/** Someone who writes the day after pickup writes about that phone. */
const AFTER_PICKUP_MS = 7 * 24 * 60 * 60 * 1000;
/** The latest this many; the rest is in the store's WhatsApp. */
const REPLIES_MAX = 50;
/** The store's WhatsApp has the whole of a longer one. */
const WORDS_MAX = 1_000;

export interface RepliedTicket {
  readonly storeId: string;
  readonly phone: string | null;
  readonly createdAt: number;
  readonly returnedAt: number | null;
}

/** A servisan and its customer's number; undefined when this business has none by that id. */
export async function repliedTicket(
  db: TenantDb,
  ticketId: string,
): Promise<RepliedTicket | undefined> {
  const row = await db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select(['t.storeId', 't.customerId', 'c.name', 'c.phone', 't.createdAt', 't.returnedAt'])
    .where('t.id', '=', ticketId)
    .executeTakeFirst();
  if (row === undefined) return undefined;
  const contactOf = await customerContacts(db, row.storeId);
  return {
    storeId: row.storeId,
    phone: contactOf(row).phone,
    createdAt: Number(row.createdAt),
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
  };
}

/** Oldest first. */
export async function customerReplies(
  db: TenantDb,
  ticket: RepliedTicket,
  readerId: string,
): Promise<CustomerReply[]> {
  const customer = whatsAppNumber(ticket.phone);
  const connection = await storeConnection(db, ticket.storeId);
  if (customer === null || connection === null) return [];
  if (connection.personId !== null && connection.personId !== readerId) return [];
  let theirs = db
    .selectFrom('whatsappMessages')
    .select(['id', 'kind', 'words', 'sentAt'])
    .where('connectionId', '=', connection.id)
    .where('customer', '=', customer)
    .where('fromCustomer', '=', true)
    .where('deletedAt', 'is', null)
    .where('sentAt', '>=', String(ticket.createdAt));
  if (ticket.returnedAt !== null) {
    theirs = theirs.where('sentAt', '<', String(ticket.returnedAt + AFTER_PICKUP_MS));
  }
  const rows = await theirs
    .orderBy('sentAt', 'desc')
    .orderBy('id', 'desc')
    .limit(REPLIES_MAX)
    .execute();
  return rows.reverse().map(({ id, kind, words, sentAt }) => ({
    id,
    kind,
    words: words.length > WORDS_MAX ? `${words.slice(0, WORDS_MAX)}…` : words,
    sentAt: Number(sentAt),
  }));
}
