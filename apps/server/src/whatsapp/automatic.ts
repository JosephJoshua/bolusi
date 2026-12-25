// WhatsApp that sends itself (product-scope.md): every minute the server looks at each store that
// turned it on and sends the messages its customers are owed (modules repair/auto-messages.ts), in
// the store's sending hours and within its monthly limit.
//
// ONCE PER MOMENT. A message is claimed in `whatsapp_automatic` for the moment it is about before
// it is sent, under the store's lock, and sent with the claim's id, which sends.ts never sends
// twice. So a restart or a second server repeats nothing.
//
// WHAT THE STORE SEES. When WhatsApp says a message went out, the server records on the servisan
// that the customer was told, as if a person had; when it did not, it records why, and the customer
// goes to "Perlu dikabari". A message whose fate nobody knows counts as not told after an hour. A
// store with no working number, or whose limit is used up, records that instead of sending.
import type { DeliveryDispatcher } from '../push/dispatcher.js';
import type { TenantDb } from '@bolusi/db-server';
import {
  AUTO_MESSAGE_HOURS,
  LIMIT_WARNING_PERCENT,
  REPAIR_OP,
  REPAIR_TICKET_ENTITY,
  asksToStop,
  dueMessages,
  readCustomerStatus,
  ticketsMessagedAt,
  toStoreMessages,
  type DueMessage,
  type MessageAbout,
  type MessageFailure,
} from '@bolusi/modules/repair';
import { storeClock, storeMonth, storeTime, type PublicRepairStatus } from '@bolusi/schemas';
import { sql } from 'kysely';

import type { ServerDeps } from '../deps.js';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { sendMessageLimit } from '../push/fanout.js';
import { announceChange } from '../realtime/announce.js';
import { recordPublicWrite } from '../sync/public-write.js';
import type { WhatsAppFailure } from './port.js';
import { sendFromStore, storeConnection, type SendState } from './sends.js';
import { AUTOMATIC_LANGUAGE, automaticMessage } from './templates.js';

/** What WhatsApp charges a delivered message in Indonesia, in rupiah, rounded up (2026-12). */
export const MESSAGE_COST = { utility: 357, marketing: 587 } as const;

const MINUTE_MS = 60_000;
const LOOK_EVERY_MS = MINUTE_MS;
/** A message WhatsApp asked to send later is tried this many times, this far apart. */
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 15 * MINUTE_MS;
/** How long a message may stay without word from WhatsApp before the counter is told. */
const NO_ANSWER_AFTER_MS = 60 * MINUTE_MS;
/** A message still to be tried again after this long, a night without sending included, is given up. */
const GIVE_UP_AFTER_MS = 14 * 60 * MINUTE_MS;
/** How long news of a message still changes what the servisan says. */
const FOLLOW_FOR_MS = 3 * 24 * 60 * MINUTE_MS;

/** What the automatic messages need of the server. */
export type AutomaticDeps = ServerDeps & { readonly deliveryDispatcher: DeliveryDispatcher };

interface Store {
  readonly tenantId: string;
  readonly storeId: string;
}

const REASON: Readonly<Record<WhatsAppFailure, MessageFailure>> = {
  unreachable: 'unreachable',
  connection: 'notConnected',
  payment: 'payment',
  template: 'refused',
  tryLater: 'refused',
  other: 'refused',
};

type RepairReads = Parameters<typeof dueMessages>[0];
const repairReads = (db: TenantDb): RepairReads => db as unknown as RepairReads;

function monthStart(now: number): number {
  const { year, month } = storeClock(now);
  return storeTime(year, month, 1);
}

/** What the store's automatic messages cost since the month began, failed ones left out. */
export async function monthlySpend(
  db: TenantDb,
  storeId: string,
  now: number,
): Promise<{ readonly messages: number; readonly spent: number }> {
  const rows = await db
    .selectFrom('whatsappAutomatic as a')
    .innerJoin('whatsappSends as s', 's.id', 'a.sendId')
    .select((eb) => ['s.chargeCategory', eb.fn.countAll<string>().as('n')])
    .where('a.storeId', '=', storeId)
    .where('a.createdAt', '>=', String(monthStart(now)))
    .where('s.status', '!=', 'failed')
    // Not yet known counts as charged, so the limit is never passed while WhatsApp is silent.
    .where((eb) => eb.or([eb('s.charged', 'is', null), eb('s.charged', '=', true)]))
    .groupBy('s.chargeCategory')
    .execute();
  let messages = 0;
  let spent = 0;
  for (const row of rows) {
    const n = Number(row.n);
    messages += n;
    spent +=
      n * (row.chargeCategory === 'marketing' ? MESSAGE_COST.marketing : MESSAGE_COST.utility);
  }
  return { messages, spent };
}

async function storeSettings(db: TenantDb, storeId: string) {
  const row = await db
    .selectFrom('repairStoreMessages')
    .select(['sends', 'monthlyLimit'])
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  return toStoreMessages(row);
}

/** What the settings page shows: the number messages go out from, and what this month cost. */
export async function automaticStatus(db: TenantDb, storeId: string, now: number) {
  const connection = await storeConnection(db, storeId);
  return {
    phoneNumber: connection?.phoneNumber ?? null,
    connected: connection?.healthy ?? false,
    ...(await monthlySpend(db, storeId, now)),
    nextCost: MESSAGE_COST.utility,
  };
}

type EarlierClaim = Awaited<ReturnType<typeof earlierClaims>>[number];

/** Every message made so far about these servisan. */
function earlierClaims(db: TenantDb, ticketIds: readonly string[]) {
  return db
    .selectFrom('whatsappAutomatic')
    .select(['ticketId', 'about', 'occasion', 'outcome', 'lineIds'])
    .where('ticketId', 'in', ticketIds)
    .execute();
}

/**
 * Whether earlier messages leave nothing to send: the moment's own message went out or failed for
 * good, or others already asked about each of these price changes (one asked about with them was
 * since taken back, so the moment has a new name).
 */
function takenCareOf(due: DueMessage, claims: readonly EarlierClaim[]): boolean {
  const same = claims.filter((one) => one.ticketId === due.ticketId && one.about === due.about);
  const own = same.filter((one) => one.occasion === due.occasion);
  if (own.some((one) => one.outcome === 'told' || one.outcome === 'failed')) return true;
  const asked = new Set(
    same.filter((one) => one.occasion !== due.occasion).flatMap((one) => one.lineIds),
  );
  return due.about === 'price' && due.lineIds.every((id) => asked.has(id));
}

interface Claim {
  /** The message as it is due now: the customer's number may have been put right meanwhile. */
  readonly current: DueMessage;
  readonly sendId: string;
  readonly attempt: number;
  readonly lineIds: readonly string[];
  /** The month's limit, when it leaves no room for one more message. */
  readonly overLimit: number | null;
}

/**
 * Claims the moment a due message is for, or its next try, under the store's lock. Null when it is
 * already taken care of, or no longer due: staff told the customer, or the customer wrote BERHENTI,
 * while the messages before it were being sent.
 */
async function claim(
  deps: AutomaticDeps,
  db: TenantDb,
  store: Store,
  due: DueMessage,
): Promise<Claim | null> {
  const now = deps.now();
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`whatsapp:${store.storeId}`}, 0))`.execute(
    db,
  );
  const { sends, monthlyLimit } = await storeSettings(db, store.storeId);
  if (!sends) return null;
  const still = await dueMessages(repairReads(db), store, now, due.ticketId);
  const current = still.find((one) => one.about === due.about && one.occasion === due.occasion);
  if (current === undefined) return null;
  if (takenCareOf(current, await earlierClaims(db, [due.ticketId]))) return null;

  const { spent } = await monthlySpend(db, store.storeId, now);
  const overLimit = spent + MESSAGE_COST.utility > monthlyLimit ? monthlyLimit : null;
  const last = await db
    .selectFrom('whatsappAutomatic as a')
    .leftJoin('whatsappSends as s', 's.id', 'a.sendId')
    .select(['a.sendId', 'a.attempt', 'a.lineIds', 's.status', 's.failure', 's.updatedAt'])
    .where('a.ticketId', '=', due.ticketId)
    .where('a.about', '=', due.about)
    .where('a.occasion', '=', due.occasion)
    .orderBy('a.attempt', 'desc')
    .executeTakeFirst();
  if (last !== undefined) {
    // Claimed but never handed to WhatsApp: a restart came in between.
    if (last.status === null) {
      const { sendId, attempt, lineIds } = last;
      return { current, sendId, attempt, lineIds, overLimit };
    }
    const again =
      last.status === 'failed' &&
      last.failure === 'tryLater' &&
      last.attempt < MAX_ATTEMPTS &&
      Number(last.updatedAt) + RETRY_AFTER_MS <= now;
    if (!again) return null;
    await db
      .updateTable('whatsappAutomatic')
      .set({ outcome: 'dropped' })
      .where('sendId', '=', last.sendId)
      .execute();
  }
  const sendId = deps.newOpLogId();
  const attempt = (last?.attempt ?? 0) + 1;
  const { lineIds } = current;
  await db
    .insertInto('whatsappAutomatic')
    .values({
      sendId,
      tenantId: store.tenantId,
      storeId: store.storeId,
      ticketId: due.ticketId,
      about: due.about,
      occasion: due.occasion,
      attempt,
      lineIds: [...lineIds],
      createdAt: now,
    })
    .execute();
  return { current, sendId, attempt, lineIds, overLimit };
}

/** The rule refused the record: the servisan moved on, so there is nothing to say on it. */
class Refused extends Error {}

type Outcome =
  { readonly outcome: 'told' } | { readonly outcome: 'failed'; readonly reason: MessageFailure };

interface Message {
  readonly sendId: string;
  readonly ticketId: string;
  readonly about: MessageAbout;
  readonly lineIds: readonly string[];
}

/** Records on the servisan what became of a message, and that it is recorded. */
async function settle(
  deps: AutomaticDeps,
  store: Store,
  message: Message,
  result: Outcome,
): Promise<void> {
  const { tenantId, storeId } = store;
  const { sendId, ticketId, about, lineIds } = message;
  /** What was recorded before, and since when; undefined when there is nothing new to record. */
  const settled = async (db: TenantDb) => {
    const row = await db
      .selectFrom('whatsappAutomatic')
      .select(['outcome', 'createdAt'])
      .where('sendId', '=', sendId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined || row.outcome === result.outcome || row.outcome === 'dropped') {
      return undefined;
    }
    await db
      .updateTable('whatsappAutomatic')
      .set({ outcome: result.outcome })
      .where('sendId', '=', sendId)
      .execute();
    return row;
  };
  try {
    const recorded = await deps.tenantPushQueue(tenantId, () =>
      deps.forTenant(tenantId, async (db) => {
        // The push pipeline's lock order: the tenant counter, then the system chain.
        await lockTenantCounter(db, tenantId);
        const row = await settled(db);
        if (row === undefined) return false;
        if (result.outcome === 'failed' && (await toldSince(db, message, Number(row.createdAt)))) {
          return false;
        }
        const type =
          result.outcome === 'failed'
            ? REPAIR_OP.messageFailed
            : about === 'price'
              ? REPAIR_OP.priceChangeAsked
              : REPAIR_OP.pickupReminded;
        const taken = await recordPublicWrite(deps, db, tenantId, {
          storeId,
          type,
          entityType: REPAIR_TICKET_ENTITY,
          entityId: ticketId,
          schemaVersion: 1,
          payload:
            result.outcome === 'failed'
              ? {
                  about,
                  reason: result.reason,
                  lineIds: [...lineIds],
                  takesBack: row.outcome === 'told',
                }
              : about === 'price'
                ? { lineIds: [...lineIds] }
                : {},
        });
        if (!taken) throw new Refused();
        return true;
      }),
    );
    if (recorded) announceChange(deps, [{ tenantId, storeId }]);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    await deps.forTenant(tenantId, settled);
  }
}

/** Whether someone told the customer after the message was made: its failure no longer matters. */
async function toldSince(
  db: TenantDb,
  message: { readonly ticketId: string; readonly about: MessageAbout },
  since: number,
): Promise<boolean> {
  const row = await db
    .selectFrom('repairTicketEvents')
    .select('id')
    .where('ticketId', '=', message.ticketId)
    .where(
      'kind',
      '=',
      message.about === 'price' ? REPAIR_OP.priceChangeAsked : REPAIR_OP.pickupReminded,
    )
    .where('at', '>=', String(since))
    // The server's own word that it went out is what the failure takes back.
    .where('detailJson', 'not like', '%"automatic":true%')
    .executeTakeFirst();
  return row !== undefined;
}

/** What a send's state means for the servisan; null while there is nothing to say yet. */
function outcomeOf(state: SendState, attempt: number, age: number): Outcome | null {
  switch (state.status) {
    case 'sent':
    case 'delivered':
    case 'read':
      return { outcome: 'told' };
    case 'failed':
      return state.failure === 'tryLater' && attempt < MAX_ATTEMPTS && age < GIVE_UP_AFTER_MS
        ? null
        : { outcome: 'failed', reason: REASON[state.failure] };
    default:
      return age >= NO_ANSWER_AFTER_MS ? { outcome: 'failed', reason: 'noAnswer' } : null;
  }
}

/** Brings the servisan of one business up to date with what WhatsApp said since the last look. */
async function followSends(deps: AutomaticDeps, tenantId: string): Promise<void> {
  const now = deps.now();
  const rows = await deps.forTenant(tenantId, (db) =>
    db
      .selectFrom('whatsappAutomatic as a')
      .innerJoin('whatsappSends as s', 's.id', 'a.sendId')
      .select([
        'a.sendId',
        'a.storeId',
        'a.ticketId',
        'a.about',
        'a.attempt',
        'a.lineIds',
        'a.outcome',
        'a.createdAt',
        's.status',
        's.failure',
      ])
      .where('a.createdAt', '>=', String(now - FOLLOW_FOR_MS))
      .where((eb) =>
        eb.or([
          eb('a.outcome', 'is', null),
          eb.and([eb('a.outcome', '=', 'told'), eb('s.status', '=', 'failed')]),
          eb.and([
            eb('a.outcome', '=', 'failed'),
            eb('s.status', 'in', ['sent', 'delivered', 'read']),
          ]),
        ]),
      )
      .orderBy('a.createdAt')
      .execute(),
  );
  for (const row of rows) {
    const state = { status: row.status, failure: row.failure } as SendState;
    const result = outcomeOf(state, row.attempt, now - Number(row.createdAt));
    if (result === null || result.outcome === row.outcome) continue;
    await settle(
      deps,
      { tenantId, storeId: row.storeId },
      {
        sendId: row.sendId,
        ticketId: row.ticketId,
        about: row.about as MessageAbout,
        lineIds: row.lineIds,
      },
      result,
    );
  }
}

function inSendingHours(now: number): boolean {
  const { hours } = storeClock(now);
  return hours >= AUTO_MESSAGE_HOURS.from && hours < AUTO_MESSAGE_HOURS.until;
}

/** Hands one message to WhatsApp; what became of it, or null while only WhatsApp knows. */
async function sendOne(
  deps: AutomaticDeps,
  { tenantId, storeId }: Store,
  message: DueMessage,
  sendId: string,
  attempt: number,
  status: PublicRepairStatus,
): Promise<Outcome | null> {
  const { whatsapp, publicUrl, forTenant, now } = deps;
  if (whatsapp === undefined || publicUrl === undefined) {
    return { outcome: 'failed', reason: 'notConnected' };
  }
  const sent = await sendFromStore(
    { forTenant, now, whatsapp },
    {
      id: sendId,
      tenantId,
      storeId,
      to: message.to,
      language: AUTOMATIC_LANGUAGE,
      ...automaticMessage(message, status, publicUrl),
    },
  );
  return sent.status === 'notConnected'
    ? { outcome: 'failed', reason: 'notConnected' }
    : outcomeOf(sent, attempt, 0);
}

/** Sends one store's due messages, one at a time, so its limit holds. */
async function sendDue(deps: AutomaticDeps, store: Store): Promise<void> {
  const { tenantId, storeId } = store;
  const { due, storeName } = await deps.forTenant(tenantId, async (db) => {
    const all = await dueMessages(repairReads(db), store, deps.now());
    if (all.length === 0) return { due: all, storeName: '' };
    const claims = await earlierClaims(
      db,
      all.map((one) => one.ticketId),
    );
    const { name } = await db
      .selectFrom('stores')
      .select('name')
      .where('id', '=', storeId)
      .executeTakeFirstOrThrow();
    return { due: all.filter((one) => !takenCareOf(one, claims)), storeName: name };
  });
  for (const message of due) {
    if (!inSendingHours(deps.now())) return;
    const { ticketId, about } = message;
    const work = await deps.forTenant(tenantId, async (db) => {
      const read = await readCustomerStatus(
        db as unknown as Parameters<typeof readCustomerStatus>[0],
        { tenantId, storeId, ticketId },
        storeName,
        deps.now(),
      );
      if (read.kind !== 'found') return null;
      const claimed = await claim(deps, db, store, message);
      return claimed === null ? null : { claimed, status: read.status };
    });
    if (work === null) continue;
    const { current, sendId, attempt, lineIds, overLimit } = work.claimed;
    const result =
      overLimit !== null
        ? ({ outcome: 'failed', reason: 'limit' } as const)
        : await sendOne(deps, store, current, sendId, attempt, work.status);
    if (result !== null) await settle(deps, store, { sendId, ticketId, about, lineIds }, result);
    if (overLimit !== null) await tellLimit(deps, store, 100, overLimit);
  }
  const used = await deps.forTenant(tenantId, async (db) => ({
    ...(await monthlySpend(db, storeId, deps.now())),
    ...(await storeSettings(db, storeId)),
  }));
  if (used.spent * 100 >= used.monthlyLimit * LIMIT_WARNING_PERCENT) {
    await tellLimit(deps, store, LIMIT_WARNING_PERCENT, used.monthlyLimit);
  }
}

/** Tells whoever sets the limit, at the warning and once it is used up, how much of it is used, once a month each for the same limit. */
async function tellLimit(
  deps: AutomaticDeps,
  store: Store,
  percent: number,
  monthlyLimit: number,
): Promise<void> {
  const { tenantId, storeId } = store;
  const now = deps.now();
  const first = await deps.forTenant(tenantId, (db) =>
    db
      .insertInto('whatsappLimitAlerts')
      .values({ storeId, month: storeMonth(now), percent, monthlyLimit, tenantId, sentAt: now })
      .onConflict((oc) => oc.columns(['storeId', 'month', 'percent', 'monthlyLimit']).doNothing())
      .returning('percent')
      .executeTakeFirst(),
  );
  if (first === undefined) return;
  deps.deliveryDispatcher.dispatch(() =>
    sendMessageLimit(deps.pushDelivery, { tenantId, storeId, usedUp: percent === 100 }),
  );
}

/** One look at every business: what became of earlier messages, then the ones due now. */
export async function sendAutomaticMessages(deps: AutomaticDeps): Promise<void> {
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    const each = async (what: () => Promise<void>) => {
      try {
        await what();
      } catch (error) {
        console.error('automatic messages failed', { tenantId, error });
      }
    };
    await each(() => followSends(deps, tenantId));
    if (!inSendingHours(deps.now())) continue;
    await each(async () => {
      const stores = await deps.forTenant(tenantId, (db) =>
        db.selectFrom('repairStoreMessages').select('storeId').where('sends', '=', 1).execute(),
      );
      // One store's trouble never keeps another's messages back.
      for (const { storeId } of stores) await each(() => sendDue(deps, { tenantId, storeId }));
    });
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startAutomaticMessages(deps: AutomaticDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendAutomaticMessages(deps)
      .catch((error: unknown) => console.error('automatic messages failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * A customer wrote to the store's number. "BERHENTI" ends the automatic messages on every servisan
 * of theirs still in the store; the next intake asks them again. Returns how many it ended. Called
 * by whoever receives the store's messages, once the sender is proven.
 */
export async function stopIfAsked(
  deps: AutomaticDeps,
  message: Store & {
    readonly from: string;
    readonly text: string;
    /** When they wrote it: it does not undo a Ya said later, however late it arrives. */
    readonly writtenAt: number;
  },
): Promise<number> {
  const { tenantId, storeId, from, text, writtenAt } = message;
  if (!asksToStop(text)) return 0;
  const stopped = await deps.tenantPushQueue(tenantId, () =>
    deps.forTenant(tenantId, async (db) => {
      await lockTenantCounter(db, tenantId);
      const tickets = await ticketsMessagedAt(
        repairReads(db),
        { tenantId, storeId },
        from,
        writtenAt,
      );
      for (const entityId of tickets) {
        const taken = await recordPublicWrite(deps, db, tenantId, {
          storeId,
          type: REPAIR_OP.messagesAgreedSet,
          entityType: REPAIR_TICKET_ENTITY,
          entityId,
          schemaVersion: 1,
          payload: { agreed: false },
        });
        if (!taken) throw new Error(`could not stop messages about ${entityId}`);
      }
      return tickets.length;
    }),
  );
  if (stopped > 0) announceChange(deps, [{ tenantId, storeId }]);
  return stopped;
}
