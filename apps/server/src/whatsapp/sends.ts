// Sending an approved WhatsApp template from the number a store sends from, and following what became
// of it.
//
// AT MOST ONCE. The caller picks the message's id, and the row is written before WhatsApp is asked,
// so a retry, a second server or a restart never messages (or pays for) the same thing twice. The
// row starts `unconfirmed` and stays so when no answer came: the message may have gone out. A later
// delivery event settles it when the carrier hands our id back with it.
//
// A store sends from its own number, or else from an owner's own WhatsApp once that owner chose it for
// the store (whatsapp_personal_stores), for as long as they are a main owner.
import type { ForTenant, TenantDb } from '@bolusi/db-server';

import { hasPermission } from '../auth/permissions.js';
import type { PushDeliveryDeps } from '../push/fanout.js';
import { TENANT_ADMIN_PERMISSION } from '../identity/permissions.js';

import {
  WhatsAppRefusal,
  type WhatsAppFailure,
  type WhatsAppPort,
  type WhatsAppTemplateMessage,
} from './port.js';
import { tellDown, wentDown } from './went-down.js';

/** How long WhatsApp may take to answer; after that the message's fate is unknown. */
const ANSWER_WITHIN_MS = 30_000;

/** `answer`, or a rejection once it took too long. */
async function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('WhatsApp took too long')), ANSWER_WITHIN_MS);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface WhatsAppSendDeps {
  readonly forTenant: ForTenant;
  readonly now: () => number;
  readonly whatsapp: WhatsAppPort;
  readonly pushDelivery: PushDeliveryDeps;
}

export interface StoreConnection {
  readonly id: string;
  readonly phoneNumber: string;
  readonly healthy: boolean;
  /** Whose own WhatsApp it is, whose chats are theirs alone; null for the store's number. */
  readonly personId: string | null;
}

/** Whether this person's own WhatsApp may still speak for stores: a main owner, and active. */
export const maySpeakForStores = (
  db: TenantDb,
  person: { readonly tenantId: string; readonly userId: string },
): Promise<boolean> =>
  hasPermission(db, { ...person, storeId: null, permissionId: TENANT_ADMIN_PERMISSION });

/** The connected number the store's messages go out from, or null when it has none. */
export async function storeConnection(
  db: TenantDb,
  storeId: string,
): Promise<StoreConnection | null> {
  const row = await db
    .selectFrom('whatsappConnections')
    .select(['id', 'phoneNumber', 'healthy'])
    .where('storeId', '=', storeId)
    .where('connectedAt', 'is not', null)
    .where('disconnectedAt', 'is', null)
    .executeTakeFirst();
  if (row !== undefined) return { ...row, personId: null };
  const own = await db
    .selectFrom('whatsappPersonalStores as p')
    .innerJoin('whatsappConnections as c', 'c.id', 'p.connectionId')
    .select(['c.id', 'c.phoneNumber', 'c.healthy', 'c.userId', 'c.tenantId'])
    .where('p.storeId', '=', storeId)
    .where('c.connectedAt', 'is not', null)
    .where('c.disconnectedAt', 'is', null)
    .executeTakeFirst();
  if (own === undefined || own.userId === null) return null;
  const { userId, tenantId, ...connection } = own;
  return (await maySpeakForStores(db, { tenantId, userId }))
    ? { ...connection, personId: userId }
    : null;
}

type Reached = 'accepted' | 'sent' | 'delivered' | 'read';

export type SendState =
  | { readonly status: 'unconfirmed' | Reached }
  | { readonly status: 'failed'; readonly failure: WhatsAppFailure };

/** How far a message got; it only moves forward, because events arrive in any order. */
const REACHED = { unconfirmed: 0, accepted: 1, sent: 2, delivered: 3, read: 4 } as const;

function stateOf(row: { readonly status: string; readonly failure: string | null }): SendState {
  return row.status === 'failed'
    ? { status: 'failed', failure: row.failure as WhatsAppFailure }
    : { status: row.status as 'unconfirmed' | Reached };
}

/** Where a message stands after news of it. One that arrived has arrived, whatever else is said. */
function after(current: SendState, news: SendState): SendState {
  if (current.status === 'failed') {
    return news.status === 'delivered' || news.status === 'read' ? news : current;
  }
  if (news.status === 'failed') {
    return REACHED[current.status] >= REACHED.delivered ? current : news;
  }
  return REACHED[news.status] > REACHED[current.status] ? news : current;
}

/** What WhatsApp charges a message as, once it says so. */
export interface WhatsAppCharge {
  readonly category: string;
  readonly charged: boolean;
}

interface News {
  readonly state: SendState;
  readonly providerMessageId: string;
  readonly charge?: WhatsAppCharge;
}

/** Folds news into a message's row, locked, so two events at once never undo each other. */
async function recordNews(
  db: TenantDb,
  connectionId: string,
  sendId: string,
  news: News,
  now: number,
): Promise<SendState | null> {
  const row = await db
    .selectFrom('whatsappSends')
    .select(['status', 'failure'])
    .where('id', '=', sendId)
    .where('connectionId', '=', connectionId)
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return null;
  const state = after(stateOf(row), news.state);
  await db
    .updateTable('whatsappSends')
    .set({
      status: state.status,
      failure: state.status === 'failed' ? state.failure : null,
      providerMessageId: news.providerMessageId,
      ...(news.charge === undefined
        ? {}
        : { chargeCategory: news.charge.category, charged: news.charge.charged }),
      updatedAt: now,
    })
    .where('id', '=', sendId)
    .execute();
  return state;
}

export interface StoreTemplate extends Omit<WhatsAppTemplateMessage, 'reference'> {
  /** The message's own id: asking again with the same one sends nothing and says how it went. */
  readonly id: string;
  readonly tenantId: string;
  readonly storeId: string;
}

/** Sends one template from the store's number. `notConnected` sent nothing and used up no id. */
export async function sendFromStore(
  deps: WhatsAppSendDeps,
  message: StoreTemplate,
): Promise<SendState | { readonly status: 'notConnected' }> {
  const { id, tenantId, storeId, to, template, language, values } = message;
  if (!/^\d{10,15}$/.test(to)) return { status: 'failed', failure: 'unreachable' };

  const claim = await deps.forTenant(tenantId, async (db) => {
    const known = () =>
      db
        .selectFrom('whatsappSends')
        .select(['status', 'failure'])
        .where('id', '=', id)
        .executeTakeFirst();
    const before = await known();
    if (before !== undefined) return { told: stateOf(before) };
    const connection = await storeConnection(db, storeId);
    if (connection === null || !connection.healthy) return { told: null };
    const now = deps.now();
    const inserted = await db
      .insertInto('whatsappSends')
      .values({
        id,
        tenantId,
        connectionId: connection.id,
        toNumber: to,
        template,
        status: 'unconfirmed',
        createdAt: now,
        updatedAt: now,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (inserted !== undefined) return { connectionId: connection.id };
    // Someone else claimed it in between: theirs is the one that sends.
    const theirs = await known();
    return { told: theirs === undefined ? null : stateOf(theirs) };
  });
  if ('told' in claim) return claim.told ?? { status: 'notConnected' };

  // Outside the transaction: an answer can take seconds.
  const { connectionId } = claim;
  let providerMessageId: string;
  try {
    providerMessageId = await inTime(
      deps.whatsapp.sendTemplate(
        { tenantId, id: connectionId },
        {
          reference: id,
          to,
          template,
          language,
          values,
        },
      ),
    );
  } catch (error) {
    if (!(error instanceof WhatsAppRefusal)) return { status: 'unconfirmed' };
    const { failure } = error;
    const down = await deps.forTenant(tenantId, async (db) => {
      await db
        .updateTable('whatsappSends')
        .set({ status: 'failed', failure, updatedAt: deps.now() })
        .where('id', '=', id)
        .where('status', '=', 'unconfirmed')
        .execute();
      if (failure !== 'connection') return null;
      return wentDown(db, connectionId, deps.now(), () =>
        db
          .updateTable('whatsappConnections')
          .set({ healthy: false })
          .where('id', '=', connectionId)
          .execute(),
      );
    });
    await tellDown(deps, tenantId, down);
    return { status: 'failed', failure };
  }
  const state = await deps.forTenant(tenantId, (db) =>
    recordNews(
      db,
      connectionId,
      id,
      { state: { status: 'accepted' }, providerMessageId },
      deps.now(),
    ),
  );
  return state ?? { status: 'accepted' };
}

/** What WhatsApp says became of a message. */
export interface DeliveryEvent {
  /** Our id for the message, from a carrier that hands it back. */
  readonly reference?: string;
  readonly providerMessageId: string;
  readonly state: Exclude<SendState, { readonly status: 'unconfirmed' }>;
  readonly charge?: WhatsAppCharge;
}

/** How long after a message was claimed an event may still overtake WhatsApp's answer to it. */
const ANSWER_DUE_WITHIN_MS = 2 * ANSWER_WITHIN_MS;

/**
 * Records a delivery event that arrived for a connection, once its sender is proven. Repeats and
 * late events change nothing. Null when that connection sent no such message, as for one staff sent
 * from the phone. `notYet` when it may be about a message whose id is still on its way here: the
 * event must be delivered again, so its receiver answers with an error.
 */
export async function recordDelivery(
  deps: Pick<WhatsAppSendDeps, 'forTenant' | 'now'>,
  tenantId: string,
  connectionId: string,
  event: DeliveryEvent,
): Promise<SendState | 'notYet' | null> {
  return deps.forTenant(tenantId, async (db) => {
    const now = deps.now();
    const mine = db
      .selectFrom('whatsappSends')
      .select('id')
      .where('connectionId', '=', connectionId);
    const sendId =
      event.reference ??
      (await mine.where('providerMessageId', '=', event.providerMessageId).executeTakeFirst())?.id;
    if (sendId !== undefined) return recordNews(db, connectionId, sendId, event, now);
    const waiting = await mine
      .where('status', '=', 'unconfirmed')
      .where('createdAt', '>', String(now - ANSWER_DUE_WITHIN_MS))
      .executeTakeFirst();
    return waiting === undefined ? null : 'notYet';
  });
}
