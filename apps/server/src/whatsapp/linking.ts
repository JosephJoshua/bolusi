// Linking the WhatsApp number a store sends from through Dualhook, and looking after the link.
//
// It is the store's own number, or a main owner's own WhatsApp for one who serves customers from it.
// That one belongs to the person, who has one and picks each store it speaks for
// (whatsapp_personal_stores); its chats are theirs alone (lookup.ts, replies.ts). It speaks for a
// store only while they are a main owner.
//
// 1. An owner types the number. Bolusi makes the number's own address (incoming.ts) and the
//    token that goes with it, and both are typed at Dualhook.
// 2. The number is linked at Dualhook with the store's phone. Its first event proves that messages
//    arrive, and names the number and its WhatsApp account as Meta knows them.
// 3. The owner pastes the number's key. Once Dualhook takes it the number is linked: the automatic
//    messages can go out from it.
//
// WhatsApp hands over the old chats only once, right after step 2, so events for a number typed
// wrongly are not let go: they are asked for again until the number is corrected (incoming.ts). For
// the same reason a store that starts again gets the address it had: Dualhook may still hold it.
//
// Dualhook does not pass on every end of a link, so each linked number is asked after every hour.
import { randomBytes } from 'node:crypto';

import type { TenantDb } from '@bolusi/db-server';
import {
  REPAIR_OP,
  REPAIR_STORE_MESSAGES_ENTITY,
  toStoreMessages,
  whatsAppNumber,
} from '@bolusi/modules/repair';
import type { OwnWhatsApp, WhatsAppNumber } from '@bolusi/schemas';

import type { ActingUser } from '../auth/acting-user.js';
import { hasPermission, requirePermission } from '../auth/permissions.js';
import { isUniqueViolation } from '../db-errors.js';
import type { ServerDeps } from '../deps.js';
import { ApiError } from '../errors.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { TENANT_ADMIN_PERMISSION } from '../identity/permissions.js';
import type { SecretSealer } from '../qris/seal.js';
import { announceChange } from '../realtime/announce.js';
import { writeAsServer, type RecordServerOp } from '../sync/server-writes.js';
import { uuidv7 } from '../uuidv7.js';

import type { DualhookAccount } from './dualhook.js';
import { webhookSecretContext, webhookVerifyToken } from './incoming.js';
import type { WhatsAppConnectionRef } from './port.js';
import { maySpeakForStores, storeConnection } from './sends.js';
import { tellDown, wentDown } from './went-down.js';

/** What a connection's sealed key is bound to: copied onto another row, it does not open. */
export const apiKeyContext = (tenantId: string, connectionId: string): string =>
  `whatsapp-key:${tenantId}:${connectionId}`;

const HOUR_MS = 60 * 60_000;

type LinkDeps = Pick<
  ServerDeps,
  'forTenant' | 'now' | 'publicUrl' | 'whatsappSealer' | 'whatsappHealth'
>;

function ready(deps: LinkDeps) {
  const { publicUrl, whatsappSealer, whatsappHealth } = deps;
  if (publicUrl === undefined || whatsappSealer === undefined || whatsappHealth === undefined) {
    throw new ApiError('WHATSAPP_NOT_SET_UP');
  }
  return { publicUrl, whatsappSealer, whatsappHealth };
}

const COLUMNS = [
  'id',
  'storeId',
  'userId',
  'phoneNumber',
  'connectedAt',
  'healthy',
  'phoneNumberId',
  'otherNumber',
  'webhookSecretSealed',
] as const;

const current = (db: TenantDb) =>
  db.selectFrom('whatsappConnections').select(COLUMNS).where('disconnectedAt', 'is', null);
type Row = NonNullable<Awaited<ReturnType<ReturnType<typeof current>['executeTakeFirst']>>>;

const forStores = (db: TenantDb, connectionId: string) =>
  db
    .selectFrom('whatsappPersonalStores as p')
    .innerJoin('stores as s', 's.id', 'p.storeId')
    .select(['p.storeId', 's.name'])
    .where('p.connectionId', '=', connectionId)
    .orderBy('s.name')
    .execute();

/** The number the store sends from, or is about to: its own, or an owner's own WhatsApp. */
async function numberOf(db: TenantDb, storeId: string): Promise<Row | undefined> {
  const own = await current(db).where('storeId', '=', storeId).executeTakeFirst();
  if (own !== undefined) return own;
  return current(db)
    .where('id', 'in', (eb) =>
      eb.selectFrom('whatsappPersonalStores').select('connectionId').where('storeId', '=', storeId),
    )
    .executeTakeFirst();
}

interface Shown {
  readonly acting: ActingUser;
  readonly storeId: string;
  readonly publicUrl: string;
  readonly sealer: SecretSealer;
}

/** The number as one person sees it at one store. */
async function shown(
  db: TenantDb,
  row: Row,
  { acting, storeId, publicUrl, sealer }: Shown,
): Promise<WhatsAppNumber> {
  const { tenantId, userId } = acting;
  const number = view(tenantId, row, publicUrl, sealer);
  if (row.userId === null) return number;
  const otherStores = (await forStores(db, row.id))
    .filter((one) => one.storeId !== storeId)
    .map((one) => one.name);
  if (row.userId === userId) return { ...number, whose: 'mine', otherStores };
  const { name } = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', row.userId)
    .executeTakeFirstOrThrow();
  const speaks = await maySpeakForStores(db, { tenantId, userId: row.userId });
  return {
    ...number,
    // Whoever holds these can write chats in that person's name.
    setup: null,
    otherNumber: null,
    healthy: number.healthy && speaks,
    whose: 'colleague',
    personName: name,
    otherStores,
  };
}

function view(tenantId: string, row: Row, publicUrl: string, sealer: SecretSealer): WhatsAppNumber {
  const linked = row.connectedAt !== null;
  const secret =
    linked || row.webhookSecretSealed === null
      ? null
      : sealer.open(row.webhookSecretSealed, webhookSecretContext(tenantId, row.id));
  return {
    id: row.id,
    phoneNumber: row.phoneNumber,
    step: linked ? 'linked' : row.phoneNumberId === null ? 'address' : 'key',
    setup:
      secret === null
        ? null
        : {
            address: `${publicUrl.replace(/\/$/, '')}/whatsapp/${tenantId}/${row.id}/${secret}`,
            verifyToken: webhookVerifyToken(secret),
          },
    otherNumber: row.otherNumber,
    healthy: row.healthy,
    whose: 'store',
    personName: null,
    otherStores: [],
  };
}

/** A shared device speaks for its own store only. */
function requireHere(acting: ActingUser, storeId: string | null): asserts storeId is string {
  if (storeId === null || (acting.deviceStoreId !== null && acting.deviceStoreId !== storeId)) {
    throw new ApiError('NOT_FOUND');
  }
}

/** Linking opens every customer's chat to Bolusi, so it is the main owner's alone. */
const requireOwner = (db: TenantDb, actor: ActingUser): Promise<void> =>
  requirePermission(db, { actor, storeId: null, permissionId: TENANT_ADMIN_PERMISSION });

export async function storeNumber(
  deps: LinkDeps,
  acting: ActingUser,
  storeId: string,
): Promise<{ readonly number: WhatsAppNumber | null; readonly own: OwnWhatsApp | null }> {
  const { tenantId, userId } = acting;
  return deps.forTenant(tenantId, async (db) => {
    const asked = { userId, tenantId, storeId: null, permissionId: TENANT_ADMIN_PERMISSION };
    // Only looking: it asks for no approval PIN, and then keeps the address to itself, since whoever
    // holds it can write chats in the number's name.
    if (!(await hasPermission(db, asked))) {
      throw new PermissionDeniedError({
        actorUserId: userId,
        permissionId: TENANT_ADMIN_PERMISSION,
        scopeStoreId: null,
        reason: 'not_granted',
      });
    }
    const { publicUrl, whatsappSealer: sealer } = ready(deps);
    requireHere(acting, storeId);
    const row = await numberOf(db, storeId);
    if (row !== undefined) {
      const number = await shown(db, row, { acting, storeId, publicUrl, sealer });
      return { number: acting.provesDecisions ? number : { ...number, setup: null }, own: null };
    }
    const mine = await current(db).where('userId', '=', userId).executeTakeFirst();
    if (mine === undefined) return { number: null, own: null };
    const stores = (await forStores(db, mine.id)).map((one) => one.name);
    return { number: null, own: { phoneNumber: mine.phoneNumber, stores } };
  });
}

/**
 * Starts linking the store's number or the actor's own WhatsApp, corrects the number while it has not
 * been heard from, or has the store send from the actor's own WhatsApp linked before.
 */
export async function startLinking(
  deps: LinkDeps,
  acting: ActingUser,
  asked: { readonly storeId: string; readonly phoneNumber: string; readonly personal: boolean },
): Promise<WhatsAppNumber> {
  const { tenantId, userId } = acting;
  const phoneNumber = whatsAppNumber(asked.phoneNumber);
  if (phoneNumber === null) throw new ApiError('VALIDATION_FAILED');
  return deps
    .forTenant(tenantId, async (db) => {
      await requireOwner(db, acting);
      const { publicUrl, whatsappSealer: sealer } = ready(deps);
      const { storeId, personal } = asked;
      requireHere(acting, storeId);
      // Held to the end, so a store is never given two numbers at once.
      const store = await db
        .selectFrom('stores')
        .select('id')
        .where('id', '=', storeId)
        .forNoKeyUpdate()
        .executeTakeFirst();
      if (store === undefined) throw new ApiError('NOT_FOUND');
      const there = await numberOf(db, storeId);
      if (there !== undefined && there.userId !== (personal ? userId : null)) {
        throw new ApiError('WHATSAPP_ALREADY_LINKED');
      }
      const row = await started(db, deps, sealer, acting, { storeId, phoneNumber, personal });
      if (personal) {
        // One left from a number that is no longer linked.
        await db.deleteFrom('whatsappPersonalStores').where('storeId', '=', storeId).execute();
        await db
          .insertInto('whatsappPersonalStores')
          .values({ storeId, tenantId, connectionId: row.id })
          .execute();
      }
      return shown(db, row, { acting, storeId, publicUrl, sealer });
    })
    .catch((error: unknown) => {
      // Two devices started it at once: the other one's is the store's.
      if (isUniqueViolation(error)) throw new ApiError('WHATSAPP_ALREADY_LINKED');
      throw error;
    });
}

/** The connection of the store, or of the person, for this number: the one there is, or a new one. */
async function started(
  db: TenantDb,
  deps: LinkDeps,
  sealer: SecretSealer,
  { tenantId, userId }: ActingUser,
  asked: { readonly storeId: string; readonly phoneNumber: string; readonly personal: boolean },
): Promise<Row> {
  const { phoneNumber, personal } = asked;
  const [owner, ownerId] = personal
    ? (['userId', userId] as const)
    : (['storeId', asked.storeId] as const);
  const known = await current(db).where(owner, '=', ownerId).forUpdate().executeTakeFirst();
  if (known?.phoneNumber === phoneNumber) return known;
  // Dualhook tells one address about a number, so a second link of it would never hear anything.
  const elsewhere = await current(db).where('phoneNumber', '=', phoneNumber).executeTakeFirst();
  if (elsewhere !== undefined) throw new ApiError('WHATSAPP_NUMBER_IN_USE');
  if (known !== undefined) {
    if (known.phoneNumberId !== null) throw new ApiError('WHATSAPP_ALREADY_LINKED');
    return db
      .updateTable('whatsappConnections')
      .set({ phoneNumber, otherNumber: null })
      .where('id', '=', known.id)
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
  }
  const before = await db
    .selectFrom('whatsappConnections')
    .select(['id', 'phoneNumber', 'phoneNumberId', 'webhookSecretSealed'])
    .where(owner, '=', ownerId)
    .orderBy('id', 'desc')
    .limit(1)
    .forUpdate()
    .executeTakeFirst();
  // Its chats stay with the number they were written to.
  if (
    before !== undefined &&
    before.webhookSecretSealed !== null &&
    (before.phoneNumberId === null || before.phoneNumber === phoneNumber)
  ) {
    return db
      .updateTable('whatsappConnections')
      .set({
        phoneNumber,
        connectedAt: null,
        disconnectedAt: null,
        healthy: false,
        healthAt: null,
        phoneNumberId: null,
        businessId: null,
        apiKeySealed: null,
        otherNumber: null,
        connectedBy: userId,
      })
      .where('id', '=', before.id)
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
  }
  const id = uuidv7(deps.now());
  return db
    .insertInto('whatsappConnections')
    .values({
      id,
      tenantId,
      storeId: personal ? null : asked.storeId,
      userId: personal ? userId : null,
      phoneNumber,
      healthy: false,
      webhookSecretSealed: sealer.seal(
        randomBytes(32).toString('base64url'),
        webhookSecretContext(tenantId, id),
      ),
      connectedBy: userId,
    })
    .returning(COLUMNS)
    .executeTakeFirstOrThrow();
}

/** The stores a connection speaks for; none that a shared device may not touch. */
async function storesOf(
  db: TenantDb,
  acting: ActingUser,
  row: { readonly id: string; readonly storeId: string | null } | undefined,
): Promise<[string, ...string[]]> {
  if (row === undefined) throw new ApiError('NOT_FOUND');
  const stores =
    row.storeId === null ? (await forStores(db, row.id)).map((one) => one.storeId) : [row.storeId];
  const here = stores.find((one) => acting.deviceStoreId === null || acting.deviceStoreId === one);
  if (here === undefined) throw new ApiError('NOT_FOUND');
  return [here, ...stores.filter((one) => one !== here)];
}

/** Keeps the number's key once Dualhook takes it; a linked number's key can be replaced. */
export async function saveKey(
  deps: LinkDeps,
  acting: ActingUser,
  id: string,
  apiKey: string,
): Promise<WhatsAppNumber> {
  const { tenantId } = acting;
  const { row, storeId } = await deps.forTenant(tenantId, async (db) => {
    await requireOwner(db, acting);
    const found = await current(db).where('id', '=', id).executeTakeFirst();
    const [here] = await storesOf(db, acting, found);
    // Another owner's own WhatsApp takes their key from them alone.
    if (found!.userId !== null && found!.userId !== acting.userId) throw new ApiError('NOT_FOUND');
    return { row: found!, storeId: here };
  });
  const { publicUrl, whatsappSealer: sealer, whatsappHealth } = ready(deps);
  const { phoneNumberId, userId: personId, phoneNumber } = row;
  if (phoneNumberId === null) throw new ApiError('WHATSAPP_NOT_HEARD');
  // Outside a transaction: an answer can take seconds.
  const health = await whatsappHealth({ phoneNumberId, apiKey });
  if (health === 'refused') throw new ApiError('WHATSAPP_KEY_REFUSED');
  if (health === 'unknown') throw new ApiError('WHATSAPP_UNAVAILABLE');
  return deps.forTenant(tenantId, async (db) => {
    const saved = await db
      .updateTable('whatsappConnections')
      .set({
        apiKeySealed: sealer.seal(apiKey, apiKeyContext(tenantId, id)),
        healthy: health === 'works',
        // Newer than an hourly look still under way with the key before it.
        healthAt: deps.now(),
        connectedAt: row.connectedAt ?? deps.now(),
        // Linked again by hand: ending once more is news, however soon.
        toldDownAt: null,
      })
      .where('id', '=', id)
      .where('disconnectedAt', 'is', null)
      .returning(COLUMNS)
      .executeTakeFirst();
    if (saved === undefined) throw new ApiError('NOT_FOUND');
    if (personId !== null) {
      // Linked as a store's before, its old chats were the store's staff's to read. Now that it is
      // proven to be this person's own, they are theirs alone too.
      await db
        .updateTable('whatsappConnections')
        .set({ storeId: null, userId: personId })
        .where('phoneNumber', '=', phoneNumber)
        .where('storeId', 'is not', null)
        .where('disconnectedAt', 'is not', null)
        .execute();
    }
    return shown(db, saved, { acting, storeId, publicUrl, sealer });
  });
}

/** Nothing more is taken from the number or sent from it. */
async function end(db: TenantDb, id: string, now: number): Promise<void> {
  await db
    .updateTable('whatsappConnections')
    .set({ disconnectedAt: now, healthy: false, apiKeySealed: null })
    .where('id', '=', id)
    .where('disconnectedAt', 'is', null)
    .execute();
}

/**
 * The store stops using the number, which ends the link on this side unless other stores still send
 * from it. A store left with no number has its automatic messages switched off: left on, intake would
 * go on asking about them and every one would fail.
 */
export async function unlink(
  deps: ServerDeps,
  acting: ActingUser,
  id: string,
  storeId: string,
): Promise<void> {
  const { tenantId } = acting;
  const switchedOff = await writeAsServer(deps, tenantId, async (db, record) => {
    await requireOwner(db, acting);
    requireHere(acting, storeId);
    const row = await db
      .selectFrom('whatsappConnections')
      .select(['storeId', 'userId'])
      .where('id', '=', id)
      // Another store may be starting to use it.
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw new ApiError('NOT_FOUND');
    if (row.userId === null) {
      if (row.storeId !== storeId) throw new ApiError('NOT_FOUND');
      await end(db, id, deps.now());
    } else {
      // One already given up is what was asked: its first answer was lost, or another device did it.
      await db
        .deleteFrom('whatsappPersonalStores')
        .where('storeId', '=', storeId)
        .where('connectionId', '=', id)
        .execute();
      if ((await forStores(db, id)).length === 0) await end(db, id, deps.now());
    }
    return switchOff(db, record, storeId);
  });
  if (switchedOff) announceChange(deps, [{ tenantId, storeId }]);
}

/** Switches the store's automatic messages off, when they are on and no number is left to send them. */
async function switchOff(db: TenantDb, record: RecordServerOp, storeId: string): Promise<boolean> {
  const { sends, monthlyLimit } = toStoreMessages(
    await db
      .selectFrom('repairStoreMessages')
      .select(['sends', 'monthlyLimit'])
      .where('storeId', '=', storeId)
      .executeTakeFirst(),
  );
  if (!sends || (await storeConnection(db, storeId)) !== null) return false;
  await record(
    {
      storeId,
      type: REPAIR_OP.storeMessagesChanged,
      entityType: REPAIR_STORE_MESSAGES_ENTITY,
      entityId: storeId,
      schemaVersion: 1,
      payload: { sends: false, monthlyLimit },
    },
    (cause) => {
      throw new Error(`could not switch off the messages of ${storeId}`, { cause });
    },
  );
  return true;
}

/** What sending from a linked number takes (dualhook.ts); null when it is not linked. */
export async function dualhookAccount(
  { forTenant, sealer }: Pick<ServerDeps, 'forTenant'> & { readonly sealer: SecretSealer },
  { tenantId, id }: WhatsAppConnectionRef,
): Promise<DualhookAccount | null> {
  const row = await forTenant(tenantId, (db) =>
    db
      .selectFrom('whatsappConnections')
      .select(['phoneNumberId', 'apiKeySealed'])
      .where('id', '=', id)
      .where('disconnectedAt', 'is', null)
      .executeTakeFirst(),
  );
  if (row === undefined || row.phoneNumberId === null || row.apiKeySealed === null) return null;
  return {
    phoneNumberId: row.phoneNumberId,
    apiKey: sealer.open(row.apiKeySealed, apiKeyContext(tenantId, id)),
  };
}

/**
 * Takes the own WhatsApp of someone who is no longer a main owner off every store and ends its link:
 * they cannot do it themselves any more, and linked again later it serves only the stores picked then.
 */
async function endPersonal(
  deps: ServerDeps,
  tenantId: string,
  { id, userId }: { readonly id: string; readonly userId: string },
): Promise<void> {
  const switchedOff = await writeAsServer(deps, tenantId, async (db, record) => {
    // Made a main owner again meanwhile.
    if (await maySpeakForStores(db, { tenantId, userId })) return [];
    await current(db).where('id', '=', id).forUpdate().executeTakeFirst();
    const stores = await forStores(db, id);
    await db.deleteFrom('whatsappPersonalStores').where('connectionId', '=', id).execute();
    await end(db, id, deps.now());
    const off: string[] = [];
    for (const { storeId } of stores) {
      if (await switchOff(db, record, storeId)) off.push(storeId);
    }
    return off;
  });
  if (switchedOff.length > 0) {
    announceChange(
      deps,
      switchedOff.map((storeId) => ({ tenantId, storeId })),
    );
    // No longer that person's to link again: the owners there now are told.
    await tellDown(deps, tenantId, { userId: null, storeIds: switchedOff });
  }
}

/**
 * Asks after every linked number once. No answer changes nothing. The own WhatsApp of someone who is
 * no longer a main owner is unlinked.
 */
export async function checkLinks(deps: ServerDeps): Promise<void> {
  const { whatsappSealer: sealer, whatsappHealth } = ready(deps);
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const linked = await deps.forTenant(tenantId, (db) =>
        current(db)
          // A person's number keeps chats from its first one on, before it is linked.
          .where((eb) => eb.or([eb('connectedAt', 'is not', null), eb('userId', 'is not', null)]))
          .execute(),
      );
      for (const { id, userId } of linked) {
        if (
          userId === null ||
          (await deps.forTenant(tenantId, (db) => maySpeakForStores(db, { tenantId, userId })))
        ) {
          await checkLink(deps, sealer, whatsappHealth, tenantId, id);
        } else await endPersonal(deps, tenantId, { id, userId });
      }
    } catch (error) {
      console.error('whatsapp link check failed', { tenantId, error });
    }
  }
}

async function checkLink(
  deps: LinkDeps & Pick<ServerDeps, 'pushDelivery'>,
  sealer: SecretSealer,
  whatsappHealth: NonNullable<ServerDeps['whatsappHealth']>,
  tenantId: string,
  id: string,
): Promise<void> {
  // Before the key is read, so a key saved meanwhile is newer.
  const askedAt = deps.now();
  const account = await dualhookAccount({ forTenant: deps.forTenant, sealer }, { tenantId, id });
  if (account === null) return;
  const health = await whatsappHealth(account);
  if (health === 'unknown') return;
  const down = await deps.forTenant(tenantId, (db) =>
    wentDown(db, id, askedAt, () =>
      db
        .updateTable('whatsappConnections')
        .set({ healthy: health === 'works', healthAt: askedAt })
        .where('id', '=', id)
        .where('disconnectedAt', 'is', null)
        // What WhatsApp said meanwhile is newer.
        .where((eb) => eb.or([eb('healthAt', 'is', null), eb('healthAt', '<', String(askedAt))]))
        .execute(),
    ),
  );
  await tellDown(deps, tenantId, down);
}

/** How long after a start the first look is, so a server started often still looks. */
const FIRST_LOOK_MS = 60_000;

export function startLinkChecks(deps: ServerDeps, everyMs = HOUR_MS): () => void {
  const look = () => {
    checkLinks(deps).catch((error: unknown) => console.error('whatsapp link check failed', error));
  };
  const first = setTimeout(look, FIRST_LOOK_MS);
  const timer = setInterval(look, everyMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
