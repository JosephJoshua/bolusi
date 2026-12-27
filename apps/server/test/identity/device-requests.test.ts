// The web back office's browsers for people who do not set devices up (owner decision 2026-12-13):
// an owner gives a Manajer a sign-in, the Manajer's browser asks, an owner approves, and the browser
// collects its registration with the secret it asked with. Real Postgres and real routes.
import { ed25519 } from '@noble/curves/ed25519.js';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { sha256Hex } from '../../src/crypto/index.js';
import { FakePushPort } from '../../src/push/port.js';
import { uuidv7 } from '../../src/uuidv7.js';
import {
  asDecider,
  asPerson,
  login,
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

const BASE = 'http://srv.test';
const NIL_DEVICE = '00000000-0000-0000-0000-000000000000';
const OWNER_LOGIN = 'owner-requests';
const MANAGER_LOGIN = 'rina.manajer';
const MANAGER_PASSWORD = 'Rina-Password-2026';

let h: IdentityHarness;
let pushes: FakePushPort;
beforeEach(async () => {
  pushes = new FakePushPort();
  h = await makeIdentityHarness({ deps: () => ({ pushPort: pushes }) });
});
afterEach(async () => {
  await h.close();
});

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['S'],
    ownerName: 'Olivia',
    ownerLogin: OWNER_LOGIN,
  });
  const storeId = p.storeIds[0] as string;
  const rina = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Rina',
    storeIds: [storeId],
    roleKeys: ['manager'],
  });
  await writeVerifier(rina, p.tenantId);
  const owner = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  return { p, storeId, rina, owner };
}

async function writeVerifier(userId: string, tenantId: string): Promise<void> {
  await h.idb.db
    .insertInto('userPinVerifiers')
    .values({
      userId,
      tenantId,
      algo: 'argon2id',
      salt: Buffer.alloc(16, 1).toString('base64'),
      params: { m: 32768, t: 3, p: 1 } as never,
      hash: Buffer.alloc(32, 2).toString('base64'),
      asOfTimestamp: 1n,
      asOfDeviceId: NIL_DEVICE,
      asOfSeq: 0n,
    })
    .execute();
}

const call = (
  method: string,
  path: string,
  options: { bearer?: string; key?: string; body?: unknown } = {},
): Promise<Response> =>
  Promise.resolve(
    h.app.request(`${BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(options.bearer === undefined ? {} : { Authorization: `Bearer ${options.bearer}` }),
        ...(options.key === undefined ? {} : { 'Idempotency-Key': options.key }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    }),
  );

const setWebLogin = (bearer: string, userId: string, loginIdentifier = MANAGER_LOGIN) =>
  call('PUT', `/v1/users/${userId}/web-login`, {
    bearer,
    body: { loginIdentifier, password: MANAGER_PASSWORD },
  });

function browser(storeId: string) {
  return {
    key: `${uuidv7(h.clock.now())}-${Math.random().toString(36).slice(2)}`,
    body: {
      deviceId: uuidv7(h.clock.now()),
      devicePublicKeyB64: Buffer.from(ed25519.keygen().publicKey).toString('base64'),
      storeId,
      deviceName: 'Chrome di Windows · Rina',
      platform: 'web',
      appVersion: '0.1.0',
    },
  };
}

async function signedInRina(): Promise<{ control: string; body: Record<string, unknown> }> {
  const res = await login(h, MANAGER_LOGIN, MANAGER_PASSWORD);
  expect(res.status).toBe(200);
  return { control: res.body['controlSession'] as string, body: res.body };
}

test('an owner gives a Manajer a sign-in; the Manajer may only ask for a browser', async () => {
  const { owner, rina, storeId } = await setup();
  expect((await setWebLogin(owner, rina)).status).toBe(200);
  const read = await call('GET', `/v1/users/${rina}/web-login`, { bearer: owner });
  expect(await read.json()).toEqual({ loginIdentifier: MANAGER_LOGIN });

  const { body } = await signedInRina();
  expect(body['stores']).toEqual([]);
  expect(body['requestStores']).toEqual([{ id: storeId, name: 'S' }]);
});

test('a new password ends the person’s other sign-ins, keeping the one that changed it', async () => {
  const { owner, rina } = await setup();
  await setWebLogin(owner, rina);
  const elsewhere = (await signedInRina()).control;
  h.clock.advance(1);
  const here = (await signedInRina()).control;
  const works = async (bearer: string) =>
    (await call('GET', '/v1/devices/requests', { bearer })).status !== 401;
  expect([await works(elsewhere), await works(here)]).toEqual([true, true]);

  const changed = await call('POST', '/v1/auth/password', {
    bearer: here,
    body: { currentPassword: MANAGER_PASSWORD, newPassword: 'Rina-Password-2027' },
  });
  expect(changed.status).toBe(200);
  expect([await works(elsewhere), await works(here)]).toEqual([false, true]);

  // An owner giving them a new sign-in ends every one made with the old.
  expect((await setWebLogin(owner, rina)).status).toBe(200);
  expect(await works(here)).toBe(false);
  expect(await works(owner)).toBe(true);
});

test('a password change asked again after its answer was lost reads as done', async () => {
  const { owner, rina } = await setup();
  await setWebLogin(owner, rina);
  const here = (await signedInRina()).control;
  const NEXT = 'Rina-Password-2027';
  const change = async (currentPassword: string, newPassword: string, key?: string) =>
    (
      await call('POST', '/v1/auth/password', {
        bearer: here,
        body: { currentPassword, newPassword, ...(key === undefined ? {} : { key }) },
      })
    ).status;
  const key = uuidv7(h.clock.now());
  // Four mistakes first: the change itself is the fifth try of the day.
  for (let i = 0; i < 4; i += 1) expect(await change('salah-sekali', NEXT, key)).toBe(401);
  expect(await change(MANAGER_PASSWORD, NEXT, key)).toBe(200);
  expect(await change(MANAGER_PASSWORD, NEXT, key)).toBe(200);
  expect((await login(h, MANAGER_LOGIN, NEXT)).status).toBe(200);
  const audit = await h.idb.db
    .selectFrom('identityAudit')
    .select('entityId')
    .where('action', '=', 'password.changed')
    .execute();
  expect(audit).toHaveLength(1);
  // Nothing kept for it holds a password, plain or hashed.
  const kept = await h.idb.db
    .selectFrom('idempotencyKeys')
    .select(['key', 'requestHash', 'responseBody'])
    .execute();
  expect(kept).toStrictEqual([
    {
      key: `password:${rina}:${key}`,
      requestHash: sha256Hex(`password:${rina}:${key}`),
      responseBody: { userId: rina },
    },
  ]);

  // Without that request's key it is a try like any other, and the day's are used up.
  expect(await change(MANAGER_PASSWORD, NEXT, uuidv7(h.clock.now()))).toBe(429);
});

test('the key of a password change opens no guessing at the password', async () => {
  const { owner, rina } = await setup();
  await setWebLogin(owner, rina);
  const here = (await signedInRina()).control;
  const key = uuidv7(h.clock.now());
  const change = async (newPassword: string, asked = key) =>
    (
      await call('POST', '/v1/auth/password', {
        bearer: here,
        body: { currentPassword: MANAGER_PASSWORD, newPassword, key: asked },
      })
    ).status;
  expect(await change('Rina-Password-2027')).toBe(200);
  // The old password under another request is wrong, whatever the new one is.
  expect(await change('Rina-Password-2027', uuidv7(h.clock.now()))).toBe(401);
  const answers: number[] = [];
  for (let i = 0; i < 6; i += 1) answers.push(await change(`tebakan-nomor-${String(i)}`));
  expect(answers).toEqual([401, 401, 401, 429, 429, 429]);
});

test('a new password refuses the browser asked for with the old one', async () => {
  const { owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  expect((await setWebLogin(owner, rina)).status).toBe(200);
  const listed = await call('GET', '/v1/devices/requests', { bearer: owner });
  expect(((await listed.json()) as { requests: unknown[] }).requests).toEqual([]);
  const approve = await call('POST', `/v1/devices/requests/${requestId}/approve`, {
    bearer: owner,
  });
  expect(((await approve.json()) as { status: string }).status).toBe('refused');
});

test('a store owner is not shown a browser only the main owner may approve', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  await call('POST', '/v1/devices/requests', { bearer: control, key: b.key, body: b.body });
  const sam = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Sam',
    storeIds: [storeId],
    roleKeys: ['store_owner'],
  });
  const asSam = await seedControlSession(h, { tenantId: p.tenantId, userId: sam });
  const seen = async (bearer: string) =>
    (
      (await (await call('GET', '/v1/devices/requests', { bearer })).json()) as {
        requests: unknown[];
      }
    ).requests.length;
  expect([await seen(owner), await seen(asSam)]).toEqual([1, 1]);
  // Rina works at a second store too, where Sam has no say.
  const other = uuidv7(h.clock.now());
  await h.idb.db
    .insertInto('stores')
    .values({ id: other, tenantId: p.tenantId, name: 'B', createdAt: 1n } as never)
    .execute();
  await h.idb.db
    .insertInto('userStores')
    .values({ userId: rina, storeId: other, tenantId: p.tenantId } as never)
    .execute();
  const { roleId } = await h.idb.db
    .selectFrom('userRoles')
    .select('roleId')
    .where('userId', '=', rina)
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('userRoles')
    .values({ tenantId: p.tenantId, userId: rina, roleId, storeId: other })
    .execute();
  expect([await seen(owner), await seen(asSam)]).toEqual([1, 0]);
});

test('giving or taking a sign-in from a shared device takes the approval PIN', async () => {
  // A password signs in where the person's decisions are proven, and sets their approval PIN: an
  // owner's sign-in PIN, seen at the counter, must not be enough to hand one out.
  const { p, rina, storeId } = await setup();
  const counter = await seedDevice(h, { tenantId: p.tenantId, storeId, enrolledBy: p.ownerUserId });
  const asOwner = async (method: string, path: string, body?: unknown, decides = false) =>
    h.app.request(`${BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${counter.token}`,
        ...(decides
          ? await asDecider(h, counter.token, p.ownerUserId)
          : await asPerson(h, counter.token, p.ownerUserId)),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;
  const give = { loginIdentifier: MANAGER_LOGIN, password: MANAGER_PASSWORD };

  const signedInOnly = await asOwner('PUT', `/v1/users/${rina}/web-login`, give);
  expect(signedInOnly.status).toBe(403);
  expect(await code(signedInOnly)).toBe('DECISION_PIN_REQUIRED');
  expect((await login(h, MANAGER_LOGIN, MANAGER_PASSWORD)).status).toBe(401);

  expect((await asOwner('PUT', `/v1/users/${rina}/web-login`, give, true)).status).toBe(200);
  expect((await asOwner('GET', `/v1/users/${rina}/web-login`)).status).toBe(200);
  const clear = await asOwner('POST', `/v1/users/${rina}/web-login/clear`);
  expect(await code(clear)).toBe('DECISION_PIN_REQUIRED');
  expect((await asOwner('POST', `/v1/users/${rina}/web-login/clear`, undefined, true)).status).toBe(
    200,
  );
});

test('the browser asks, waits, is approved and collects its own registration once', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);

  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  expect(asked.status).toBe(202);
  const { requestId } = (await asked.json()) as { requestId: string };
  // A reload asks again with the same key and gets the same request back.
  const again = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  expect(await again.json()).toEqual({ requestId, status: 'pending' });

  const claim = { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key };
  const waiting = await call('POST', '/v1/auth/claim', { body: claim });
  expect(waiting.status).toBe(200);
  expect(await waiting.json()).toEqual({ requestId, status: 'pending' });

  const list = await call('GET', '/v1/devices/requests', { bearer: owner });
  expect(((await list.json()) as { requests: unknown[] }).requests).toEqual([
    expect.objectContaining({ id: requestId, userId: rina, userName: 'Rina', platform: 'web' }),
  ]);

  // The Manajer cannot approve their own.
  const self = await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: control });
  expect(self.status).toBe(403);

  const approved = await call('POST', `/v1/devices/requests/${requestId}/approve`, {
    bearer: owner,
  });
  expect(await approved.json()).toEqual({ requestId, status: 'approved' });

  const collected = await call('POST', '/v1/auth/claim', { body: claim });
  expect(collected.status).toBe(201);
  const res = (await collected.json()) as { deviceId: string; deviceToken: string };
  expect(res.deviceId).toBe(b.body.deviceId);
  const device = await h.idb.db
    .selectFrom('devices')
    .select(['personalUserId', 'enrolledBy', 'status', 'storeId'])
    .where('id', '=', b.body.deviceId)
    .executeTakeFirstOrThrow();
  // Rina's own, set up by the owner who approved it.
  expect(device).toEqual({
    personalUserId: rina,
    enrolledBy: p.ownerUserId,
    status: 'active',
    storeId,
  });

  // A lost answer is sent again, the same registration.
  const replay = await call('POST', '/v1/auth/claim', { body: claim });
  expect(((await replay.json()) as { deviceToken: string }).deviceToken).toBe(res.deviceToken);
  // Nothing is waiting any more.
  const after = await call('GET', '/v1/devices/requests', { bearer: owner });
  expect(((await after.json()) as { requests: unknown[] }).requests).toEqual([]);
});

test("asking tells the owner's phone once; a reload asks again without telling again", async () => {
  const { p, owner, rina, storeId } = await setup();
  // The owner's own phone, with its push token.
  const phone = uuidv7(h.clock.now());
  await h.idb.db
    .insertInto('devices')
    .values({
      id: phone,
      tenantId: p.tenantId,
      storeId,
      kind: 'member',
      signingKeyPublic: 'owner-phone',
      enrolledAt: 1,
      personalUserId: p.ownerUserId,
    })
    .execute();
  const token = 'ExponentPushToken[owner-phone-0001]';
  await h.idb.db
    .insertInto('pushTokens')
    .values({
      id: uuidv7(h.clock.now()),
      tenantId: p.tenantId,
      deviceId: phone,
      userId: p.ownerUserId,
      expoPushToken: token,
      updatedAt: 1,
    })
    .execute();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);

  await call('POST', '/v1/devices/requests', { bearer: control, key: b.key, body: b.body });
  await h.deliveries.flush();
  expect(pushes.allSent.map((m) => [m.to, m.push.data])).toEqual([
    [token, { category: 'device', route: 'devices', params: { deviceId: b.body.deviceId } }],
  ]);

  await call('POST', '/v1/devices/requests', { bearer: control, key: b.key, body: b.body });
  await h.deliveries.flush();
  expect(pushes.allSent).toHaveLength(1);
});

test('a refused browser is told so, and a wrong key or business finds nothing', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  await call('POST', `/v1/devices/requests/${requestId}/refuse`, { bearer: owner });
  // The first decision stands.
  const late = await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: owner });
  expect(await late.json()).toEqual({ requestId, status: 'refused' });

  const refused = await call('POST', '/v1/auth/claim', {
    body: { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key },
  });
  expect(await refused.json()).toEqual({ requestId, status: 'refused' });

  const wrongKey = await call('POST', '/v1/auth/claim', {
    body: { tenantId: p.tenantId, deviceId: b.body.deviceId, key: `${b.key}x` },
  });
  expect(wrongKey.status).toBe(404);
  const other = await provision(h, {
    tenantName: 'U',
    storeNames: ['X'],
    ownerName: 'Umar',
    ownerLogin: 'owner-other',
  });
  const wrongBusiness = await call('POST', '/v1/auth/claim', {
    body: { tenantId: other.tenantId, deviceId: b.body.deviceId, key: b.key },
  });
  expect(wrongBusiness.status).toBe(404);
  const registered = await h.idb.db
    .selectFrom('devices')
    .select('id')
    .where('id', '=', b.body.deviceId)
    .executeTakeFirst();
  expect(registered).toBeUndefined();
});

test('a browser that gives up takes its request back, with its own secret only', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  const mine = { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key };
  const waiting = async (): Promise<string[]> => {
    const listed = await call('GET', '/v1/devices/requests', { bearer: owner });
    return ((await listed.json()) as { requests: { id: string }[] }).requests.map((r) => r.id);
  };

  const guessed = await call('POST', '/v1/auth/claim/withdraw', {
    body: { ...mine, key: `${b.key}x` },
  });
  expect(guessed.status).toBe(404);
  expect(await waiting()).toEqual([requestId]);

  const withdrawn = await call('POST', '/v1/auth/claim/withdraw', { body: mine });
  expect(await withdrawn.json()).toEqual({ requestId, status: 'refused' });
  expect(await waiting()).toEqual([]);
  // An owner still looking at the old list cannot open a browser nobody waits for.
  const late = await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: owner });
  expect(await late.json()).toEqual({ requestId, status: 'refused' });
  const claim = await call('POST', '/v1/auth/claim', { body: mine });
  expect(await claim.json()).toEqual({ requestId, status: 'refused' });
});

test('a browser already collected cannot be withdrawn', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: owner });
  const mine = { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key };
  expect((await call('POST', '/v1/auth/claim', { body: mine })).status).toBe(201);

  const withdrawn = await call('POST', '/v1/auth/claim/withdraw', { body: mine });
  expect(await withdrawn.json()).toEqual({ requestId, status: 'approved' });
  const device = await h.idb.db
    .selectFrom('devices')
    .select('status')
    .where('id', '=', b.body.deviceId)
    .executeTakeFirstOrThrow();
  expect(device.status).toBe('active');
});

test('someone without a PIN cannot ask: their browser could never be opened', async () => {
  const { p, owner, storeId } = await setup();
  const dewi = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Dewi',
    storeIds: [storeId],
    roleKeys: ['manager'],
  });
  await setWebLogin(owner, dewi, 'dewi.manajer');
  const res = await login(h, 'dewi.manajer', MANAGER_PASSWORD);
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: res.body['controlSession'] as string,
    key: b.key,
    body: b.body,
  });
  expect(asked.status).toBe(409);
  expect(((await asked.json()) as { error: { code: string } }).error.code).toBe('PIN_NOT_SET');
});

test('taking the sign-in away ends its browsers and its sign-in', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: owner });
  await call('POST', '/v1/auth/claim', {
    body: { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key },
  });

  const cleared = await call('POST', `/v1/users/${rina}/web-login/clear`, { bearer: owner });
  expect(await cleared.json()).toEqual({ userId: rina, blockedDevices: 1 });
  const device = await h.idb.db
    .selectFrom('devices')
    .select('status')
    .where('id', '=', b.body.deviceId)
    .executeTakeFirstOrThrow();
  expect(device.status).toBe('revoked');
  expect((await login(h, MANAGER_LOGIN, MANAGER_PASSWORD)).status).toBe(401);
  // The sign-in already given out is over too.
  const stale = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: browser(storeId).key,
    body: browser(storeId).body,
  });
  expect(stale.status).toBe(401);
});

test('a Manajer cannot give anyone a sign-in, and nobody sets their own here', async () => {
  const { p, owner, rina, storeId } = await setup();
  const budi = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Budi',
    storeIds: [storeId],
    roleKeys: ['staff'],
  });
  const rinaControl = await seedControlSession(h, { tenantId: p.tenantId, userId: rina });
  expect((await setWebLogin(rinaControl, budi, 'budi.staf')).status).toBe(403);
  expect((await setWebLogin(owner, p.ownerUserId, 'olivia.lagi')).status).toBe(403);
  // An account name is one across every business.
  expect((await setWebLogin(owner, budi, OWNER_LOGIN)).status).toBe(409);
});

test('clearing a web sign-in refuses an approved browser that has not collected yet', async () => {
  const { p, owner, rina, storeId } = await setup();
  await setWebLogin(owner, rina);
  const { control } = await signedInRina();
  const b = browser(storeId);
  const asked = await call('POST', '/v1/devices/requests', {
    bearer: control,
    key: b.key,
    body: b.body,
  });
  const { requestId } = (await asked.json()) as { requestId: string };
  await call('POST', `/v1/devices/requests/${requestId}/approve`, { bearer: owner });
  await call('POST', `/v1/users/${rina}/web-login/clear`, { bearer: owner });
  const claim = await call('POST', '/v1/auth/claim', {
    body: { tenantId: p.tenantId, deviceId: b.body.deviceId, key: b.key },
  });
  expect(claim.status).toBe(200);
  expect(await claim.json()).toEqual({ requestId, status: 'refused' });
  const device = await h.idb.db
    .selectFrom('devices')
    .select('id')
    .where('id', '=', b.body.deviceId)
    .executeTakeFirst();
  expect(device).toBeUndefined();
});

test('clearing a web sign-in blocks a browser the person set up themselves, not their phone', async () => {
  const { p, owner, storeId } = await setup();
  const pia = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Pia',
    storeIds: [storeId],
    roleKeys: ['store_owner'],
  });
  await writeVerifier(pia, p.tenantId);
  expect((await setWebLogin(owner, pia, 'pia.owner')).status).toBe(200);
  const signedIn = await login(h, 'pia.owner', MANAGER_PASSWORD);
  const control = signedIn.body['controlSession'] as string;
  const web = browser(storeId);
  const phone = browser(storeId);
  for (const device of [web, { ...phone, body: { ...phone.body, platform: 'android' } }]) {
    const enrolled = await call('POST', '/v1/devices/enroll', {
      bearer: control,
      key: device.key,
      body: { ...device.body, personalUserId: pia },
    });
    expect(enrolled.status).toBe(201);
  }
  const cleared = await call('POST', `/v1/users/${pia}/web-login/clear`, { bearer: owner });
  expect(await cleared.json()).toEqual({ userId: pia, blockedDevices: 1 });
  const status = async (deviceId: string) =>
    (
      await h.idb.db
        .selectFrom('devices')
        .select('status')
        .where('id', '=', deviceId)
        .executeTakeFirstOrThrow()
    ).status;
  expect(await status(web.body.deviceId)).toBe('revoked');
  expect(await status(phone.body.deviceId)).toBe('active');
});
