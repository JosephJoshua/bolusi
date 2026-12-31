// Linking a store's WhatsApp number (whatsapp/linking.ts) over the real app and PostgreSQL, with
// Dualhook's answer faked: from the number an owner types to one that receives and can send.
import { randomBytes } from 'node:crypto';

import type { WhatsAppNumber } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { AuthDirectory } from '../../src/auth/directory.js';
import { FakePushPort } from '../../src/push/port.js';
import { createSecretSealer } from '../../src/whatsapp/seal.js';
import { uuidv7 } from '../../src/uuidv7.js';
import type { DualhookAccount, DualhookHealth } from '../../src/whatsapp/dualhook.js';
import { resolveDeps, type ServerDeps } from '../../src/deps.js';
import { validateComposedPush } from '../../src/push/payload.js';
import { checkLinks, dualhookAccount } from '../../src/whatsapp/linking.js';
import { storeConnection } from '../../src/whatsapp/sends.js';
import {
  asDecider,
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

const KEY = 'dh_live_rahasia-nomor-toko';
const sealer = createSecretSealer(randomBytes(32).toString('base64'));

let h: IdentityHarness;
let tenantId: string;
let ownerId: string;
let managerId: string;
let storeId: string;
let otherStoreId: string;
let device: string;
let otherDevice: string;
let health: DualhookHealth;
let asked: DualhookAccount[];
let pushes: FakePushPort;

const whatsappHealth = (account: DualhookAccount) => {
  asked.push(account);
  return Promise.resolve(health);
};

beforeEach(async () => {
  health = 'works';
  asked = [];
  pushes = new FakePushPort();
  h = await makeIdentityHarness({
    deps: () => ({
      whatsappSealer: sealer,
      whatsappHealth,
      publicUrl: 'https://toko.test',
      pushPort: pushes,
    }),
  });
  const made = await provision(h, {
    tenantName: 'Toko Uji',
    storeNames: ['Sorong', 'Aimas'],
    ownerName: 'Pemilik',
    ownerLogin: 'pemilik',
  });
  tenantId = made.tenantId;
  ownerId = made.ownerUserId;
  [storeId, otherStoreId] = made.storeIds as [string, string];
  h.clock.advance(1);
  managerId = await seedUser(h, {
    tenantId,
    name: 'Pemilik toko',
    storeIds: [storeId],
    roleKeys: ['store_owner'],
  });
  device = (await seedDevice(h, { tenantId, storeId })).token;
  h.clock.advance(1);
  otherDevice = (await seedDevice(h, { tenantId, storeId: otherStoreId })).token;
}, 120_000);

afterEach(async () => {
  await h.close();
});

async function call(
  method: string,
  path: string,
  body?: unknown,
  over: { as?: string; token?: string; decides?: boolean } = {},
): Promise<{ status: number; json: unknown; code: string | undefined }> {
  h.clock.advance(1);
  const token = over.token ?? device;
  const who = await (over.decides === false ? asPerson : asDecider)(h, token, over.as ?? ownerId);
  const res = await h.app.request(`/v1/whatsapp${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...who },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as { error?: { code: string } } | null;
  return { status: res.status, json, code: json?.error?.code };
}
const hourlyLook = (asks: NonNullable<ServerDeps['whatsappHealth']> = whatsappHealth) =>
  checkLinks(
    resolveDeps({
      forTenant: h.idb.forTenant,
      now: () => h.clock.now(),
      whatsappSealer: sealer,
      whatsappHealth: asks,
      pushPort: pushes,
      publicUrl: 'https://toko.test',
      authDirectory: {
        findEveningTenants: () => Promise.resolve([tenantId]),
      } as unknown as AuthDirectory,
    }),
  );
const start = async (phoneNumber = '0811-1222-333', over = {}) =>
  (await call('POST', '/number', { storeId, phoneNumber, personal: false }, over))
    .json as WhatsAppNumber;
const read = async (decides = true) =>
  (
    (await call('GET', `/number?storeId=${storeId}`, undefined, { decides })).json as {
      number: WhatsAppNumber | null;
    }
  ).number;

/** One message from a customer, as Meta posts it to the number's address. */
async function arrives(
  number: WhatsAppNumber,
  to = '628111222333',
  id = 'm1',
  phoneNumberId = '700',
): Promise<number> {
  const { pathname } = new URL(number.setup!.address);
  const res = await h.app.request(pathname, {
    method: 'POST',
    body: JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '900',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { display_phone_number: to, phone_number_id: phoneNumberId },
                messages: [
                  {
                    from: '6281234567890',
                    id,
                    timestamp: '1796000000',
                    type: 'text',
                    text: { body: 'halo' },
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  });
  return res.status;
}
const words = async () =>
  (await h.idb.db.selectFrom('whatsappMessages').select('providerMessageId').execute()).map(
    (one) => one.providerMessageId,
  );

test('from the number typed to one that receives and can send', async () => {
  expect(await read()).toBeNull();
  const begun = await start();
  expect(begun).toMatchObject({ phoneNumber: '628111222333', step: 'address', healthy: false });
  expect(begun.setup!.address).toMatch(
    new RegExp(`^https://toko\\.test/whatsapp/${tenantId}/${begun.id}/[\\w-]{43}$`),
  );
  expect(begun.setup!.verifyToken.length).toBeGreaterThanOrEqual(16);
  // Asked again, by a second tap or another device, it is the same address.
  expect(await start('+62 811 1222 333')).toEqual(begun);
  expect(await read()).toEqual(begun);
  // Whoever holds the address can write chats in the number's name: it takes the approval PIN.
  expect(await read(false)).toEqual({ ...begun, setup: null });

  // The partner's check of the address, as it is typed there.
  expect(await checksOut(begun)).toBe(true);

  // No key before the number is heard from, and nothing is sent from it yet.
  expect((await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY })).code).toBe(
    'WHATSAPP_NOT_HEARD',
  );
  expect(asked).toEqual([]);
  expect(await arrives(begun)).toBe(200);
  expect(await words()).toEqual(['m1']);
  expect((await read())!.step).toBe('key');
  await h.idb.forTenant(tenantId, async (db) => {
    expect(await storeConnection(db, storeId)).toBeNull();
  });

  const linked = await call('PUT', `/number/${begun.id}/key`, { apiKey: ` ${KEY} ` });
  expect(linked.json).toMatchObject({ step: 'linked', healthy: true, setup: null });
  expect(asked).toEqual([{ phoneNumberId: '700', apiKey: KEY }]);
  const row = await h.idb.db
    .selectFrom('whatsappConnections')
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(row).toMatchObject({ businessId: '900', phoneNumberId: '700' });
  expect(JSON.stringify(row)).not.toContain(KEY);
  const account = await dualhookAccount(
    { forTenant: h.idb.forTenant, sealer },
    { tenantId, id: begun.id },
  );
  expect(account).toEqual({ phoneNumberId: '700', apiKey: KEY });
  // Messages keep coming in at the same address.
  expect(await arrives(begun, undefined, 'm2')).toBe(200);
});

test('a number typed wrongly loses no chat: its messages wait for the right one', async () => {
  const begun = await start('0811-1222-334');
  expect(await arrives(begun)).toBe(503);
  expect(await words()).toEqual([]);
  expect(await read()).toMatchObject({ step: 'address', otherNumber: '628111222333' });
  const corrected = await start();
  expect(corrected).toMatchObject({ id: begun.id, otherNumber: null });
  expect(corrected.setup).toEqual(begun.setup);
  expect(await arrives(begun)).toBe(200);
  expect(await words()).toEqual(['m1']);
  // Heard from, it is no longer changed: it is unlinked first.
  expect(
    (await call('POST', '/number', { storeId, phoneNumber: '0811-1222-334', personal: false }))
      .code,
  ).toBe('WHATSAPP_ALREADY_LINKED');
  // The example a "test" button sends is no number of anyone's.
  await call('DELETE', `/number/${begun.id}?storeId=${storeId}`);
  const again = await start();
  expect(await arrives(again, '16505551111')).toBe(200);
  expect(await read()).toMatchObject({ step: 'address', otherNumber: null });
});

/** The partner checking an address someone typed there. */
async function checksOut(number: WhatsAppNumber): Promise<boolean> {
  const { pathname } = new URL(number.setup!.address);
  const asked = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': number.setup!.verifyToken,
    'hub.challenge': '42',
  }).toString();
  const res = await h.app.request(`${pathname}?${asked}`);
  return res.status === 200 && (await res.text()) === '42';
}

test('stopping and starting again keeps the address Dualhook may already hold', async () => {
  const begun = await start('0811-1222-334');
  expect(await checksOut(begun)).toBe(true);
  await call('DELETE', `/number/${begun.id}?storeId=${storeId}`);
  // Nobody links a number to an address that is given up on.
  expect(await checksOut(begun)).toBe(false);
  // Ended twice is ended.
  expect((await call('DELETE', `/number/${begun.id}?storeId=${storeId}`)).status).toBe(204);
  const again = await start();
  expect(again).toEqual({ ...begun, phoneNumber: '628111222333' });
  expect(await arrives(again)).toBe(200);
  await call('PUT', `/number/${again.id}/key`, { apiKey: KEY });

  // The same number, unlinked and linked once more: its chats stay together.
  await call('DELETE', `/number/${again.id}?storeId=${storeId}`);
  const back = await start();
  expect(back).toEqual(again);
  expect(await arrives(back, undefined, 'm2')).toBe(200);
  expect(await words()).toEqual(['m1', 'm2']);

  // Another number starts apart from those chats.
  await call('DELETE', `/number/${back.id}?storeId=${storeId}`);
  const other = await start('0811-1222-334');
  expect(other.id).not.toBe(back.id);
  expect(other.setup!.address).not.toBe(back.setup!.address);
});

test('the end of a number linked by mistake leaves the one being linked alone', async () => {
  const begun = await start();
  expect(await arrives(begun, '628999888777')).toBe(503);
  const { pathname } = new URL(begun.setup!.address);
  const removed = {
    object: 'whatsapp_business_account',
    entry: [
      { id: '555', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED' } }] },
    ],
  };
  const res = await h.app.request(pathname, { method: 'POST', body: JSON.stringify(removed) });
  expect(res.status).toBe(200);
  expect(await arrives(begun)).toBe(200);
  expect(await words()).toEqual(['m1']);
});

test('a number WhatsApp knows anew needs its key checked again, and takes a new one', async () => {
  const begun = await start();
  await arrives(begun);
  await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
  expect(await arrives(begun, undefined, 'm2', '701')).toBe(200);
  expect(await read()).toMatchObject({ step: 'linked', healthy: false });
  asked = [];
  const saved = await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
  expect(saved.json).toMatchObject({ healthy: true });
  expect(asked).toEqual([{ phoneNumberId: '701', apiKey: KEY }]);
});

test('an hourly look with the old key does not undo a key saved meanwhile', async () => {
  const begun = await start();
  await arrives(begun);
  await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
  h.clock.advance(3_600_000);
  await hourlyLook(async () => {
    await call('PUT', `/number/${begun.id}/key`, { apiKey: `${KEY}-baru` });
    return 'refused';
  });
  expect((await read())!.healthy).toBe(true);
});

test('a key Dualhook refuses, or no answer, keeps nothing', async () => {
  const begun = await start();
  await arrives(begun);
  const put = (apiKey: string) => call('PUT', `/number/${begun.id}/key`, { apiKey });
  expect((await put('xnd_production_1')).status).toBe(422);
  health = 'refused';
  expect((await put(KEY)).code).toBe('WHATSAPP_KEY_REFUSED');
  health = 'unknown';
  expect((await put(KEY)).code).toBe('WHATSAPP_UNAVAILABLE');
  expect((await read())!.step).toBe('key');
  // The key is right, but the number cannot send: it is linked, and said not to work.
  health = 'blocked';
  expect((await put(KEY)).json).toMatchObject({ step: 'linked', healthy: false });
});

/** Someone's own phone, which gets their notifications. */
async function phoneOf(userId: string): Promise<string> {
  h.clock.advance(1);
  const { deviceId } = await seedDevice(h, { tenantId, storeId });
  const token = `ExponentPushToken[${deviceId}]`;
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: userId })
    .where('id', '=', deviceId)
    .execute();
  await h.idb.db
    .insertInto('pushTokens')
    .values({ id: deviceId, tenantId, deviceId, userId, expoPushToken: token, updatedAt: 1 })
    .execute();
  return token;
}

const removedAt = (begun: WhatsAppNumber) =>
  h.app.request(new URL(begun.setup!.address).pathname, {
    method: 'POST',
    body: JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        { id: '900', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED' } }] },
      ],
    }),
  });

describe('a number that stopped sending is told of', () => {
  const linked = async () => {
    const begun = await start();
    await arrives(begun);
    await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
    return begun;
  };
  const look = async (says: DualhookHealth, afterMs = 3_600_000) => {
    health = says;
    h.clock.advance(afterMs);
    await hourlyLook();
  };

  test('to a main owner and not to a store’s own, once a day at most', async () => {
    const owner = await phoneOf(ownerId);
    await phoneOf(managerId);
    await linked();
    await look('works');
    expect(pushes.allSent).toEqual([]);
    await look('refused');
    await look('refused');
    // On and off again the same day is one trouble.
    await look('works');
    await look('refused');
    expect(pushes.allSent.map((one) => one.to)).toEqual([owner]);
    const { push } = pushes.allSent[0]!;
    expect(push.data).toEqual({
      category: 'messages',
      route: 'whatsAppNumber',
      params: { storeId },
    });
    expect(validateComposedPush(push).success).toBe(true);
    await look('works');
    await look('refused', 24 * 3_600_000);
    expect(pushes.allSent).toHaveLength(2);
  });

  test('again the same day once an owner linked it again', async () => {
    await phoneOf(ownerId);
    const begun = await linked();
    await look('refused');
    expect(pushes.allSent).toHaveLength(1);
    health = 'works';
    await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
    await look('refused');
    expect(pushes.allSent).toHaveLength(2);
  });

  test('when WhatsApp ends the link, not when an owner takes the number off', async () => {
    await phoneOf(ownerId);
    const begun = await linked();
    expect((await removedAt(begun)).status).toBe(200);
    expect(pushes.allSent).toHaveLength(1);

    const again = await start('0811-3333-444');
    await arrives(again, '628113333444');
    await call('PUT', `/number/${again.id}/key`, { apiKey: KEY });
    await call('DELETE', `/number/${again.id}?storeId=${storeId}`);
    expect(await read()).toBeNull();
    await look('refused');
    expect(pushes.allSent).toHaveLength(1);
  });
});

test('the hourly look notices a link that stopped, and one that works again', async () => {
  const begun = await start();
  await arrives(begun);
  await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
  const look = async (says: DualhookHealth) => {
    health = says;
    h.clock.advance(3_600_000);
    await hourlyLook();
    return (await read())!.healthy;
  };
  expect(await look('blocked')).toBe(false);
  expect(await look('unknown')).toBe(false);
  expect(await look('works')).toBe(true);
  expect(await look('refused')).toBe(false);
  // An unlinked number is asked after no more, and its key is gone.
  await call('DELETE', `/number/${begun.id}?storeId=${storeId}`);
  asked = [];
  health = 'works';
  expect(await read()).toBeNull();
  await look('works').catch(() => null);
  expect(asked).toEqual([]);
  expect(await arrives(begun, undefined, 'm9')).toBe(200);
  expect(await words()).toEqual(['m1']);
});

describe('who links a number', () => {
  test('only the main owner, with the approval PIN on a shared device', async () => {
    const begun = await start();
    for (const [method, path, body] of [
      ['GET', `/number?storeId=${storeId}`, undefined],
      ['POST', '/number', { storeId, phoneNumber: '0811-1222-333', personal: false }],
      ['PUT', `/number/${begun.id}/key`, { apiKey: KEY }],
      ['DELETE', `/number/${begun.id}?storeId=${storeId}`, undefined],
    ] as const) {
      expect((await call(method, path, body, { as: managerId })).code).toBe('PERMISSION_DENIED');
      if (method === 'GET') continue;
      expect((await call(method, path, body, { decides: false })).code).toBe(
        'DECISION_PIN_REQUIRED',
      );
    }
    expect(await read()).toEqual(begun);
  });

  test('a shared device links only its own store’s, and unknown ones are not found', async () => {
    const begun = await start();
    const there = { token: otherDevice };
    for (const [method, path, body] of [
      ['GET', `/number?storeId=${storeId}`, undefined],
      ['POST', '/number', { storeId, phoneNumber: '0811-1222-333', personal: false }],
      ['PUT', `/number/${begun.id}/key`, { apiKey: KEY }],
      ['DELETE', `/number/${begun.id}?storeId=${storeId}`, undefined],
    ] as const) {
      expect((await call(method, path, body, there)).code).toBe('NOT_FOUND');
    }
    const nobody = uuidv7(h.clock.now());
    expect((await call('DELETE', `/number/${nobody}?storeId=${storeId}`)).code).toBe('NOT_FOUND');
    expect((await call('PUT', `/number/${nobody}/key`, { apiKey: KEY })).code).toBe('NOT_FOUND');
    expect(await read()).toEqual(begun);
  });
});

describe("an owner's own WhatsApp", () => {
  const OWN = '0812-4800-5678';
  const OWN_DIGITS = '6281248005678';
  const startOwn = (at = storeId, token = device, as = ownerId) =>
    call('POST', '/number', { storeId: at, phoneNumber: OWN, personal: true }, { token, as });
  const seen = async (at: string, token: string, as = ownerId) =>
    (await call('GET', `/number?storeId=${at}`, undefined, { token, as })).json as {
      number: WhatsAppNumber | null;
      own: { phoneNumber: string; stores: string[] } | null;
    };
  const heardOwn = async () => {
    const begun = (await startOwn()).json as WhatsAppNumber;
    expect(await arrives(begun, OWN_DIGITS)).toBe(200);
    return begun;
  };
  const linkOwn = async () => {
    const begun = await heardOwn();
    const saved = await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
    expect(saved.json).toMatchObject({ step: 'linked', whose: 'mine', healthy: true });
    return begun;
  };
  const sender = (at: string) => h.idb.forTenant(tenantId, (db) => storeConnection(db, at));
  const secondOwner = () =>
    seedUser(h, {
      tenantId,
      name: 'Yohana',
      storeIds: [storeId, otherStoreId],
      roleKeys: ['main_owner'],
    });

  test('sends for every store it was picked for, and leaves them one at a time', async () => {
    const begun = await linkOwn();
    expect(await sender(storeId)).toMatchObject({ id: begun.id, personId: ownerId });
    expect(await sender(otherStoreId)).toBeNull();

    // The other store is offered it, with nothing to link again.
    expect(await seen(otherStoreId, otherDevice)).toEqual({
      number: null,
      own: { phoneNumber: OWN_DIGITS, stores: ['Sorong'] },
    });
    expect((await startOwn(otherStoreId, otherDevice)).json).toMatchObject({
      id: begun.id,
      step: 'linked',
      otherStores: ['Sorong'],
    });
    expect(await sender(otherStoreId)).toMatchObject({ id: begun.id });

    await call('DELETE', `/number/${begun.id}?storeId=${storeId}`);
    expect(await sender(storeId)).toBeNull();
    expect(await sender(otherStoreId)).toMatchObject({ id: begun.id });
    // The last store ends the link itself.
    await call('DELETE', `/number/${begun.id}?storeId=${otherStoreId}`, undefined, {
      token: otherDevice,
    });
    expect(await seen(storeId, device)).toEqual({ number: null, own: null });
    // Linked again, its chats stay together, at the address Dualhook has.
    expect((await startOwn()).json).toMatchObject({ id: begun.id, step: 'address' });
  });

  test('another main owner sees whose it is, and nothing to write or look after it with', async () => {
    const begun = (await startOwn()).json as WhatsAppNumber;
    const yohana = await secondOwner();
    expect(await arrives(begun, '628999888777')).toBe(503);
    expect((await seen(storeId, device, yohana)).number).toMatchObject({
      whose: 'colleague',
      personName: 'Pemilik',
      setup: null,
      otherNumber: null,
    });
    await arrives(begun, OWN_DIGITS);
    const put = { apiKey: KEY };
    expect((await call('PUT', `/number/${begun.id}/key`, put, { as: yohana })).code).toBe(
      'NOT_FOUND',
    );
    // The store has its number: another needs this one gone first, which that owner may do.
    expect((await startOwn(storeId, device, yohana)).code).toBe('WHATSAPP_ALREADY_LINKED');
    const left = await call('DELETE', `/number/${begun.id}?storeId=${storeId}`, undefined, {
      as: yohana,
    });
    expect(left.status).toBe(204);
    expect(await seen(storeId, device)).toEqual({ number: null, own: null });
  });

  test('a store with a number takes no second one, and a number is linked once', async () => {
    await start(OWN);
    expect((await startOwn()).code).toBe('WHATSAPP_ALREADY_LINKED');
    expect((await startOwn(otherStoreId, otherDevice)).code).toBe('WHATSAPP_NUMBER_IN_USE');
  });

  test('chats from when it was linked as the store’s become theirs alone', async () => {
    const asStore = await start(OWN);
    await arrives(asStore, OWN_DIGITS);
    await call('DELETE', `/number/${asStore.id}?storeId=${storeId}`);
    const owners = () =>
      h.idb.db
        .selectFrom('whatsappConnections')
        .select(['storeId', 'userId'])
        .orderBy('id')
        .execute();
    const begun = (await startOwn()).json as WhatsAppNumber;
    // Only typed so far: anyone's number could be.
    expect((await owners())[0]).toEqual({ storeId, userId: null });
    await arrives(begun, OWN_DIGITS);
    await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
    expect(await owners()).toEqual([
      { storeId: null, userId: ownerId },
      { storeId: null, userId: ownerId },
    ]);
  });

  test.each([
    ['linked', linkOwn],
    ['heard from, but not linked yet', heardOwn],
  ])('%s, it is unlinked once its person is not a main owner', async (_, link) => {
    const begun = await link();
    const yohana = await secondOwner();
    await h.idb.db.deleteFrom('userRoles').where('userId', '=', ownerId).execute();
    expect(await sender(storeId)).toBeNull();
    expect((await seen(storeId, device, yohana)).number).toMatchObject({ healthy: false });
    await hourlyLook();
    expect((await seen(storeId, device, yohana)).number).toBeNull();
    // Nothing more is kept from it.
    expect(await arrives(begun, OWN_DIGITS, 'm2')).toBe(200);
    expect(await words()).toEqual(['m1']);
  });

  test('a main owner again, they pick its stores again', async () => {
    const begun = await linkOwn();
    await startOwn(otherStoreId, otherDevice);
    const roles = await h.idb.db
      .deleteFrom('userRoles')
      .where('userId', '=', ownerId)
      .returningAll()
      .execute();
    await hourlyLook();
    await h.idb.db.insertInto('userRoles').values(roles).execute();
    expect((await startOwn()).json).toMatchObject({ id: begun.id, otherStores: [] });
    expect((await seen(otherStoreId, otherDevice)).number).toBeNull();
  });
});
