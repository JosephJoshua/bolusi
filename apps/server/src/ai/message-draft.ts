// A WhatsApp message to a servisan's customer drafted in Tanya AI (docs/ai.md, "Drafted work"): the
// model writes the news and names the servisan as the person did; the server finds that servisan in
// this store. The device adds the greeting, number and status link and opens WhatsApp, where the
// person sends it. The customer's number never reaches the model.
import { AI_MESSAGE_NOTE_MAX, type CustomerMessageDraft } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { customerContacts, whatsAppNumber } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { wordsIn } from './catalog.js';

/** What came of a message asked for: the draft, or why there is none to send. */
export type DraftedMessage =
  | { readonly kind: 'draft'; readonly draft: CustomerMessageDraft }
  /** No servisan of this store goes by what the person said. */
  | { readonly kind: 'notFound' }
  /** More than one does: the person names it by its number. */
  | { readonly kind: 'several' }
  /** It was found, but its customer's number cannot take a WhatsApp message. */
  | { readonly kind: 'noNumber'; readonly ticketNumber: string };

interface Found {
  readonly id: string;
  readonly customerId: string;
  readonly ticketNumber: string;
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly deviceBrand: string;
  readonly deviceModel: string;
}

/** This store's servisan, newest first, with their customers; `where` narrows them. */
function servisan(db: TenantDb, storeId: string) {
  return db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .leftJoin('repairCustomers as k', 'k.id', 'c.joinedInto')
    .select([
      't.id as id',
      't.customerId as customerId',
      't.ticketNumber as ticketNumber',
      'c.name as customerName',
      'c.phone as customerPhone',
      't.deviceBrand as deviceBrand',
      't.deviceModel as deviceModel',
    ])
    .where('t.storeId', '=', storeId)
    .orderBy('t.createdAt', 'desc')
    .limit(2);
}

/**
 * The servisan the person named: its whole number ("A3K-0012"), its counter alone ("0012", "12")
 * among the phones still in the store, or its customer's name among them. Up to two, so a name two
 * servisan answer to is told apart from one.
 */
async function servisanNamed(db: TenantDb, storeId: string, said: string): Promise<Found[]> {
  const exact = await servisan(db, storeId)
    .where(sql<boolean>`lower(t.ticket_number) = lower(${said})`)
    .execute();
  if (exact.length > 0) return exact;
  const inStore = servisan(db, storeId).where('t.location', '=', 'in_store');
  const counter = /^(?:no\.?\s*|servisan\s+)?0*(\d{1,9})$/i.exec(said)?.[1];
  if (counter !== undefined) {
    return inStore.where('t.ticketNumber', 'like', `%-${counter.padStart(4, '0')}`).execute();
  }
  return inStore.where(wordsIn(sql`concat_ws(' ', c.name, k.name)`, said)).execute();
}

/** The customer message asked for. The servisan must be one of this store's. */
export async function draftedMessage(
  db: TenantDb,
  asked: { readonly ticket: string; readonly text: string },
  storeId: string,
): Promise<DraftedMessage> {
  const note = asked.text.trim().slice(0, AI_MESSAGE_NOTE_MAX).trim();
  const said = asked.ticket.trim().replace(/\s+/g, ' ').slice(0, 200);
  const found = said === '' ? [] : await servisanNamed(db, storeId, said);
  if (found.length === 0) return { kind: 'notFound' };
  if (found.length > 1) return { kind: 'several' };
  const ticket = found[0]!;
  const customer = (await customerContacts(db, storeId))({
    customerId: ticket.customerId,
    name: ticket.customerName,
    phone: ticket.customerPhone,
  });
  if (whatsAppNumber(customer.phone) === null) {
    return { kind: 'noNumber', ticketNumber: ticket.ticketNumber };
  }
  return {
    kind: 'draft',
    draft: {
      kind: 'repair.message',
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      customerName: customer.name.trim().slice(0, 200),
      device: [ticket.deviceBrand.trim(), ticket.deviceModel.trim()]
        .filter((part) => part !== '')
        .join(' ')
        .slice(0, 200),
      note,
    },
  };
}
