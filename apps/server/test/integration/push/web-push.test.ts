// Web Push for the back office in a browser (owner decision 2026-12-16), against real PG16: the
// key a browser subscribes with, its subscription bound to its own device and only at a browser
// push service, a push reaching it as a browser message, and the subscription gone with the device.
import { createECDH } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { PERM } from '../../../src/identity/permissions.js';
import {
  InMemorySyncCoalescer,
  NO_LIVE_CONNECTIONS,
  sendDeviceRequested,
  sendSyncWake,
  type PushDeliveryDeps,
} from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { FakePushPort } from '../../../src/push/port.js';
import { deleteTokenForDevice } from '../../../src/push/receipts.js';
import { readError } from '../../helpers/http.js';
import {
  detUuid,
  makePushHarness,
  type DeviceContext,
  type PushHarness,
} from '../../helpers/push.js';

const PUBLIC_KEY = (() => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return ecdh.getPublicKey().toString('base64url');
})();

let h: PushHarness;
let port: FakePushPort;

beforeAll(async () => {
  h = await makePushHarness({ webPushPublicKey: PUBLIC_KEY });
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  port = new FakePushPort();
});

function deps(): PushDeliveryDeps {
  return {
    forTenant: h.testDb.appForTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: { schedule: () => undefined },
    now: () => h.clock.now(),
  };
}

function subscription(seed: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${seed}`,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: Buffer.alloc(16, seed.length).toString('base64url'),
  };
}

function request(method: string, path: string, ctx?: DeviceContext, body?: unknown): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ctx !== undefined) headers.Authorization = ctx.auth;
  return new Request(`http://push.test/v1/push/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** A person's own browser, as a personal device of theirs. */
async function browserOf(seed: string, tenant?: { tenantId: string; storeId: string | null }) {
  const ctx =
    tenant === undefined ? await h.seedDevice(seed) : await h.seedDeviceInTenant(seed, tenant);
  await h.db
    .updateTable('devices')
    .set({ personalUserId: ctx.userId })
    .where('id', '=', ctx.deviceId)
    .execute();
  return ctx;
}

async function subscriptionOf(deviceId: string) {
  return h.db
    .selectFrom('webPushSubscriptions')
    .select(['endpoint', 'p256dh', 'auth'])
    .where('deviceId', '=', deviceId)
    .executeTakeFirst();
}

test('a device reads the key browsers subscribe with; without a bearer, nothing', async () => {
  const ctx = await browserOf('wp-key');
  const res = await h.app.request(request('GET', 'web-key', ctx));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ publicKey: PUBLIC_KEY });
  expect((await h.app.request(request('GET', 'web-key'))).status).toBe(401);
});

test('a browser keeps one subscription, replaced when it subscribes again', async () => {
  const ctx = await browserOf('wp-keep');
  const first = subscription('keep-1');
  expect((await h.app.request(request('PUT', 'web-subscription', ctx, first))).status).toBe(200);
  expect(await subscriptionOf(ctx.deviceId)).toEqual(first);
  const second = subscription('keep-2');
  expect((await h.app.request(request('PUT', 'web-subscription', ctx, second))).status).toBe(200);
  expect(await subscriptionOf(ctx.deviceId)).toEqual(second);
  const all = await h.db
    .selectFrom('webPushSubscriptions')
    .select('id')
    .where('deviceId', '=', ctx.deviceId)
    .execute();
  expect(all).toHaveLength(1);
});

test('a store’s shared device holds none: its people come and go', async () => {
  const shared = await h.seedDevice('wp-shared');
  const res = await h.app.request(
    request('PUT', 'web-subscription', shared, subscription('shared')),
  );
  expect(res.status).toBe(403);
  expect((await readError(res)).error.code).toBe('PERMISSION_DENIED');
  expect(await subscriptionOf(shared.deviceId)).toBeUndefined();
});

test('an address that is not a browser push service is refused: the server posts nowhere else', async () => {
  const ctx = await browserOf('wp-ssrf');
  for (const endpoint of [
    'https://10.0.0.5/hook',
    'https://metadata.google.internal/x',
    'https://fcm.googleapis.com.evil.example/x',
    'http://fcm.googleapis.com/fcm/send/x',
  ]) {
    const res = await h.app.request(
      request('PUT', 'web-subscription', ctx, { ...subscription('ssrf'), endpoint }),
    );
    expect(res.status).toBe(422);
  }
  expect(await subscriptionOf(ctx.deviceId)).toBeUndefined();
});

test('the same browser signed in again takes its subscription along; turning it off removes it', async () => {
  const before = await browserOf('wp-again-1');
  const after = await browserOf('wp-again-2', {
    tenantId: before.tenantId,
    storeId: before.storeId,
  });
  const sub = subscription('again');
  await h.app.request(request('PUT', 'web-subscription', before, sub));
  await h.app.request(request('PUT', 'web-subscription', after, sub));
  expect(await subscriptionOf(before.deviceId)).toBeUndefined();
  expect(await subscriptionOf(after.deviceId)).toEqual(sub);
  expect((await h.app.request(request('DELETE', 'web-subscription', after))).status).toBe(204);
  expect(await subscriptionOf(after.deviceId)).toBeUndefined();
});

test('an owner’s browser is told of a browser waiting for approval, as a browser message', async () => {
  const owner = await browserOf('wp-owner');
  await h.grantPermissions(
    { tenantId: owner.tenantId, userId: owner.userId, storeId: owner.storeId },
    [PERM.deviceEnroll],
  );
  const sub = subscription('owner');
  await h.app.request(request('PUT', 'web-subscription', owner, sub));
  const asker = detUuid('wp-asker:user');
  await h.db
    .insertInto('users')
    .values({
      id: asker,
      tenantId: owner.tenantId,
      name: 'Manajer',
      status: 'active',
      createdAt: 1,
    })
    .execute();
  const requestId = detUuid('wp-request');
  await h.db
    .insertInto('deviceRequests')
    .values({
      id: requestId,
      tenantId: owner.tenantId,
      storeId: owner.storeId!,
      userId: asker,
      deviceId: detUuid('wp-request:device'),
      deviceName: 'Chrome di Windows',
      signingKeyPublic: 'pub',
      platform: 'web',
      appVersion: '1.0.0',
      claimHash: 'wp-claim',
      status: 'pending',
      requestedAt: 1,
    })
    .execute();

  await sendDeviceRequested(deps(), { tenantId: owner.tenantId, requestId });
  expect(port.allSent).toEqual([
    expect.objectContaining({
      deviceId: owner.deviceId,
      to: sub.endpoint,
      web: sub,
      push: expect.objectContaining({ data: expect.objectContaining({ route: 'devices' }) }),
    }),
  ]);
});

test('a browser never gets the silent sync wake: it must show what it gets', async () => {
  const ctx = await browserOf('wp-sync');
  await h.app.request(request('PUT', 'web-subscription', ctx, subscription('sync')));
  await sendSyncWake(deps(), { tenantId: ctx.tenantId, opStoreId: ctx.storeId });
  expect(port.allSent).toEqual([]);
});

test('a gone subscription and a signed-out browser leave no row behind', async () => {
  const gone = await browserOf('wp-gone');
  await h.app.request(request('PUT', 'web-subscription', gone, subscription('gone')));
  await deleteTokenForDevice(h.testDb.appForTenant, gone.tenantId, gone.deviceId);
  expect(await subscriptionOf(gone.deviceId)).toBeUndefined();

  const out = await browserOf('wp-out');
  await h.app.request(request('PUT', 'web-subscription', out, subscription('out')));
  const res = await h.app.request(
    new Request('http://push.test/v1/devices/me/sign-out', {
      method: 'POST',
      headers: { Authorization: out.auth },
    }),
  );
  expect(res.status).toBe(200);
  expect(await subscriptionOf(out.deviceId)).toBeUndefined();
});
