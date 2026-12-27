// Fan-out scope + token lifecycle (api/04-push §3, §6, §8). Real PG16 (devices/push_tokens/user_prefs
// + RLS via appForTenant), FakePushPort (NO real Expo — CLAUDE.md §6), fake clock + a capturing
// receipt scheduler. The SEC-RT-04 push leg lives here (security-guide §9.2). Assertions read the
// WHOLE captured send-set (T-14), never a sample.
import { PLATFORM_PERMISSION, registerModules } from '@bolusi/core';
import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from '@bolusi/modules/money';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_CONFLICT_KEY, REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { eveningTenantsQuery } from '@bolusi/db-server';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { sendDueSummaries } from '../../../src/ai/summary-push.js';

import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendAccountNews,
  sendConflictSurfaced,
  sendDeviceAlert,
  sendDeviceRequested,
  sendSyncWake,
  type LiveConnectionRegistry,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { SERVER_MODULES } from '../../../src/deps.js';
import { validateComposedPush } from '../../../src/push/payload.js';
import { FakePushPort } from '../../../src/push/port.js';
import { RECEIPT_POLL_DELAY_MS, type ReceiptScheduler } from '../../../src/push/receipts.js';
import { detUuid, expoToken, makePushHarness, type PushHarness } from '../../helpers/push.js';

const READ_SCOPE = registerModules(SERVER_MODULES).operations;

let h: PushHarness;
let port: FakePushPort;

/** Records scheduled tasks so the ≥ 15 min receipt poll runs on demand under fake timers. */
class CapturingScheduler implements ReceiptScheduler {
  readonly scheduled: { delayMs: number; task: () => Promise<void> }[] = [];
  schedule(delayMs: number, task: () => Promise<void>): void {
    this.scheduled.push({ delayMs, task });
  }
  async runAll(): Promise<void> {
    for (const s of this.scheduled) await s.task();
    this.scheduled.length = 0;
  }
}
let scheduler: CapturingScheduler;

function deps(overrides: Partial<PushDeliveryDeps> = {}): PushDeliveryDeps {
  return {
    forTenant: h.testDb.appForTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: scheduler,
    now: () => h.clock.now(),
    ...overrides,
  };
}

/** Tokens actually sent, sorted — the whole set. */
function sentTokens(): string[] {
  return port.allSent.map((m) => m.to).sort();
}

beforeAll(async () => {
  h = await makePushHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
  scheduler = new CapturingScheduler();
});

test('SEC-RT-04 (push leg): tenant-B activity and tenant-A other-store activity → zero pushes to a store-1 device', async () => {
  const a1 = await h.seedDevice('rt04-a');
  const store2 = await h.seedStore(a1.tenantId, 'rt04-a-s2');
  const a2 = await h.seedDeviceInTenant('rt04-a2', { tenantId: a1.tenantId, storeId: store2 });
  const b = await h.seedDevice('rt04-b');
  const tokA1 = expoToken('rt04-a-tok');
  const tokA2 = expoToken('rt04-a2-tok');
  const tokB = expoToken('rt04-b-tok');
  await h.seedPushToken({
    tenantId: a1.tenantId,
    deviceId: a1.deviceId,
    userId: a1.userId,
    token: tokA1,
  });
  await h.seedPushToken({
    tenantId: a1.tenantId,
    deviceId: a2.deviceId,
    userId: a2.userId,
    token: tokA2,
  });
  await h.seedPushToken({
    tenantId: b.tenantId,
    deviceId: b.deviceId,
    userId: b.userId,
    token: tokB,
  });

  // Activity in tenant B: nothing reaches tenant A at all.
  await sendSyncWake(deps(), { tenantId: b.tenantId, opStoreId: b.storeId });
  expect(sentTokens()).toEqual([tokB]);

  // Activity in tenant A's OTHER store (store 2): the store-1 device receives nothing.
  port = new FakePushPort();
  await sendSyncWake(deps(), { tenantId: a1.tenantId, opStoreId: store2 });
  expect(sentTokens()).toEqual([tokA2]);
  expect(sentTokens()).not.toContain(tokA1);
});

test('sync targets in-scope devices, excludes live-connected devices, is data-only', async () => {
  const d1 = await h.seedDevice('sync-a');
  const d2 = await h.seedDeviceInTenant('sync-a2', { tenantId: d1.tenantId, storeId: d1.storeId });
  const t1 = expoToken('sync-a-tok');
  const t2 = expoToken('sync-a2-tok');
  await h.seedPushToken({ tenantId: d1.tenantId, deviceId: d1.deviceId, token: t1 });
  await h.seedPushToken({ tenantId: d1.tenantId, deviceId: d2.deviceId, token: t2 });

  // d2 holds a live realtime connection → excluded (the poke already covers it).
  const live: LiveConnectionRegistry = { isConnected: (id) => id === d2.deviceId };
  await sendSyncWake(deps({ liveConnections: live }), {
    tenantId: d1.tenantId,
    opStoreId: d1.storeId,
  });

  expect(sentTokens()).toEqual([t1]);
  // Data-only: no title/body/channelId on the wire.
  const sent = port.allSent[0]!;
  expect(sent.push).toEqual({ data: { category: 'sync' } });
});

test('sync coalesces to at most one push per device per 60s', async () => {
  const d1 = await h.seedDevice('coalesce');
  const t1 = expoToken('coalesce-tok');
  await h.seedPushToken({ tenantId: d1.tenantId, deviceId: d1.deviceId, token: t1 });
  const shared = deps({ coalescer: new InMemorySyncCoalescer() });
  h.clock.set(1_700_100_000_000);

  await sendSyncWake(shared, { tenantId: d1.tenantId, opStoreId: d1.storeId });
  h.clock.advance(30_000);
  await sendSyncWake(shared, { tenantId: d1.tenantId, opStoreId: d1.storeId }); // within 60s → coalesced
  expect(port.sends).toHaveLength(1);

  h.clock.advance(31_000); // now > 60s since the first send
  await sendSyncWake(shared, { tenantId: d1.tenantId, opStoreId: d1.storeId });
  expect(port.sends).toHaveLength(2);
});

test('a flagged record tells whoever finds it in Perlu dicek at its store, wherever their own phone is kept', async () => {
  const owner = await h.seedDevice('conf');
  const { tenantId } = owner;
  const storeId = owner.storeId!;
  const other = await h.seedStore(tenantId, 'conf-other');
  // Everyone reads the money; only some may mark a flag checked.
  const reads = [REPAIR_PERMISSION.read, MONEY_PERMISSION.read, PLATFORM_PERMISSION.conflictView];
  const checks = [...reads, PLATFORM_PERMISSION.conflictAcknowledge, MONEY_PERMISSION.refund];
  const grants: Record<string, readonly string[]> = {
    // Kept at the other store, but works at this one too.
    'conf-far': checks,
    // Reads it, and may not check it.
    'conf-cashier': reads,
    // Checks flags, and does not read the money.
    'conf-tech': [...checks.filter((id) => id !== MONEY_PERMISSION.read)],
    // Made the change it is about.
    'conf-author': checks,
  };
  await h.grantPermissions({ tenantId, userId: owner.userId, storeId }, checks);
  const phones = new Map([['conf', owner]]);
  for (const [seed, permissions] of Object.entries(grants)) {
    const phone = await h.seedDeviceInTenant(seed, {
      tenantId,
      storeId: seed === 'conf-far' ? other : storeId,
    });
    await h.grantPermissions({ tenantId, userId: phone.userId, storeId }, permissions);
    phones.set(seed, phone);
  }
  // Checks flags at the other store only.
  const elsewhere = await h.seedDeviceInTenant('conf-else', { tenantId, storeId: other });
  await h.grantPermissions({ tenantId, userId: elsewhere.userId, storeId: other }, checks);
  phones.set('conf-else', elsewhere);
  for (const [seed, phone] of phones) {
    await h.seedPushToken({
      tenantId,
      deviceId: phone.deviceId,
      userId: phone.userId,
      token: expoToken(seed),
      personal: true,
    });
  }
  // The store's PC with nobody signed in.
  const counter = await h.seedDeviceInTenant('conf-pc', { tenantId, storeId });
  await h.seedPushToken({ tenantId, deviceId: counter.deviceId, userId: owner.userId });

  const flagged = (seed: string, conflictKey: string) =>
    h.seedConflict({
      tenantId,
      storeId,
      seed,
      conflictKey,
      authors: [phones.get('conf-author')!.userId],
    });
  const conflictId = await flagged('c1', MONEY_CONFLICT_KEY.beforeCount);
  const surfaced = { tenantId, storeId, category: 'conflict' } as const;
  await sendConflictSurfaced(deps(), { ...surfaced, conflictId }, READ_SCOPE);

  expect(sentTokens()).toEqual([expoToken('conf'), expoToken('conf-far')].sort());
  const sent = port.allSent[0]!;
  if (!('channelId' in sent.push)) throw new Error('expected a visible push');
  expect(sent.push.channelId).toBe('bolusi.conflict');
  expect(sent.push.data).toEqual({
    category: 'conflict',
    route: 'conflicts',
    params: { conflictId, storeId },
  });
  expect(validateComposedPush(sent.push).success).toBe(true);

  // Two changes to one servisan at the same time: Perlu dicek does not list them, so nobody is told.
  port = new FakePushPort();
  await sendConflictSurfaced(
    deps(),
    { ...surfaced, conflictId: await flagged('c2', REPAIR_CONFLICT_KEY.outcome) },
    READ_SCOPE,
  );
  expect(port.allSent).toEqual([]);
});

test('device targets only phones whose person holds auth.device_read; a shared phone nobody is signed in on gets none', async () => {
  const owner = await h.seedDevice('dev-owner');
  const staff = await h.seedDeviceInTenant('dev-staff', {
    tenantId: owner.tenantId,
    storeId: owner.storeId,
  });
  const nulluser = await h.seedDeviceInTenant('dev-null', {
    tenantId: owner.tenantId,
    storeId: owner.storeId,
  });
  const tOwner = expoToken('dev-owner-tok');
  const tStaff = expoToken('dev-staff-tok');
  const tNull = expoToken('dev-null-tok');
  await h.seedPushToken({
    tenantId: owner.tenantId,
    deviceId: owner.deviceId,
    userId: owner.userId,
    token: tOwner,
    personal: true,
  });
  await h.seedPushToken({
    tenantId: owner.tenantId,
    deviceId: staff.deviceId,
    userId: staff.userId,
    token: tStaff,
    personal: true,
  });
  await h.seedPushToken({
    tenantId: owner.tenantId,
    deviceId: nulluser.deviceId,
    userId: null,
    token: tNull,
  });
  await h.grantDeviceRead({
    tenantId: owner.tenantId,
    userId: owner.userId,
    storeId: owner.storeId,
  });

  const aboutDeviceId = staff.deviceId;
  await sendDeviceAlert(deps(), { tenantId: owner.tenantId, aboutDeviceId });

  expect(sentTokens()).toEqual([tOwner]); // only the device_read holder
  const sent = port.allSent[0]!;
  if (!('channelId' in sent.push)) throw new Error('expected a visible push');
  expect(sent.push.channelId).toBe('bolusi.device');
  expect(sent.push.data).toEqual({
    category: 'device',
    route: 'devices',
    params: { deviceId: aboutDeviceId },
  });
});

test('device alerts reach who may read that device: store B managers hear nothing about store A', async () => {
  const managerA = await h.seedDevice('dev-store-a');
  const storeB = await h.seedStore(managerA.tenantId, 'dev-store-b');
  const managerB = await h.seedDeviceInTenant('dev-store-b-mgr', {
    tenantId: managerA.tenantId,
    storeId: storeB,
  });
  const owner = await h.seedDeviceInTenant('dev-store-owner', {
    tenantId: managerA.tenantId,
    storeId: storeB,
  });
  const counterA = await h.seedDeviceInTenant('dev-store-a-pc', {
    tenantId: managerA.tenantId,
    storeId: managerA.storeId,
  });
  const tokens = {
    a: expoToken('dev-store-a-tok'),
    b: expoToken('dev-store-b-tok'),
    owner: expoToken('dev-store-owner-tok'),
  };
  for (const [ctx, token] of [
    [managerA, tokens.a],
    [managerB, tokens.b],
    [owner, tokens.owner],
  ] as const) {
    await h.seedPushToken({
      tenantId: ctx.tenantId,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      token,
      personal: true,
    });
    if (ctx !== owner) {
      await h.grantDeviceRead({ tenantId: ctx.tenantId, userId: ctx.userId, storeId: ctx.storeId });
    }
  }
  // The owner reads devices tenant-wide, so hears about every store's.
  const ownerRole = detUuid('dev-store-owner:role');
  await h.db
    .insertInto('roles')
    .values({
      id: ownerRole,
      tenantId: owner.tenantId,
      name: 'owner-wide',
      scopeType: 'tenant',
      createdAt: 1,
    })
    .execute();
  await h.db
    .insertInto('rolePermissions')
    .values({ tenantId: owner.tenantId, roleId: ownerRole, permissionId: 'auth.device_read' })
    .execute();
  await h.db
    .insertInto('userRoles')
    .values({ tenantId: owner.tenantId, userId: owner.userId, roleId: ownerRole, storeId: null })
    .execute();

  await sendDeviceAlert(deps(), { tenantId: managerA.tenantId, aboutDeviceId: counterA.deviceId });
  expect(sentTokens()).toEqual([tokens.a, tokens.owner].sort());

  port = new FakePushPort();
  await sendDeviceAlert(deps(), { tenantId: managerA.tenantId, aboutDeviceId: managerB.deviceId });
  expect(sentTokens()).toEqual([tokens.b, tokens.owner].sort());
});

test('a browser waiting for approval tells who may approve it there, not the asker nor other stores', async () => {
  const owner = await h.seedDevice('req-owner');
  const asker = await h.seedDeviceInTenant('req-asker', {
    tenantId: owner.tenantId,
    storeId: owner.storeId,
  });
  const reader = await h.seedDeviceInTenant('req-reader', {
    tenantId: owner.tenantId,
    storeId: owner.storeId,
  });
  const storeB = await h.seedStore(owner.tenantId, 'req-store-b');
  const ownerB = await h.seedDeviceInTenant('req-owner-b', {
    tenantId: owner.tenantId,
    storeId: storeB,
  });
  const tokens = {
    owner: expoToken('req-owner-tok'),
    asker: expoToken('req-asker-tok'),
    reader: expoToken('req-reader-tok'),
    ownerB: expoToken('req-owner-b-tok'),
  };
  for (const [ctx, token] of [
    [owner, tokens.owner],
    [asker, tokens.asker],
    [reader, tokens.reader],
    [ownerB, tokens.ownerB],
  ] as const) {
    await h.seedPushToken({
      tenantId: ctx.tenantId,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      token,
      personal: true,
    });
  }
  // The owner of each store may approve browsers there; the asker could too, but asked; a person
  // who only reads devices may not.
  for (const ctx of [owner, asker, ownerB]) {
    await h.grantPermissions({ tenantId: ctx.tenantId, userId: ctx.userId, storeId: ctx.storeId }, [
      'auth.device_enroll',
    ]);
  }
  await h.grantDeviceRead({
    tenantId: reader.tenantId,
    userId: reader.userId,
    storeId: reader.storeId,
  });
  const requestId = detUuid('req-request');
  const browserId = detUuid('req-browser');
  const storeId = owner.storeId;
  if (storeId === null) throw new Error('the owner seeds a store');
  await h.db
    .insertInto('deviceRequests')
    .values({
      id: requestId,
      tenantId: owner.tenantId,
      storeId,
      userId: asker.userId,
      deviceId: browserId,
      deviceName: 'Chrome di Windows',
      signingKeyPublic: 'key',
      platform: 'web',
      appVersion: '1.0.0',
      claimHash: 'hash',
      status: 'pending',
      requestedAt: 1n,
    })
    .execute();

  await sendDeviceRequested(deps(), { tenantId: owner.tenantId, requestId });

  expect(sentTokens()).toEqual([tokens.owner]);
  const sent = port.allSent[0]!;
  expect(validateComposedPush(sent.push).success).toBe(true);
  if (!('channelId' in sent.push)) throw new Error('expected a visible push');
  expect(sent.push.channelId).toBe('bolusi.device');
  expect(sent.push.title).toBe('Browser menunggu persetujuan');
  expect(sent.push.data).toEqual({
    category: 'device',
    route: 'devices',
    params: { deviceId: browserId },
  });

  // Decided already: nobody is told.
  port = new FakePushPort();
  await h.db
    .updateTable('deviceRequests')
    .set({ status: 'refused' })
    .where('id', '=', requestId)
    .execute();
  await sendDeviceRequested(deps(), { tenantId: owner.tenantId, requestId });
  expect(sentTokens()).toEqual([]);
});

test('news about an account reaches its own other devices; a forgotten PIN replaced, the other owners too', async () => {
  const anna = await h.seedDevice('acc-anna');
  const at = { tenantId: anna.tenantId, storeId: anna.storeId };
  const annaPc = await h.seedDeviceInTenant('acc-anna-pc', at);
  const owner = await h.seedDeviceInTenant('acc-owner', at);
  const staff = await h.seedDeviceInTenant('acc-staff', at);
  const tokens = {
    anna: expoToken('acc-anna-tok'),
    annaPc: expoToken('acc-anna-pc-tok'),
    owner: expoToken('acc-owner-tok'),
    staff: expoToken('acc-staff-tok'),
  };
  for (const [ctx, userId, token] of [
    [anna, anna.userId, tokens.anna],
    [annaPc, anna.userId, tokens.annaPc],
    [owner, owner.userId, tokens.owner],
    [staff, staff.userId, tokens.staff],
  ] as const) {
    await h.seedPushToken({
      tenantId: ctx.tenantId,
      deviceId: ctx.deviceId,
      userId,
      token,
      personal: true,
    });
  }
  await h.grantPermissions({ ...at, userId: owner.userId }, ['auth.user_edit']);

  const news = { tenantId: anna.tenantId, userId: anna.userId, deviceId: anna.deviceId };
  await sendAccountNews(deps(), { ...news, kind: 'pinChanged' });
  expect(sentTokens()).toEqual([tokens.annaPc]);
  expect(validateComposedPush(port.allSent[0]!.push).success).toBe(true);

  port = new FakePushPort();
  await sendAccountNews(deps(), { ...news, kind: 'pinRecovered' });
  expect(sentTokens()).toEqual([tokens.annaPc, tokens.owner].sort());
});

test('a revoked device / a device with no token receives nothing', async () => {
  const active = await h.seedDevice('rev-active');
  const revoked = await h.seedDeviceInTenant('rev-gone', {
    tenantId: active.tenantId,
    storeId: active.storeId,
  });
  const tokenless = await h.seedDeviceInTenant('rev-tokenless', {
    tenantId: active.tenantId,
    storeId: active.storeId,
  });
  const tActive = expoToken('rev-active-tok');
  await h.seedPushToken({ tenantId: active.tenantId, deviceId: active.deviceId, token: tActive });
  await h.seedPushToken({
    tenantId: active.tenantId,
    deviceId: revoked.deviceId,
    token: expoToken('rev-gone-tok'),
  });
  await h.revokeDevice(revoked.deviceId); // status → revoked
  expect(await h.countTokens(tokenless.deviceId)).toBe(0); // precondition: no push_tokens row

  await sendSyncWake(deps(), { tenantId: active.tenantId, opStoreId: active.storeId });
  expect(sentTokens()).toEqual([tActive]); // only the active, token-bearing device
});

test('DeviceNotRegistered in a TICKET deletes the row immediately (api/04-push §8)', async () => {
  const d = await h.seedDevice('dnr-ticket');
  const tok = expoToken('dnr-ticket-tok');
  await h.seedPushToken({ tenantId: d.tenantId, deviceId: d.deviceId, token: tok });
  port.ticketErrors.set(tok, 'DeviceNotRegistered');

  await sendSyncWake(deps(), { tenantId: d.tenantId, opStoreId: d.storeId });
  expect(await h.countTokens(d.deviceId)).toBe(0); // deleted right away
});

test('DeviceNotRegistered in a delayed RECEIPT deletes the row (≥15min, fake timers)', async () => {
  const d = await h.seedDevice('dnr-receipt');
  const tok = expoToken('dnr-receipt-tok');
  await h.seedPushToken({ tenantId: d.tenantId, deviceId: d.deviceId, token: tok });
  port.scriptReceiptError(tok, 'DeviceNotRegistered'); // the OK ticket's receipt reports it later

  await sendSyncWake(deps(), { tenantId: d.tenantId, opStoreId: d.storeId });
  expect(await h.countTokens(d.deviceId)).toBe(1); // ticket was OK — not yet deleted
  expect(scheduler.scheduled).toHaveLength(1);
  expect(scheduler.scheduled[0]!.delayMs).toBe(RECEIPT_POLL_DELAY_MS);

  await scheduler.runAll(); // the ≥15min poll fires
  expect(await h.countTokens(d.deviceId)).toBe(0);
});

test('a healthy send keeps the row and other per-message errors do NOT delete it', async () => {
  const d = await h.seedDevice('keep');
  const tok = expoToken('keep-tok');
  await h.seedPushToken({ tenantId: d.tenantId, deviceId: d.deviceId, token: tok });
  port.ticketErrors.set(tok, 'MessageTooBig'); // an error, but NOT DeviceNotRegistered

  await sendSyncWake(deps(), { tenantId: d.tenantId, opStoreId: d.storeId });
  expect(await h.countTokens(d.deviceId)).toBe(1); // row kept
});

test('a sender that throws never fails the trigger (fire-and-forget, post-commit)', async () => {
  const d = await h.seedDevice('throw');
  await h.seedPushToken({
    tenantId: d.tenantId,
    deviceId: d.deviceId,
    token: expoToken('throw-tok'),
  });
  port.throwOnNextSend = true;
  const logs: unknown[] = [];

  // Must RESOLVE, not reject — a push failure is never a sync error (api/04-push §6).
  await expect(
    sendSyncWake(deps({ logger: (e) => logs.push(e) }), {
      tenantId: d.tenantId,
      opStoreId: d.storeId,
    }),
  ).resolves.toBeUndefined();
  expect(logs).toEqual([expect.objectContaining({ kind: 'dispatch_failed', category: 'sync' })]);
});

test('the evening summary is told once a day at closing, to owners who ask Tanya AI only', async () => {
  const owner = await h.seedDevice('summary-owner');
  const manager = await h.seedDeviceInTenant('summary-manager', {
    tenantId: owner.tenantId,
    storeId: owner.storeId,
  });
  const tOwner = expoToken('summary-owner-tok');
  await h.seedPushToken({
    tenantId: owner.tenantId,
    deviceId: owner.deviceId,
    userId: owner.userId,
    token: tOwner,
    personal: true,
  });
  await h.seedPushToken({
    tenantId: owner.tenantId,
    deviceId: manager.deviceId,
    userId: manager.userId,
    token: expoToken('summary-manager-tok'),
    personal: true,
  });
  const where = { tenantId: owner.tenantId, storeId: owner.storeId };
  await h.grantPermissions({ ...where, userId: owner.userId }, [
    PLATFORM_PERMISSION.aiAsk,
    PURCHASING_PERMISSION.bills,
  ]);
  // A Manajer asks Tanya AI too, but is not told: the evening summary is the owner's.
  await h.grantPermissions({ ...where, userId: manager.userId }, [PLATFORM_PERMISSION.aiAsk]);
  const summaryDeps = {
    authDirectory: {
      // The production statement, run on the test's own handle.
      findEveningTenants: async () =>
        (await eveningTenantsQuery().execute(h.db)).rows.map((row) => row.tenantId),
    },
    forTenant: h.testDb.appForTenant,
    pushDelivery: deps(),
    now: () => h.clock.now(),
  };
  // 6 December 2026, 21:59 WIT (12:59 UTC): not closing time yet.
  h.clock.set(Date.UTC(2026, 11, 6, 12, 59));
  await sendDueSummaries(summaryDeps);
  expect(port.allSent).toHaveLength(0);

  h.clock.set(Date.UTC(2026, 11, 6, 13, 0));
  await sendDueSummaries(summaryDeps);
  expect(sentTokens()).toEqual([tOwner]);
  const sent = port.allSent[0]!;
  if (!('channelId' in sent.push)) throw new Error('expected a visible push');
  expect(sent.push.channelId).toBe('bolusi.summary');
  // The day only, never a figure.
  expect(sent.push.data).toEqual({
    category: 'summary',
    route: 'summary',
    params: { day: '2026-12-06' },
  });
  expect(validateComposedPush(sent.push).success).toBe(true);

  // Told once: a later look (or a second server) finds the day claimed.
  h.clock.set(Date.UTC(2026, 11, 6, 14, 30));
  await sendDueSummaries(summaryDeps);
  expect(port.allSent).toHaveLength(1);
});
