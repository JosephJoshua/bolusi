// Fan-out: who a push reaches, and dispatch (api/04-push §3, §6). This is the SEC-RT-04 push leg —
// fan-out NEVER exceeds pull scope (api/01-sync §4.3): a device must not learn, even via a data-only
// `sync` wake, that another tenant or an out-of-scope store has activity (security-guide §9.1).
//
//   sync     → active devices whose PULL SCOPE covers the accepted op (tenant + store match, or a
//              tenant-wide op) AND that have no live realtime connection (the poke already covers
//              connected devices, api/04-push §6), coalesced to ≤ 1 per device per 60 s.
//   conflict → every active device of the conflict's store.
//   device   → active devices whose CURRENT PERSON holds `auth.device_read` at the store of the
//              device the alert is about (owner devices): the owner of a personal phone, or whoever
//              is signed in on a shared one (currentPeople).
//   browser  → (category `device`) a person's new browser waits: devices of the people who may
//              approve it (`auth.device_enroll` at its store), not the person who asked.
//   summary  → the same, for the owners who ask Tanya AI and read supplier bills.
//   approval → devices of the request's store whose current person can decide it (not the asker).
//   answer   → (category `approval`) the asker of a request someone else approved or rejected, on
//              the request's store's devices where they are the current person.
//   reminder → the person who set it with Tanya AI, wherever they are the current person.
//   part     → devices of the store whose current person holds a servisan waiting for a part that
//              just came into the store's stock (a supplier delivery, a Kiriman's arrival).
//
// Dispatch is POST-COMMIT, fire-and-forget (api/04-push §6): a sender that throws never fails the
// triggering request, and a push failure is logged, never surfaced as a sync error. The trigger
// functions below are wired into the server composition by task 134: `sendSyncWake` runs off the
// sync-push accept path (deps.pokeHub subscription in app.ts, post-commit), `sendConflictSurfaced`
// is `deps.onConflictSurfaced`'s default (deps.ts), and `sendDeviceAlert` fires from BOTH the
// revocation hook (app.ts → revocationHooks) and the anomaly hook (`deps.onDeviceAnomaly`, fired
// post-commit by the push pipeline). They receive a `PushDeliveryDeps` built once in `resolveDeps`.
import {
  allowanceCovers,
  PLATFORM_OP,
  PLATFORM_PERMISSION,
  type ReadScopeRegistry,
} from '@bolusi/core';
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { approvalKinds } from '@bolusi/modules';
import { APPROVAL_ENTITY, APPROVAL_OP, decisionNeeds } from '@bolusi/modules/approvals';
import { AHEAD_PERMISSIONS, REPAIR_PERMISSION, ticketsAwaitingParts } from '@bolusi/modules/repair';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import type { Locale } from '@bolusi/i18n';
import type { Kysely } from 'kysely';

import type { AuthDirectory } from '../auth/directory.js';
import { usableOnDevice } from '../auth/person-sessions.js';
import { chatPushTargets } from '../chat/service.js';
import {
  allowanceWithDirectory,
  evaluateWithDirectory,
  hasPermission,
  loadUserDirectory,
  storesGranting,
} from '../auth/permissions.js';
import type { SurfacedConflict } from '../sync/conflict-detection.js';
import {
  composeAhead,
  composeAnswer,
  composeApproval,
  composeChat,
  composeConflict,
  composeDevice,
  composeDeviceRequest,
  composeBooking,
  composeOrder,
  composePart,
  composePrice,
  composeMessageLimit,
  composeReminder,
  composeReorder,
  composeSummary,
  composeSync,
  resolveLocale,
  type ComposedPush,
  type PUSH_CATEGORIES,
  type OutgoingPush,
} from './payload.js';
import type { PushPort } from './port.js';
import { invalidateFromTickets, scheduleReceiptPoll, type ReceiptScheduler } from './receipts.js';
import { PERM } from '../identity/permissions.js';
import { deviceReadSet } from '../sync/read-set.js';

/** api/02-auth §... permission a `device`-category recipient's user must hold (api/04-push §3). */
const DEVICE_READ = 'auth.device_read';

/** Who is told the evening summary is ready: owners, who ask Tanya AI and read supplier bills. */
const SUMMARY_READERS = [PLATFORM_PERMISSION.aiAsk, PURCHASING_PERMISSION.bills];

/** At most one `sync` push per device per this window (api/04-push §6). */
export const SYNC_COALESCE_MS = 60_000;

/**
 * Which devices currently hold a live WS/SSE connection (api/04-push §6). `sync` is NOT sent to a
 * connected device; the realtime poke already covers it. The realtime hub is the registry
 * (deps.ts); `NO_LIVE_CONNECTIONS` is for tests.
 */
export interface LiveConnectionRegistry {
  isConnected(deviceId: string): boolean;
}

export const NO_LIVE_CONNECTIONS: LiveConnectionRegistry = { isConnected: () => false };

/** Per-device `sync` coalescing (api/04-push §6): admit ≤ 1 send per device per `SYNC_COALESCE_MS`. */
export interface SyncCoalescer {
  /** True (and records the send) if this device may receive a `sync` push now; false within window. */
  admit(deviceId: string, nowMs: number): boolean;
}

export class InMemorySyncCoalescer implements SyncCoalescer {
  readonly #lastSentAt = new Map<string, number>();

  admit(deviceId: string, nowMs: number): boolean {
    const last = this.#lastSentAt.get(deviceId);
    if (last !== undefined && nowMs - last < SYNC_COALESCE_MS) return false;
    this.#lastSentAt.set(deviceId, nowMs);
    return true;
  }
}

export interface PushDeliveryLog {
  readonly kind: 'dispatch_failed';
  readonly category: string;
  readonly tenantId: string;
  readonly error: string;
}

/** Everything the trigger functions need — injected so tests bind `FakePushPort`, a fake registry,
 *  a controllable coalescer/scheduler, and a fake clock. */
export interface PushDeliveryDeps {
  readonly forTenant: ForTenant;
  readonly pushPort: PushPort;
  readonly liveConnections: LiveConnectionRegistry;
  readonly coalescer: SyncCoalescer;
  readonly receiptScheduler: ReceiptScheduler;
  readonly now: () => number;
  readonly logger?: (event: PushDeliveryLog) => void;
}

interface Recipient {
  readonly deviceId: string;
  readonly token: string;
  readonly locale: string | null;
  /** A browser's subscription, when the device is a browser of the web back office. */
  readonly web?: OutgoingPush['web'];
}

/** A store's device with its token: what its read set is worked out from. */
interface StoreRecipient extends Recipient {
  readonly storeId: string | null;
  readonly personalUserId: string | null;
}

/** Active devices with a registered token whose pull scope covers an op with `opStoreId`
 *  (api/01-sync §4.3): a tenant-wide op (`opStoreId = null`) reaches every device; a store op
 *  reaches only that store's devices. Store-less/system devices do NOT match a specific store. */
async function scopedRecipients(db: TenantDb, opStoreId: string | null): Promise<StoreRecipient[]> {
  let q = db
    .selectFrom('pushTokens as pt')
    .innerJoin('devices as d', 'd.id', 'pt.deviceId')
    .leftJoin('userPrefs as up', 'up.userId', 'pt.userId')
    .select([
      'pt.deviceId as deviceId',
      'pt.expoPushToken as token',
      'up.locale as locale',
      'd.storeId as storeId',
      'd.personalUserId as personalUserId',
    ])
    .where('d.status', '=', 'active');
  if (opStoreId !== null) q = q.where('d.storeId', '=', opStoreId);
  return q.execute();
}

/** The read permissions of the changes a conflict is about (the pull sends it with them alone). */
async function conflictReads(
  db: TenantDb,
  conflictId: string,
  readScope: ReadScopeRegistry,
): Promise<readonly string[]> {
  const detection = await db
    .selectFrom('operations')
    .select('payload')
    .where('type', '=', PLATFORM_OP.conflictDetected)
    .where('entityId', '=', conflictId)
    .executeTakeFirst();
  const payload = detection?.payload as { opAId?: string; opBId?: string } | undefined;
  const ids = [payload?.opAId, payload?.opBId].filter((id): id is string => id !== undefined);
  if (ids.length === 0) return [];
  const subjects = await db
    .selectFrom('operations')
    .select('type')
    .where('id', 'in', ids)
    .execute();
  const reads = new Set<string>();
  for (const { type } of subjects) {
    const read = readScope.readPermissionFor(type);
    if (typeof read === 'string') reads.add(read);
  }
  return [...reads];
}

/** Build outgoing messages from recipients + a per-recipient composer. */
function outgoing(
  recipients: readonly Recipient[],
  compose: (r: Recipient) => ComposedPush,
): OutgoingPush[] {
  return recipients.map((r) => ({
    to: r.token,
    deviceId: r.deviceId,
    push: compose(r),
    ...(r.web === undefined ? {} : { web: r.web }),
  }));
}

/**
 * Dispatch a set of messages post-commit, fire-and-forget (api/04-push §6). Sends, invalidates dead
 * tokens from tickets immediately, and schedules the delayed receipt poll. Any throw is caught and
 * logged — it NEVER propagates to the triggering request.
 */
async function dispatch(
  deps: PushDeliveryDeps,
  tenantId: string,
  category: string,
  messages: readonly OutgoingPush[],
): Promise<boolean> {
  if (messages.length === 0) return true;
  let tickets: Awaited<ReturnType<PushDeliveryDeps['pushPort']['send']>>;
  try {
    tickets = await deps.pushPort.send(messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category,
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
  // Sent: what follows is bookkeeping about the tickets, and a failure there does not unsend it.
  try {
    const pending = await invalidateFromTickets(deps.forTenant, tenantId, tickets);
    scheduleReceiptPoll(deps, tenantId, pending);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category,
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return true;
}

/**
 * `sync` wake (api/04-push §3): an op (in store `opStoreId`, or tenant-wide when null) was accepted.
 * Targets in-scope devices with no live connection, coalesced per device. Data-only — no business
 * data, no title/body. Called by task 16's sync-accept path.
 */
export async function sendSyncWake(
  deps: PushDeliveryDeps,
  params: { tenantId: string; opStoreId: string | null },
): Promise<void> {
  try {
    const nowMs = deps.now();
    const recipients = await deps.forTenant(params.tenantId, (db) =>
      scopedRecipients(db, params.opStoreId),
    );
    const eligible = recipients.filter(
      (r) =>
        !deps.liveConnections.isConnected(r.deviceId) && deps.coalescer.admit(r.deviceId, nowMs),
    );
    await dispatch(
      deps,
      params.tenantId,
      'sync',
      outgoing(eligible, () => composeSync()),
    );
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'sync',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `conflict` surfaced (api/04-push §3; 03-state-machines §7). Targets every active device of the
 * conflict's store (a tenant-wide conflict — `storeId = null` — reaches every device). `deps.ts`
 * binds this as `onConflictSurfaced`'s default (task 134); the push pipeline fires it once per
 * surfaced conflict, AFTER the push transaction commits (pipeline.ts). Conflict detection itself is
 * enabled by a `SystemKeyStore` (SYSTEM_KEY_DIR); with detection off, nothing surfaces and this
 * never runs.
 */
export async function sendConflictSurfaced(
  deps: PushDeliveryDeps,
  conflict: SurfacedConflict,
  readScope: ReadScopeRegistry,
): Promise<void> {
  try {
    const recipients = await deps.forTenant(conflict.tenantId, async (db) => {
      // Only to devices that may read the changes it is about: the same devices its record syncs to.
      const needed = await conflictReads(db, conflict.conflictId, readScope);
      const all = await scopedRecipients(db, conflict.storeId);
      const kept: Recipient[] = [];
      for (const r of all) {
        const reads = new Set(await deviceReadSet(db, conflict.tenantId, r, readScope));
        if (needed.every((read) => reads.has(read))) kept.push(r);
      }
      return kept;
    });
    const messages = outgoing(recipients, (r) =>
      composeConflict(conflict.conflictId, resolveLocale(localeRow(r))),
    );
    await dispatch(deps, conflict.tenantId, 'conflict', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'conflict',
      tenantId: conflict.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `device` alert (api/04-push §3): a device anomaly/revocation about `aboutDeviceId`. Targets active
 * devices whose current person may read that device, as the device list decides it: holding
 * `auth.device_read` at the store of the device the alert is about, or tenant-wide for a device with
 * no store. A shared device nobody is signed in on gets none. The anomaly path calls this.
 */
export async function sendDeviceAlert(
  deps: PushDeliveryDeps,
  params: { tenantId: string; aboutDeviceId: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const about = await db
        .selectFrom('devices')
        .select('storeId')
        .where('id', '=', params.aboutDeviceId)
        .executeTakeFirst();
      const storeId = about?.storeId ?? null;
      const eligible: PersonRecipient[] = [];
      for (const c of await currentPeople(db, deps.now())) {
        const granted = await storesGranting(db, {
          userId: c.userId,
          tenantId: params.tenantId,
          permissionId: DEVICE_READ,
        });
        if (granted.tenantWide || (storeId !== null && granted.storeIds.includes(storeId))) {
          eligible.push(c);
        }
      }
      return outgoing(eligible, (r) =>
        composeDevice(params.aboutDeviceId, resolveLocale(localeRow(r))),
      );
    });
    await dispatch(deps, params.tenantId, 'device', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'device',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * A person's new browser asks to be approved (owner decision 2026-12-13): tells the devices whose
 * current person may approve it, holding `auth.device_enroll` at the request's store, as the waiting
 * list on Perangkat decides it. The person who asked is not told.
 */
export async function sendDeviceRequested(
  deps: PushDeliveryDeps,
  params: { tenantId: string; requestId: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const request = await db
        .selectFrom('deviceRequests')
        .select(['storeId', 'userId', 'deviceId', 'status'])
        .where('id', '=', params.requestId)
        .executeTakeFirst();
      if (request === undefined || request.status !== 'pending') return [];
      const approvers: PersonRecipient[] = [];
      for (const c of await currentPeople(db, deps.now())) {
        if (c.userId === request.userId) continue;
        const granted = await storesGranting(db, {
          userId: c.userId,
          tenantId: params.tenantId,
          permissionId: PERM.deviceEnroll,
        });
        if (granted.storeIds.includes(request.storeId)) approvers.push(c);
      }
      return outgoing(approvers, (r) =>
        composeDeviceRequest(request.deviceId, resolveLocale(localeRow(r))),
      );
    });
    await dispatch(deps, params.tenantId, 'device', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'device',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** A device with a token and the person it is for at the moment. */
interface PersonRecipient extends Recipient {
  readonly userId: string;
  readonly storeId: string | null;
  /** Someone's own phone, which goes with them to every store they work at. */
  readonly personal: boolean;
}

/**
 * Active devices with a token or a browser's subscription, each with the person it is for at the
 * moment: the owner of a personal phone or browser,
 * or on a shared device whoever is signed in there (their live person session, the latest one).
 * A shared device nobody is signed in on gets none. The token's registrant is not read: on a shared
 * device that is whoever registered it last, who may have signed out since.
 */
async function currentPeople(
  db: TenantDb,
  now: number,
  storeId?: string,
): Promise<PersonRecipient[]> {
  let q = db
    .selectFrom('pushTokens as pt')
    .innerJoin('devices as d', 'd.id', 'pt.deviceId')
    .select([
      'pt.deviceId as deviceId',
      'pt.expoPushToken as token',
      'd.storeId as storeId',
      'd.personalUserId as personalUserId',
    ])
    .where('d.status', '=', 'active');
  if (storeId !== undefined) q = q.where('d.storeId', '=', storeId);
  // Browsers of the web back office: each is its person's own, told by Web Push (web-push.ts).
  let browsers = db
    .selectFrom('webPushSubscriptions as w')
    .innerJoin('devices as d', 'd.id', 'w.deviceId')
    .select([
      'w.deviceId as deviceId',
      'w.endpoint as endpoint',
      'w.p256dh as p256dh',
      'w.auth as auth',
      'd.storeId as storeId',
      'd.personalUserId as personalUserId',
    ])
    .where('d.status', '=', 'active');
  if (storeId !== undefined) browsers = browsers.where('d.storeId', '=', storeId);
  const devices: (Omit<PersonRecipient, 'locale' | 'userId' | 'personal'> & {
    readonly personalUserId: string | null;
  })[] = [
    ...(await q.execute()),
    ...(await browsers.execute()).map((b) => ({
      deviceId: b.deviceId,
      token: b.endpoint,
      storeId: b.storeId,
      personalUserId: b.personalUserId,
      web: { endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth },
    })),
  ];
  const shared = devices.filter((d) => d.personalUserId === null).map((d) => d.deviceId);
  const sessions =
    shared.length === 0
      ? []
      : await db
          .selectFrom('personSessions')
          .select(['deviceId', 'userId'])
          .where('deviceId', 'in', shared)
          .where('revokedAt', 'is', null)
          .where('expiresAt', '>', String(now))
          .orderBy('createdAt', 'desc')
          .execute();
  const signedIn = new Map<string, string>();
  for (const session of sessions) {
    if (!signedIn.has(session.deviceId)) signedIn.set(session.deviceId, session.userId);
  }
  const people: Omit<PersonRecipient, 'locale'>[] = [];
  for (const d of devices) {
    const userId = d.personalUserId ?? signedIn.get(d.deviceId);
    if (userId !== undefined) {
      const personal = d.personalUserId !== null;
      people.push({
        deviceId: d.deviceId,
        token: d.token,
        storeId: d.storeId,
        userId,
        personal,
        ...(d.web === undefined ? {} : { web: d.web }),
      });
    }
  }
  const userIds = [...new Set(people.map((p) => p.userId))];
  const prefs =
    userIds.length === 0
      ? []
      : await db
          .selectFrom('userPrefs')
          .select(['userId', 'locale'])
          .where('userId', 'in', userIds)
          .execute();
  const localeOf = new Map(prefs.map((p) => [p.userId, p.locale]));
  return people.map((p) => ({ ...p, locale: localeOf.get(p.userId) ?? null }));
}

/**
 * Active devices whose CURRENT person (`currentPeople`) holds every one of `permissionIds` in that
 * device's store scope.
 */
async function holderRecipients(
  db: TenantDb,
  tenantId: string,
  now: number,
  permissionIds: readonly string[],
): Promise<Recipient[]> {
  const eligible: Recipient[] = [];
  for (const c of await currentPeople(db, now)) {
    let holds = true;
    for (const permissionId of permissionIds) {
      holds =
        holds &&
        (await hasPermission(db, {
          userId: c.userId,
          tenantId,
          storeId: c.storeId,
          permissionId,
        }));
    }
    if (holds) eligible.push(c);
  }
  return eligible;
}

/**
 * `summary` (docs/ai.md, "Evening summary"): the store day `day` is ready. Targets the owners'
 * devices: a current person who may ask Tanya AI and reads supplier bills (the owner mark Beranda
 * lands on), in that device's store.
 */
export async function sendSummaryReady(
  deps: PushDeliveryDeps,
  params: { tenantId: string; day: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) =>
      outgoing(await holderRecipients(db, params.tenantId, deps.now(), SUMMARY_READERS), (r) =>
        composeSummary(params.day, resolveLocale(localeRow(r))),
      ),
    );
    await dispatch(deps, params.tenantId, 'summary', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'summary',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** How long a new request waits before it is told, so one answered at once is never told. */
export const APPROVAL_PUSH_DELAY_MS = 30_000;

/**
 * How long a claim keeps a request for the server telling it. Past it with the request still untold
 * (the send failed, or the server stopped between claiming and sending), the sweep tells it again.
 */
export const APPROVAL_PUSH_LEASE_MS = 2 * 60_000;

/**
 * `approval` (docs/architecture.md, "Push notifications"): request `requestId` was accepted. Tells it
 * after `APPROVAL_PUSH_DELAY_MS`, off the request path. A restart within the delay loses this timer,
 * and the sweep (`sendDueApprovalPushes`) tells the request instead. Each request is claimed for
 * `APPROVAL_PUSH_LEASE_MS` before it is told, and marked told only once the push went out, so it is
 * told once, and a send that failed is tried again.
 */
export function scheduleApprovalPush(
  deps: PushDeliveryDeps,
  params: { tenantId: string; requestId: string },
): void {
  deps.receiptScheduler.schedule(APPROVAL_PUSH_DELAY_MS, () => sendApprovalRequested(deps, params));
}

/**
 * Tell a waiting request to the people who can decide it, as Perlu dicek reads it (approvals
 * `decisionNeeds`): not the asker, holding the decision's and its command's permission at the
 * request's store, within their limit for what approving counts, and working there. The devices of
 * that store whose current person is such a decider (`currentPeople`), and such a decider's own phone
 * wherever it is kept: an owner of several stores answers from it by opening the request's store (a
 * store visit), which the tap does, so the push names that store. A shared device of another store
 * is not told: its decisions belong to its own store. A request no longer waiting, or whose record
 * moved on, is told to nobody.
 */
export async function sendApprovalRequested(
  deps: PushDeliveryDeps,
  params: { tenantId: string; requestId: string },
): Promise<void> {
  try {
    const now = deps.now();
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      // Claimed first, in the transaction that reads who to tell: the timer and the sweep, or two
      // servers, never both tell it. A claim whose lease ran out untold is taken over.
      const claimed = await db
        .insertInto('approvalPushes')
        .values({
          tenantId: params.tenantId,
          requestId: params.requestId,
          claimedAt: now,
          toldAt: null,
        })
        .onConflict((oc) =>
          oc
            .columns(['tenantId', 'requestId'])
            .doUpdateSet({ claimedAt: now })
            .where('approvalPushes.toldAt', 'is', null)
            .where('approvalPushes.claimedAt', '<=', String(now - APPROVAL_PUSH_LEASE_MS)),
        )
        .returning('requestId')
        .executeTakeFirst();
      if (claimed === undefined) return null;
      const request = await db
        .selectFrom('approvalRequests')
        .select(['storeId', 'kind', 'inputJson', 'basis', 'amount', 'status', 'requestedBy'])
        .where('id', '=', params.requestId)
        .executeTakeFirst();
      if (request === undefined) return [];
      const scope = { tenantId: params.tenantId, storeId: request.storeId };
      const needs = await decisionNeeds(
        db as unknown as Kysely<never>,
        scope,
        approvalKinds,
        request,
        now,
      );
      if (needs === null) return [];
      const deciders: Recipient[] = [];
      for (const c of await currentPeople(db, deps.now())) {
        if (c.storeId !== request.storeId && !c.personal) continue;
        if (c.userId === request.requestedBy) continue;
        if (!(await usableOnDevice(db, { storeId: request.storeId }, c.userId))) continue;
        const directory = await loadUserDirectory(db, params.tenantId, c.userId);
        const query = { userId: c.userId, tenantId: params.tenantId, storeId: request.storeId };
        const holds = needs.permissions.every(
          (permissionId) => evaluateWithDirectory(directory, { ...query, permissionId }).allowed,
        );
        const covers = allowanceCovers(
          allowanceWithDirectory(directory, { ...query, permissionId: needs.limitedBy }),
          needs.counted,
        );
        if (holds && covers) deciders.push(c);
      }
      return outgoing(deciders, (r) =>
        composeApproval(params.requestId, request.storeId, resolveLocale(localeRow(r))),
      );
    });
    if (messages === null) return;
    // Told only once it went out (or there was nobody to tell); otherwise the lease runs out and
    // the sweep tries again.
    if (!(await dispatch(deps, params.tenantId, 'approval', messages))) return;
    await deps.forTenant(params.tenantId, (db) =>
      db
        .updateTable('approvalPushes')
        .set({ toldAt: deps.now() })
        .where('requestId', '=', params.requestId)
        .where('claimedAt', '=', String(now))
        .execute(),
    );
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'approval',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Request `requestId` was approved or rejected: tells whoever asked for it, on the devices of its
 * store where they are the current person, while they still work there.
 */
export async function sendApprovalAnswered(
  deps: PushDeliveryDeps,
  params: { tenantId: string; requestId: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const request = await db
        .selectFrom('approvalRequests')
        .select(['storeId', 'status', 'requestedBy', 'decidedBy'])
        .where('id', '=', params.requestId)
        .executeTakeFirst();
      if (request === undefined) return [];
      const { storeId, status, requestedBy, decidedBy } = request;
      if (status !== 'approved' && status !== 'rejected') return [];
      if (decidedBy === requestedBy) return [];
      if (!(await usableOnDevice(db, { storeId }, requestedBy))) return [];
      const theirs = (await currentPeople(db, deps.now(), storeId)).filter(
        (person) => person.userId === requestedBy,
      );
      return outgoing(theirs, (r) => composeAnswer(params.requestId, resolveLocale(localeRow(r))));
    });
    await dispatch(deps, params.tenantId, 'approval', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'approval',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `part` (owner decision 2026-12-09): `itemIds` came into `storeId`'s stock. Tells the technician
 * holding each of the store's servisan waiting for one of them, on the devices of that store they are
 * the current person of, while they still work there. One push per servisan.
 */
export async function sendPartArrived(
  deps: PushDeliveryDeps,
  params: { tenantId: string; storeId: string; itemIds: readonly string[] },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const waiting = await ticketsAwaitingParts(
        db as unknown as Parameters<typeof ticketsAwaitingParts>[0],
        { tenantId: params.tenantId, storeId: params.storeId },
        params.itemIds,
      );
      if (waiting.length === 0) return [];
      const people = await currentPeople(db, deps.now(), params.storeId);
      const out: OutgoingPush[] = [];
      for (const ticket of waiting) {
        if (!(await usableOnDevice(db, { storeId: params.storeId }, ticket.technicianId))) continue;
        const theirs = people.filter((p) => p.userId === ticket.technicianId);
        out.push(
          ...outgoing(theirs, (r) => composePart(ticket.ticketId, resolveLocale(localeRow(r)))),
        );
      }
      return out;
    });
    await dispatch(deps, params.tenantId, 'part', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'part',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * A customer agreed to or declined a price change on their status page: told to whoever asked for
 * the change and the servisan's technician, on the devices they can use in its store.
 */
export async function sendPriceAnswered(
  deps: PushDeliveryDeps,
  params: {
    tenantId: string;
    storeId: string;
    ticketId: string;
    userIds: readonly string[];
  },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const people = await currentPeople(db, deps.now(), params.storeId);
      const out: OutgoingPush[] = [];
      for (const userId of new Set(params.userIds)) {
        if (!(await usableOnDevice(db, { storeId: params.storeId }, userId))) continue;
        const theirs = people.filter((p) => p.userId === userId);
        out.push(
          ...outgoing(theirs, (r) => composePrice(params.ticketId, resolveLocale(localeRow(r)))),
        );
      }
      return out;
    });
    await dispatch(deps, params.tenantId, 'price', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'price',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Tell everyone who may do `permissionId` in a store, on the devices they use there. */
async function tellHolders(
  deps: PushDeliveryDeps,
  params: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly permissionId: string;
    readonly category: (typeof PUSH_CATEGORIES)[number];
  },
  compose: (locale: Locale) => ComposedPush,
): Promise<void> {
  const { tenantId, storeId, permissionId, category } = params;
  try {
    const messages = await deps.forTenant(tenantId, async (db) => {
      const holders: Recipient[] = [];
      for (const person of await currentPeople(db, deps.now(), storeId)) {
        const { userId } = person;
        if (await hasPermission(db, { userId, tenantId, storeId, permissionId })) {
          holders.push(person);
        }
      }
      return outgoing(holders, (r) => compose(resolveLocale(localeRow(r))));
    });
    await dispatch(deps, tenantId, category, messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category,
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `order` (Joseph 2026-12-16): a reseller ordered from their link, or agreed to the store's
 * penawaran. Told to whoever sells in that store.
 */
export function sendLinkOrder(
  deps: PushDeliveryDeps,
  params: {
    tenantId: string;
    storeId: string;
    quoteId: string;
    kind: 'ordered' | 'agreed';
  },
): Promise<void> {
  const { tenantId, storeId, quoteId, kind } = params;
  return tellHolders(
    deps,
    { tenantId, storeId, permissionId: SALES_PERMISSION.sell, category: 'order' },
    (locale) => composeOrder(quoteId, kind, locale),
  );
}

/**
 * `booking`: a customer asked for a booking on the store's page. Told to whoever takes phones in
 * there, who answers it in Janji servis.
 */
export function sendBookingRequested(
  deps: PushDeliveryDeps,
  params: { tenantId: string; storeId: string; bookingId: string },
): Promise<void> {
  const { tenantId, storeId, bookingId } = params;
  return tellHolders(
    deps,
    { tenantId, storeId, permissionId: REPAIR_PERMISSION.intake, category: 'booking' },
    (locale) => composeBooking(bookingId, locale),
  );
}

/**
 * `reorder` (smart reordering): parts of a store will run out before a new order could arrive. Told
 * to whoever buys for that store (Belanja sparepart).
 */
export function sendReorderNeeded(
  deps: PushDeliveryDeps,
  params: { tenantId: string; storeId: string },
): Promise<void> {
  const { tenantId, storeId } = params;
  return tellHolders(
    deps,
    { tenantId, storeId, permissionId: PURCHASING_PERMISSION.buy, category: 'reorder' },
    (locale) => composeReorder(storeId, locale),
  );
}

/**
 * `ahead`: the money of the whole business is expected to run short (ahead-push.ts). Told to whoever
 * may read that forecast in every store, since the shortage is of all of them together.
 */
export async function sendShortageAhead(
  deps: PushDeliveryDeps,
  { tenantId }: { readonly tenantId: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(tenantId, async (db) => {
      const stores = await db.selectFrom('stores').select('id').execute();
      const reads = new Map<string, boolean>();
      const readsAll = async (userId: string): Promise<boolean> => {
        for (const { id: storeId } of stores) {
          for (const permissionId of AHEAD_PERMISSIONS) {
            if (!(await hasPermission(db, { userId, tenantId, storeId, permissionId }))) {
              return false;
            }
          }
        }
        return stores.length > 0;
      };
      const readers: Recipient[] = [];
      for (const person of await currentPeople(db, deps.now())) {
        if (!reads.has(person.userId)) {
          reads.set(person.userId, await readsAll(person.userId));
        }
        if (reads.get(person.userId) === true) readers.push(person);
      }
      return outgoing(readers, (r) => composeAhead(resolveLocale(localeRow(r))));
    });
    await dispatch(deps, tenantId, 'ahead', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'ahead',
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `messages` (automatic WhatsApp): a store's messages used 80% of their monthly limit, or all of
 * it, and stopped. Told to whoever sets that limit.
 */
export function sendMessageLimit(
  deps: PushDeliveryDeps,
  params: { tenantId: string; storeId: string; usedUp: boolean },
): Promise<void> {
  const { tenantId, storeId, usedUp } = params;
  return tellHolders(
    deps,
    {
      tenantId,
      storeId,
      permissionId: REPAIR_PERMISSION.setUncollectedDays,
      category: 'messages',
    },
    (locale) => composeMessageLimit(storeId, usedUp, locale),
  );
}

/**
 * `chat`: a message was sent in a conversation, or made a task for someone. Told to the people
 * `chatPushTargets` names (or the one the task is for), on every device they are the current
 * person of. The push carries the conversation's id only.
 */
export async function sendChatMessage(
  deps: PushDeliveryDeps,
  params: {
    tenantId: string;
    conversationId: string;
    messageId: string;
    /** The message was made a task for this person: they alone are told, in a task's words. */
    taskFor?: string | undefined;
  },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) => {
      const targets =
        params.taskFor === undefined
          ? await chatPushTargets(db, params.messageId)
          : [{ userId: params.taskFor, about: 'task' as const }];
      if (targets.length === 0) return [];
      const people = await currentPeople(db, deps.now());
      return targets.flatMap((target) =>
        outgoing(
          people.filter((person) => person.userId === target.userId),
          (r) => composeChat(params.conversationId, target.about, resolveLocale(localeRow(r))),
        ),
      );
    });
    await dispatch(deps, params.tenantId, 'chat', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'chat',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * `reminder`: a reminder the person set with Tanya AI came. Told to them alone, on every device they
 * are the current person of. The push carries its conversation's id only.
 */
export async function sendReminder(
  deps: PushDeliveryDeps,
  params: { tenantId: string; userId: string; conversationId: string },
): Promise<void> {
  try {
    const messages = await deps.forTenant(params.tenantId, async (db) =>
      outgoing(
        (await currentPeople(db, deps.now())).filter((one) => one.userId === params.userId),
        (r) => composeReminder(params.conversationId, resolveLocale(localeRow(r))),
      ),
    );
    await dispatch(deps, params.tenantId, 'reminder', messages);
  } catch (err) {
    deps.logger?.({
      kind: 'dispatch_failed',
      category: 'reminder',
      tenantId: params.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** How far back the sweep looks for a request nobody was told about: past it, it is left to Perlu dicek. */
export const APPROVAL_PUSH_LOOKBACK_MS = 24 * 60 * 60_000;

export interface ApprovalSweepDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  readonly pushDelivery: PushDeliveryDeps;
}

/**
 * Tell every request still waiting that the server took more than `APPROVAL_PUSH_DELAY_MS` ago and
 * nobody was told about: its timer was lost to a restart, or its send failed and its claim's lease
 * ran out. One business's trouble never stops the others.
 */
export async function sendDueApprovalPushes(deps: ApprovalSweepDeps): Promise<void> {
  const delivery = deps.pushDelivery;
  const now = delivery.now();
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const due = await delivery.forTenant(tenantId, (db) =>
        db
          .selectFrom('approvalRequests as r')
          .innerJoin('operations as o', (join) =>
            join
              .onRef('o.tenantId', '=', 'r.tenantId')
              .onRef('o.entityId', '=', 'r.id')
              .on('o.entityType', '=', APPROVAL_ENTITY)
              .on('o.type', '=', APPROVAL_OP.requested),
          )
          .leftJoin('approvalPushes as p', (join) =>
            join.onRef('p.tenantId', '=', 'r.tenantId').onRef('p.requestId', '=', 'r.id'),
          )
          .select('r.id')
          .where('r.status', '=', 'waiting')
          .where((eb) =>
            eb.or([
              eb('p.requestId', 'is', null),
              eb.and([
                eb('p.toldAt', 'is', null),
                eb('p.claimedAt', '<=', String(now - APPROVAL_PUSH_LEASE_MS)),
              ]),
            ]),
          )
          .where('o.receivedAt', '<=', String(now - APPROVAL_PUSH_DELAY_MS))
          .where('o.receivedAt', '>=', String(now - APPROVAL_PUSH_LOOKBACK_MS))
          .execute(),
      );
      for (const { id } of due) await sendApprovalRequested(delivery, { tenantId, requestId: id });
    } catch (error) {
      delivery.logger?.({
        kind: 'dispatch_failed',
        category: 'approval',
        tenantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

/** Sweeps every `APPROVAL_PUSH_DELAY_MS` until stopped; one sweep at a time. */
export function startApprovalPushSweep(
  deps: ApprovalSweepDeps,
  everyMs = APPROVAL_PUSH_DELAY_MS,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueApprovalPushes(deps)
      .catch((error: unknown) => console.error('approval push sweep failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** `resolveLocale` takes `{ locale } | undefined`; a null projection value means "no pref". */
function localeRow(r: Recipient): { locale: string } | undefined {
  return r.locale === null ? undefined : { locale: r.locale };
}
