// Takes in what happens on a linked WhatsApp number: messages both ways, edits and deletions,
// contact names, and what became of the messages Bolusi sent.
//
// Every number has its own address, which ends in a secret only WhatsApp's side is told: Meta signs
// its posts with the partner's own app secret, which nobody but the partner can check. Events arrive in any order and more than once; taking one twice changes nothing.
import { createHash, timingSafeEqual } from 'node:crypto';

import { normalizeText } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';

import type { SecretSealer } from '../qris/seal.js';
import { uuidv7 } from '../uuidv7.js';

import { stopIfAsked, type AutomaticDeps } from './automatic.js';
import { numbersIn, readEvents, type ChatMessage, type WhatsAppEvent } from './events.js';
import { recordDelivery } from './sends.js';
import { tellDown, wentDown } from './went-down.js';

export type IncomingDeps = AutomaticDeps & { readonly whatsappSealer?: SecretSealer };

/** What a connection's sealed webhook secret is bound to: copied onto another row, it does not open. */
export const webhookSecretContext = (tenantId: string, connectionId: string): string =>
  `whatsapp-webhook:${tenantId}:${connectionId}`;

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();
const same = (one: string, other: string): boolean => timingSafeEqual(sha256(one), sha256(other));

/** What the partner sends once, when the address is given to it, to show it was given on purpose. */
export const webhookVerifyToken = (secret: string): string =>
  sha256(`verify:${secret}`).toString('base64url');

const digits = (phone: string): string => phone.replace(/\D/g, '');

/** What stands in for a message whose content follows, or could not be read yet. */
const UNREAD_KINDS = ['media_placeholder', 'unsupported'];

interface Connection {
  readonly tenantId: string;
  readonly connectionId: string;
}

/** The parts of the address a number's events are sent to. */
export interface WebhookAddress extends Connection {
  readonly secret: string;
}

/** `editedAt` when these are a message's later words, whose first ones may still be on the way. */
async function storeMessage(
  db: TenantDb,
  to: Connection,
  message: ChatMessage,
  now: number,
  editedAt: number | null,
): Promise<void> {
  const { providerMessageId, customer, fromCustomer, kind, words, mediaId, sentAt } = message;
  await db
    .insertInto('whatsappMessages')
    .values({
      id: uuidv7(now),
      ...to,
      providerMessageId,
      customer,
      fromCustomer,
      kind,
      words,
      searchText: normalizeText(words),
      mediaId,
      aboutMessageId: message.aboutMessageId,
      sentAt,
      editedAt,
      deletedAt: null,
      receivedAt: now,
    })
    .onConflict((oc) => oc.columns(['connectionId', 'providerMessageId']).doNothing())
    .execute();
  const same = db
    .updateTable('whatsappMessages')
    .where('connectionId', '=', to.connectionId)
    .where('providerMessageId', '=', providerMessageId)
    .where('customer', '=', customer)
    .where('fromCustomer', '=', fromCustomer);
  if (editedAt !== null) {
    await same
      .set({ words, searchText: normalizeText(words), editedAt })
      .where('deletedAt', 'is', null)
      .where((eb) => eb.or([eb('editedAt', 'is', null), eb('editedAt', '<', String(editedAt))]))
      .execute();
    return;
  }
  // An edit or a deletion that came first could only guess when it was written.
  await same.set({ sentAt }).where('sentAt', '<>', String(sentAt)).execute();
  if (UNREAD_KINDS.includes(kind)) return;
  await same
    .set((eb) => ({
      kind,
      mediaId,
      words: eb.case().when('editedAt', 'is', null).then(words).else(eb.ref('words')).end(),
      searchText: eb
        .case()
        .when('editedAt', 'is', null)
        .then(normalizeText(words))
        .else(eb.ref('searchText'))
        .end(),
    }))
    .where('kind', 'in', UNREAD_KINDS)
    .where('deletedAt', 'is', null)
    .execute();
}

async function record(
  db: TenantDb,
  to: Connection,
  event: Exclude<WhatsAppEvent, { readonly type: 'delivery' }>,
  now: number,
): Promise<void> {
  const { tenantId, connectionId } = to;
  switch (event.type) {
    case 'message':
      await storeMessage(db, to, event.message, now, null);
      return;
    case 'edited':
      await storeMessage(db, to, event.message, now, event.message.sentAt);
      return;
    case 'deleted': {
      const { providerMessageId, customer, fromCustomer, at } = event;
      const gone = { kind: 'deleted', words: '', searchText: '', mediaId: null, deletedAt: at };
      await db
        .insertInto('whatsappMessages')
        .values({
          id: uuidv7(now),
          tenantId,
          connectionId,
          providerMessageId,
          customer,
          fromCustomer,
          ...gone,
          sentAt: at,
          editedAt: null,
          receivedAt: now,
        })
        .onConflict((oc) =>
          oc
            .columns(['connectionId', 'providerMessageId'])
            .doUpdateSet(gone)
            // Only its own writer deletes a message.
            .where('whatsappMessages.customer', '=', customer)
            .where('whatsappMessages.fromCustomer', '=', fromCustomer)
            .where('whatsappMessages.deletedAt', 'is', null),
        )
        .execute();
      return;
    }
    case 'contact': {
      const { customer, name, saved, at } = event;
      const said = saved ? { savedName: name, savedAt: at } : { ownName: name, ownAt: at };
      const saidAt = saved ? 'whatsappContacts.savedAt' : 'whatsappContacts.ownAt';
      await db
        .insertInto('whatsappContacts')
        .values({ ...to, customer, ...said })
        .onConflict((oc) =>
          oc
            .columns(['connectionId', 'customer'])
            .doUpdateSet(said)
            .where((eb) => eb.or([eb(saidAt, 'is', null), eb(saidAt, '<', String(at))])),
        )
        .execute();
      return;
    }
    case 'health':
      await db
        .updateTable('whatsappConnections')
        .set({ healthy: event.healthy, healthAt: event.at })
        .where('id', '=', connectionId)
        .where((eb) => eb.or([eb('healthAt', 'is', null), eb('healthAt', '<', String(event.at))]))
        .execute();
      return;
    case 'disconnected':
      await db
        .updateTable('whatsappConnections')
        .set({ healthy: false, disconnectedAt: now, apiKeySealed: null })
        .where('id', '=', connectionId)
        .where('disconnectedAt', 'is', null)
        .execute();
  }
}

/** A linked number, once the secret its address was called with is its own; else undefined. */
async function connectionAt(deps: IncomingDeps, sealer: SecretSealer, at: WebhookAddress) {
  const { tenantId, connectionId } = at;
  const connection = await deps.forTenant(tenantId, (db) =>
    db
      .selectFrom('whatsappConnections')
      .select([
        'storeId',
        'phoneNumber',
        'phoneNumberId',
        'businessId',
        'webhookSecretSealed',
        'disconnectedAt',
      ])
      .where('id', '=', connectionId)
      .executeTakeFirst(),
  );
  if (connection === undefined || connection.webhookSecretSealed === null) return undefined;
  try {
    const secret = sealer.open(
      connection.webhookSecretSealed,
      webhookSecretContext(tenantId, connectionId),
    );
    return same(at.secret, secret) ? connection : undefined;
  } catch {
    console.error(`whatsapp connection ${connectionId}: its webhook secret does not open`);
    return undefined;
  }
}

/** Whether this is a linked number's address, called by someone who was given its verify token. */
export async function isWebhookAddress(
  deps: IncomingDeps,
  at: WebhookAddress,
  verifyToken: string,
): Promise<boolean> {
  const { whatsappSealer } = deps;
  if (whatsappSealer === undefined || !same(verifyToken, webhookVerifyToken(at.secret))) {
    return false;
  }
  // An address given up on no longer checks out, so nobody links a number to it.
  return (await connectionAt(deps, whatsappSealer, at))?.disconnectedAt === null;
}

/**
 * What Meta calls the number and its account, from a post about it, remembered the first time and
 * whenever it changes (the number was linked again under another account; its key then has to be
 * checked again). Before that first time, `elsewhere` when the post is about another number, which is
 * remembered instead: the old chats come only once, so they must wait for the number to be corrected.
 */
async function hearNumber(
  deps: IncomingDeps,
  { tenantId, connectionId }: Connection,
  known: {
    readonly own: string;
    readonly phoneNumberId: string | null;
    readonly businessId: string | null;
  },
  body: unknown,
): Promise<{ readonly businessId: string | null } | 'elsewhere'> {
  const { own, phoneNumberId, businessId } = known;
  const named = numbersIn(body);
  const it = named.find(
    (one) =>
      one.phoneNumber === own && one.phoneNumberId !== undefined && one.businessId !== undefined,
  );
  const heard = phoneNumberId !== null;
  if (it === undefined) {
    const other = named.find((one) => one.phoneNumber !== own);
    if (heard || other === undefined) return { businessId };
    await deps.forTenant(tenantId, (db) =>
      db
        .updateTable('whatsappConnections')
        .set({ otherNumber: other.phoneNumber })
        .where('id', '=', connectionId)
        .where('phoneNumberId', 'is', null)
        .where('phoneNumber', '=', own)
        .execute(),
    );
    return 'elsewhere';
  }
  if (it.phoneNumberId === phoneNumberId && it.businessId === businessId) return { businessId };
  const { updated, down } = await deps.forTenant(tenantId, async (db) => {
    let taken = false;
    const lost = await wentDown(db, connectionId, deps.now(), async () => {
      const { numUpdatedRows } = await db
        .updateTable('whatsappConnections')
        .set({
          phoneNumberId: it.phoneNumberId!,
          businessId: it.businessId!,
          otherNumber: null,
          ...(heard ? { healthy: false } : {}),
        })
        .where('id', '=', connectionId)
        .where('phoneNumberId', phoneNumberId === null ? 'is' : '=', phoneNumberId)
        // Unless it was corrected while this post was read.
        .where('phoneNumber', '=', own)
        .executeTakeFirst();
      taken = numUpdatedRows > 0n;
    });
    return { updated: taken, down: lost };
  });
  await tellDown(deps, tenantId, down);
  return updated ? { businessId: it.businessId! } : 'elsewhere';
}

/** The stores whose messages go out from this number: its own, or those its person chose it for. */
async function storesServed(
  deps: IncomingDeps,
  { tenantId, connectionId }: Connection,
  storeId: string | null,
): Promise<readonly string[]> {
  if (storeId !== null) return [storeId];
  const rows = await deps.forTenant(tenantId, (db) =>
    db
      .selectFrom('whatsappPersonalStores')
      .select('storeId')
      .where('connectionId', '=', connectionId)
      .execute(),
  );
  return rows.map((row) => row.storeId);
}

export type IncomingOutcome = 'taken' | 'unauthorized' | 'retry';

/** One post from WhatsApp's side about a linked number. */
export async function takeIncoming(
  deps: IncomingDeps,
  at: WebhookAddress,
  /** Reads the body: only once the number is known. */
  read: () => Promise<string>,
): Promise<IncomingOutcome> {
  const { tenantId, connectionId } = at;
  const { whatsappSealer } = deps;
  if (whatsappSealer === undefined) return 'retry';
  // A number that is not here, one with no secret and a wrong secret are answered alike.
  const connection = await connectionAt(deps, whatsappSealer, at);
  if (connection === undefined) return 'unauthorized';
  const raw = await read();
  // Once unlinked, nothing more is kept from it.
  if (connection.disconnectedAt !== null) return 'taken';

  let body: unknown;
  try {
    // PostgreSQL text cannot hold a zero byte.
    body = JSON.parse(raw, (_key, value: unknown) =>
      typeof value === 'string' ? value.replaceAll('\0', '') : value,
    );
  } catch {
    return 'taken';
  }
  const own = digits(connection.phoneNumber);
  const heard = await hearNumber(deps, at, { ...connection, own }, body);
  if (heard === 'elsewhere') return 'retry';
  const events = readEvents(body, own, heard.businessId);
  let answer: IncomingOutcome = 'taken';
  const stores = await storesServed(deps, at, connection.storeId);
  for (const event of events) {
    if (event.type === 'delivery') {
      const known = await recordDelivery(deps, tenantId, connectionId, event.event);
      // It overtook the answer to our own sending: once more, when that has arrived.
      if (known === 'notYet') answer = 'retry';
    } else if (event.type === 'message' || event.type === 'edited') {
      const { customer: from, words: text, sentAt: writtenAt, fromCustomer, live } = event.message;
      if (!fromCustomer || !live) continue;
      for (const storeId of stores) {
        await stopIfAsked(deps, { tenantId, storeId, from, text, writtenAt });
      }
    }
  }
  const down = await deps.forTenant(tenantId, (db) =>
    wentDown(db, connectionId, deps.now(), async () => {
      for (const event of events) {
        if (event.type !== 'delivery') {
          await record(db, { tenantId, connectionId }, event, deps.now());
        } else if (
          event.event.state.status === 'failed' &&
          event.event.state.failure === 'connection'
        ) {
          await db
            .updateTable('whatsappConnections')
            .set({ healthy: false })
            .where('id', '=', connectionId)
            .execute();
        }
      }
    }),
  );
  await tellDown(deps, tenantId, down);
  return answer;
}
