// Reading WhatsApp for a question (Tanya AI's tools, ai/whatsapp-tools.ts): the linked numbers whose
// chats a person may read, and the messages in them. Nothing here writes, or finds a message its
// writer deleted.
//
// A person's own number is read by them alone, an owner too. A store's number is read by whoever
// receives that store's customers, which its owner does.
import type { TenantDb } from '@bolusi/db-server';
import { formatPhone } from '@bolusi/i18n';
import { whatsAppNumber } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { inTime, SearchTooLong } from '../chat/in-time.js';
import { hasWord, hasWordExactly, matchLoosely } from '../chat/service.js';

/** Who is asking: `storeIds` are the stores whose customers they receive. */
export interface WhatsAppReader {
  readonly userId: string;
  readonly storeIds: readonly string[];
}

/** A linked number whose chats the person may read. An unlinked one keeps the chats it had. */
export interface ReachedNumber {
  readonly id: string;
  /** The store it is of; null for the person's own. */
  readonly storeId: string | null;
  readonly storeName: string | null;
  /** The stores whose Pelanggan its customers may be: its own, or those a person's number serves. */
  readonly customersOf: readonly string[];
  /** Whether messages still come in from it. */
  readonly linked: boolean;
}

export async function numbersInReach(
  db: TenantDb,
  { userId, storeIds }: WhatsAppReader,
): Promise<Map<string, ReachedNumber>> {
  const rows = await db
    .selectFrom('whatsappConnections as c')
    .leftJoin('stores as s', 's.id', 'c.storeId')
    .select(['c.id', 'c.storeId', 's.name as storeName', 'c.disconnectedAt'])
    .where((eb) =>
      eb.or([
        eb('c.userId', '=', userId),
        ...(storeIds.length === 0 ? [] : [eb('c.storeId', 'in', storeIds)]),
      ]),
    )
    .orderBy('c.connectedAt', 'desc')
    .execute();
  const serves = await db
    .selectFrom('whatsappPersonalStores')
    .select(['connectionId', 'storeId'])
    .execute();
  return new Map(
    rows.map(({ disconnectedAt, ...row }) => [
      row.id,
      {
        ...row,
        customersOf:
          row.storeId !== null
            ? [row.storeId]
            : serves
                .filter((one) => one.connectionId === row.id && storeIds.includes(one.storeId))
                .map((one) => one.storeId),
        linked: disconnectedAt === null,
      },
    ]),
  );
}

/** Whether the person may still read these numbers, and none of the messages was deleted since. */
export async function whatsAppStillReadable(
  db: TenantDb,
  reader: WhatsAppReader,
  read: { readonly numbers: readonly string[]; readonly messages: readonly string[] },
): Promise<boolean> {
  const reach = await numbersInReach(db, reader);
  if (!read.numbers.every((id) => reach.has(id))) return false;
  if (read.messages.length === 0) return true;
  const deleted = await db
    .selectFrom('whatsappMessages')
    .select('id')
    .where(sql<boolean>`id = ANY(${read.messages}::uuid[])`)
    .where('deletedAt', 'is not', null)
    .limit(1)
    .executeTakeFirst();
  return deleted === undefined;
}

/** A customer of one linked number: the other side of one chat. */
export interface ChatPartner {
  readonly connectionId: string;
  readonly customer: string;
}

/** Whether it is their number, not the id WhatsApp has for someone who hides it. */
export const isNumber = (customer: string): boolean => /^\d{8,15}$/.test(customer);
export const partnerKey = ({ connectionId, customer }: ChatPartner): string =>
  `${connectionId} ${customer}`;

/**
 * The names a customer goes by, the likeliest first: as saved on the phone, as Pelanggan has them,
 * as they call themselves, and their number. None for one who hides their number and gave no name.
 */
export async function partnerNames(
  db: TenantDb,
  numbers: ReadonlyMap<string, ReachedNumber>,
): Promise<(one: ChatPartner) => readonly string[]> {
  const storeIds = [...new Set([...numbers.values()].flatMap((one) => one.customersOf))];
  const contacts =
    numbers.size === 0
      ? []
      : await db
          .selectFrom('whatsappContacts')
          .select(['connectionId', 'customer', 'savedName', 'ownName'])
          .where('connectionId', 'in', [...numbers.keys()])
          .execute();
  const known =
    storeIds.length === 0
      ? []
      : await db
          .selectFrom('repairCustomers as c')
          // One recorded twice and joined goes by the name of the record kept, on either number.
          .leftJoin('repairCustomers as k', 'k.id', 'c.joinedInto')
          .select(['c.storeId', 'c.name', 'c.phone', 'k.name as keptName'])
          .where('c.storeId', 'in', storeIds)
          .where('c.phone', 'is not', null)
          .orderBy(sql`c.joined_into IS NOT NULL`)
          .orderBy('c.updatedAt', 'desc')
          .execute();
  const byPartner = new Map(contacts.map((one) => [partnerKey(one), one]));
  const byNumber = new Map<string, string[]>();
  for (const { storeId, name, phone, keptName } of known) {
    const key = `${storeId} ${String(whatsAppNumber(phone))}`;
    byNumber.set(key, [...(byNumber.get(key) ?? []), keptName ?? name]);
  }
  return (one) => {
    const contact = byPartner.get(partnerKey(one));
    const names = [
      contact?.savedName,
      // Only the Pelanggan of the stores the number is of: another store's are not said here.
      ...(numbers.get(one.connectionId)?.customersOf ?? []).flatMap(
        (storeId) => byNumber.get(`${storeId} ${one.customer}`) ?? [],
      ),
      contact?.ownName,
      isNumber(one.customer) ? formatPhone(`+${one.customer}`) : null,
    ];
    return [...new Set(names.filter((name): name is string => name != null && name.trim() !== ''))];
  };
}

/** Everyone written with on these numbers. */
export async function chatPartners(
  db: TenantDb,
  numbers: readonly string[],
): Promise<readonly ChatPartner[]> {
  if (numbers.length === 0) return [];
  return inTime(db, () =>
    db
      .selectFrom('whatsappMessages')
      .select(['connectionId', 'customer'])
      .distinct()
      .where('connectionId', 'in', numbers)
      .execute(),
  );
}

export interface FoundWhatsApp extends ChatPartner {
  readonly id: string;
  readonly fromCustomer: boolean;
  readonly at: number;
  /** WhatsApp's own word for what it is: text, image, audio... */
  readonly kind: string;
  readonly text: string;
}

export interface WhatsAppSearch {
  /** Of the numbers the person may read, the ones looked in. */
  readonly numbers: readonly string[];
  /** Only the chats with these. */
  readonly partners?: readonly ChatPartner[] | undefined;
  /** Ways to say the same: a message fits when it has every word of any of them. */
  readonly searches: readonly (readonly string[])[];
  readonly during?: { readonly fromMs: number; readonly beforeMs: number } | undefined;
  readonly fromCustomer?: boolean | undefined;
  /** Only the last message of a chat, where the customer wrote it: nobody has answered. */
  readonly unanswered?: boolean | undefined;
  readonly id?: string | undefined;
  /** Only what stands before this message, or after it. */
  readonly before?: FoundWhatsApp | undefined;
  readonly after?: FoundWhatsApp | undefined;
}

/** With fewer finds than this as written, words with a slip in them are looked for too. */
const FEW = 5;

const anyOf = (searches: WhatsAppSearch['searches'], has: typeof hasWord) =>
  sql<boolean>`(${sql.join(
    searches.map((words) => sql`(${sql.join(words.map(has), sql` AND `)})`),
    sql` OR `,
  )})`;

/** A reaction or a note of WhatsApp's own says nothing by itself, and answers nobody. */
const NOT_SAID = ['reaction', 'system'];
/** Its place in a chat. WhatsApp tells whole seconds, and an answer comes after what it answers. */
const PLACE = sql`(m.sent_at, NOT m.from_customer, m.id)`;
const placeOf = (one: FoundWhatsApp) =>
  sql`(${one.at}::bigint, ${!one.fromCustomer}, ${one.id}::uuid)`;

function matching(db: TenantDb, ask: WhatsAppSearch, has: typeof hasWord) {
  let query = db
    .selectFrom('whatsappMessages as m')
    .where('m.connectionId', 'in', ask.numbers)
    .where('m.deletedAt', 'is', null)
    .where('m.kind', 'not in', NOT_SAID);
  if (ask.partners !== undefined) {
    query = query.where(
      sql<boolean>`(m.connection_id, m.customer) IN (${sql.join(
        ask.partners.map((one) => sql`(${one.connectionId}::uuid, ${one.customer})`),
      )})`,
    );
  }
  if (ask.searches.length > 0) query = query.where(anyOf(ask.searches, has));
  if (ask.during !== undefined) {
    query = query
      .where('m.sentAt', '>=', String(ask.during.fromMs))
      .where('m.sentAt', '<', String(ask.during.beforeMs));
  }
  if (ask.fromCustomer !== undefined) query = query.where('m.fromCustomer', '=', ask.fromCustomer);
  if (ask.id !== undefined) query = query.where('m.id', '=', ask.id);
  const { before, after } = ask;
  if (before !== undefined) {
    query = query.where(sql<boolean>`${PLACE} < ${placeOf(before)}`);
  }
  if (after !== undefined) {
    query = query.where(sql<boolean>`${PLACE} > ${placeOf(after)}`);
  }
  if (ask.unanswered === true) {
    query = query
      .where('m.fromCustomer', '=', true)
      .where((eb) =>
        eb(
          'm.id',
          'in',
          eb
            .selectFrom('whatsappMessages as l')
            .distinctOn(['l.connectionId', 'l.customer'])
            .select('l.id')
            .where('l.connectionId', 'in', ask.numbers)
            .where('l.deletedAt', 'is', null)
            .where('l.kind', 'not in', NOT_SAID)
            .orderBy('l.connectionId')
            .orderBy('l.customer')
            .orderBy('l.sentAt', 'desc')
            .orderBy('l.fromCustomer')
            .orderBy('l.id', 'desc'),
        ),
      );
  }
  return query;
}

/**
 * The messages that fit and how many there are in all. Where few hold the words as written, those
 * with a slip in them follow.
 */
export async function findWhatsApp(
  db: TenantDb,
  ask: WhatsAppSearch,
  limit: number,
  order: 'newest' | 'oldest' = 'newest',
): Promise<{ readonly rows: readonly FoundWhatsApp[]; readonly found: number }> {
  if (ask.numbers.length === 0 || ask.partners?.length === 0) return { rows: [], found: 0 };
  const page = (loosely: boolean) => {
    let query = matching(db, ask, loosely ? hasWord : hasWordExactly)
      .select(['m.id', 'm.connectionId', 'm.customer', 'm.fromCustomer', 'm.kind'])
      .select(['m.words', 'm.sentAt', sql<string>`count(*) OVER ()`.as('found')]);
    if (loosely) query = query.orderBy(anyOf(ask.searches, hasWordExactly), 'desc');
    const way = order === 'oldest' ? 'asc' : 'desc';
    return query
      .orderBy('m.sentAt', way)
      .orderBy('m.fromCustomer', way === 'asc' ? 'desc' : 'asc')
      .orderBy('m.id', way)
      .limit(limit)
      .execute();
  };
  let rows = await inTime(db, () => page(false));
  if (ask.searches.length > 0 && rows.length < Math.min(FEW, limit)) {
    await matchLoosely(db);
    try {
      rows = await inTime(db, () => page(true));
    } catch (error) {
      if (!(error instanceof SearchTooLong) || rows.length === 0) throw error;
    }
  }
  return {
    rows: rows.map((row) => ({
      id: row.id,
      connectionId: row.connectionId,
      customer: row.customer,
      fromCustomer: row.fromCustomer,
      kind: row.kind,
      text: row.words,
      at: Number(row.sentAt),
    })),
    found: Number(rows[0]?.found ?? 0),
  };
}
