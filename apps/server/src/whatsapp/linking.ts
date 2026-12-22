// Linking a store's own WhatsApp number through Dualhook, and looking after the link.
//
// 1. An owner types the store's number. Bolusi makes the number's own address (incoming.ts) and the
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
import { whatsAppNumber } from '@bolusi/modules/repair';
import type { WhatsAppNumber } from '@bolusi/schemas';

import type { ActingUser } from '../auth/acting-user.js';
import { hasPermission, requirePermission } from '../auth/permissions.js';
import { isUniqueViolation } from '../db-errors.js';
import type { ServerDeps } from '../deps.js';
import { ApiError } from '../errors.js';
import { PermissionDeniedError } from '../identity/denial-audit.js';
import { TENANT_ADMIN_PERMISSION } from '../identity/permissions.js';
import type { SecretSealer } from '../qris/seal.js';
import { uuidv7 } from '../uuidv7.js';

import type { DualhookAccount } from './dualhook.js';
import { webhookSecretContext, webhookVerifyToken } from './incoming.js';
import type { WhatsAppConnectionRef } from './port.js';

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
): Promise<WhatsAppNumber | null> {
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
    const { publicUrl, whatsappSealer } = ready(deps);
    requireHere(acting, storeId);
    const row = await current(db).where('storeId', '=', storeId).executeTakeFirst();
    if (row === undefined) return null;
    const number = view(tenantId, row, publicUrl, whatsappSealer);
    return acting.provesDecisions ? number : { ...number, setup: null };
  });
}

/** Starts linking a store's number, or corrects the number while it has not been heard from. */
export async function startLinking(
  deps: LinkDeps,
  acting: ActingUser,
  asked: { readonly storeId: string; readonly phoneNumber: string },
): Promise<WhatsAppNumber> {
  const { tenantId } = acting;
  const phoneNumber = whatsAppNumber(asked.phoneNumber);
  if (phoneNumber === null) throw new ApiError('VALIDATION_FAILED');
  return deps
    .forTenant(tenantId, async (db) => {
      await requireOwner(db, acting);
      const { publicUrl, whatsappSealer } = ready(deps);
      const { storeId } = asked;
      requireHere(acting, storeId);
      const store = await db
        .selectFrom('stores')
        .select('id')
        .where('id', '=', storeId)
        .executeTakeFirst();
      if (store === undefined) throw new ApiError('NOT_FOUND');
      const known = await current(db).where('storeId', '=', storeId).forUpdate().executeTakeFirst();
      if (known !== undefined) {
        if (known.phoneNumber === phoneNumber) {
          return view(tenantId, known, publicUrl, whatsappSealer);
        }
        if (known.phoneNumberId !== null) throw new ApiError('WHATSAPP_ALREADY_LINKED');
        await db
          .updateTable('whatsappConnections')
          .set({ phoneNumber, otherNumber: null })
          .where('id', '=', known.id)
          .execute();
        const corrected = { ...known, phoneNumber, otherNumber: null };
        return view(tenantId, corrected, publicUrl, whatsappSealer);
      }
      const before = await db
        .selectFrom('whatsappConnections')
        .select(['id', 'phoneNumber', 'phoneNumberId', 'webhookSecretSealed'])
        .where('storeId', '=', storeId)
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
        const again = await db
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
            connectedBy: acting.userId,
          })
          .where('id', '=', before.id)
          .returning(COLUMNS)
          .executeTakeFirstOrThrow();
        return view(tenantId, again, publicUrl, whatsappSealer);
      }
      const id = uuidv7(deps.now());
      const row: Row = {
        id,
        storeId,
        phoneNumber,
        connectedAt: null,
        healthy: false,
        phoneNumberId: null,
        otherNumber: null,
        webhookSecretSealed: whatsappSealer.seal(
          randomBytes(32).toString('base64url'),
          webhookSecretContext(tenantId, id),
        ),
      };
      await db
        .insertInto('whatsappConnections')
        .values({ ...row, tenantId, connectedBy: acting.userId })
        .execute();
      return view(tenantId, row, publicUrl, whatsappSealer);
    })
    .catch((error: unknown) => {
      // Two devices started it at once: the other one's is the store's.
      if (isUniqueViolation(error)) throw new ApiError('WHATSAPP_ALREADY_LINKED');
      throw error;
    });
}

const byId = (db: TenantDb, id: string) => current(db).where('id', '=', id);

/** Keeps the number's key once Dualhook takes it; a linked number's key can be replaced. */
export async function saveKey(
  deps: LinkDeps,
  acting: ActingUser,
  id: string,
  apiKey: string,
): Promise<WhatsAppNumber> {
  const { tenantId } = acting;
  const row = await deps.forTenant(tenantId, async (db) => {
    await requireOwner(db, acting);
    const found = await byId(db, id).executeTakeFirst();
    requireHere(acting, found?.storeId ?? null);
    return found!;
  });
  const { publicUrl, whatsappSealer, whatsappHealth } = ready(deps);
  const { phoneNumberId } = row;
  if (phoneNumberId === null) throw new ApiError('WHATSAPP_NOT_HEARD');
  // Outside a transaction: an answer can take seconds.
  const health = await whatsappHealth({ phoneNumberId, apiKey });
  if (health === 'refused') throw new ApiError('WHATSAPP_KEY_REFUSED');
  if (health === 'unknown') throw new ApiError('WHATSAPP_UNAVAILABLE');
  return deps.forTenant(tenantId, async (db) => {
    const saved = await db
      .updateTable('whatsappConnections')
      .set({
        apiKeySealed: whatsappSealer.seal(apiKey, apiKeyContext(tenantId, id)),
        healthy: health === 'works',
        // Newer than an hourly look still under way with the key before it.
        healthAt: deps.now(),
        connectedAt: row.connectedAt ?? deps.now(),
      })
      .where('id', '=', id)
      .where('disconnectedAt', 'is', null)
      .returning(COLUMNS)
      .executeTakeFirst();
    if (saved === undefined) throw new ApiError('NOT_FOUND');
    return view(tenantId, saved, publicUrl, whatsappSealer);
  });
}

/** Ends the link on this side: nothing more is taken from the number or sent from it. */
export async function unlink(deps: LinkDeps, acting: ActingUser, id: string): Promise<void> {
  await deps.forTenant(acting.tenantId, async (db) => {
    await requireOwner(db, acting);
    // One already ended is what was asked: its first answer was lost, or another device did it.
    const row = await db
      .selectFrom('whatsappConnections')
      .select('storeId')
      .where('id', '=', id)
      .executeTakeFirst();
    requireHere(acting, row?.storeId ?? null);
    await db
      .updateTable('whatsappConnections')
      .set({ disconnectedAt: deps.now(), healthy: false, apiKeySealed: null })
      .where('id', '=', id)
      .where('disconnectedAt', 'is', null)
      .execute();
  });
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

type HealthDeps = LinkDeps & Pick<ServerDeps, 'authDirectory'>;

/** Asks after every linked number once. No answer changes nothing. */
export async function checkLinks(deps: HealthDeps): Promise<void> {
  const { whatsappSealer: sealer, whatsappHealth } = ready(deps);
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const linked = await deps.forTenant(tenantId, (db) =>
        current(db).where('connectedAt', 'is not', null).execute(),
      );
      for (const { id } of linked) await checkLink(deps, sealer, whatsappHealth, tenantId, id);
    } catch (error) {
      console.error('whatsapp link check failed', { tenantId, error });
    }
  }
}

async function checkLink(
  deps: HealthDeps,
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
  await deps.forTenant(tenantId, (db) =>
    db
      .updateTable('whatsappConnections')
      .set({ healthy: health === 'works', healthAt: askedAt })
      .where('id', '=', id)
      .where('disconnectedAt', 'is', null)
      // What WhatsApp said meanwhile is newer.
      .where((eb) => eb.or([eb('healthAt', 'is', null), eb('healthAt', '<', String(askedAt))]))
      .execute(),
  );
}

/** How long after a start the first look is, so a server started often still looks. */
const FIRST_LOOK_MS = 60_000;

export function startLinkChecks(deps: HealthDeps, everyMs = HOUR_MS): () => void {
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
