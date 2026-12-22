// Linking a store's WhatsApp number (whatsapp/linking.ts) over the real app and PostgreSQL, with
// Dualhook's answer faked: from the number an owner types to one that receives and can send.
import { randomBytes } from 'node:crypto';

import type { WhatsAppNumber } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { AuthDirectory } from '../../src/auth/directory.js';
import { createSecretSealer } from '../../src/qris/seal.js';
import { uuidv7 } from '../../src/uuidv7.js';
import type { DualhookAccount, DualhookHealth } from '../../src/whatsapp/dualhook.js';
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

const whatsappHealth = (account: DualhookAccount) => {
  asked.push(account);
  return Promise.resolve(health);
};

beforeEach(async () => {
  health = 'works';
  asked = [];
  h = await makeIdentityHarness({
    deps: () => ({ whatsappSealer: sealer, whatsappHealth, publicUrl: 'https://toko.test' }),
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
const start = async (phoneNumber = '0811-1222-333', over = {}) =>
  (await call('POST', '/number', { storeId, phoneNumber }, over)).json as WhatsAppNumber;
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
  expect((await call('POST', '/number', { storeId, phoneNumber: '0811-1222-334' })).code).toBe(
    'WHATSAPP_ALREADY_LINKED',
  );
  // The example a "test" button sends is no number of anyone's.
  await call('DELETE', `/number/${begun.id}`);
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
  await call('DELETE', `/number/${begun.id}`);
  // Nobody links a number to an address that is given up on.
  expect(await checksOut(begun)).toBe(false);
  // Ended twice is ended.
  expect((await call('DELETE', `/number/${begun.id}`)).status).toBe(204);
  const again = await start();
  expect(again).toEqual({ ...begun, phoneNumber: '628111222333' });
  expect(await arrives(again)).toBe(200);
  await call('PUT', `/number/${again.id}/key`, { apiKey: KEY });

  // The same number, unlinked and linked once more: its chats stay together.
  await call('DELETE', `/number/${again.id}`);
  const back = await start();
  expect(back).toEqual(again);
  expect(await arrives(back, undefined, 'm2')).toBe(200);
  expect(await words()).toEqual(['m1', 'm2']);

  // Another number starts apart from those chats.
  await call('DELETE', `/number/${back.id}`);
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
  await checkLinks({
    forTenant: h.idb.forTenant,
    now: () => h.clock.now(),
    whatsappSealer: sealer,
    publicUrl: 'https://toko.test',
    authDirectory: {
      findEveningTenants: () => Promise.resolve([tenantId]),
    } as unknown as AuthDirectory,
    whatsappHealth: async () => {
      await call('PUT', `/number/${begun.id}/key`, { apiKey: `${KEY}-baru` });
      return 'refused';
    },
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

test('the hourly look notices a link that stopped, and one that works again', async () => {
  const begun = await start();
  await arrives(begun);
  await call('PUT', `/number/${begun.id}/key`, { apiKey: KEY });
  const look = async (says: DualhookHealth) => {
    health = says;
    h.clock.advance(3_600_000);
    await checkLinks({
      forTenant: h.idb.forTenant,
      now: () => h.clock.now(),
      whatsappSealer: sealer,
      whatsappHealth,
      publicUrl: 'https://toko.test',
      authDirectory: {
        findEveningTenants: () => Promise.resolve([tenantId]),
      } as unknown as AuthDirectory,
    });
    return (await read())!.healthy;
  };
  expect(await look('blocked')).toBe(false);
  expect(await look('unknown')).toBe(false);
  expect(await look('works')).toBe(true);
  expect(await look('refused')).toBe(false);
  // An unlinked number is asked after no more, and its key is gone.
  await call('DELETE', `/number/${begun.id}`);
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
      ['POST', '/number', { storeId, phoneNumber: '0811-1222-333' }],
      ['PUT', `/number/${begun.id}/key`, { apiKey: KEY }],
      ['DELETE', `/number/${begun.id}`, undefined],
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
      ['POST', '/number', { storeId, phoneNumber: '0811-1222-333' }],
      ['PUT', `/number/${begun.id}/key`, { apiKey: KEY }],
      ['DELETE', `/number/${begun.id}`, undefined],
    ] as const) {
      expect((await call(method, path, body, there)).code).toBe('NOT_FOUND');
    }
    const nobody = uuidv7(h.clock.now());
    expect((await call('DELETE', `/number/${nobody}`)).code).toBe('NOT_FOUND');
    expect((await call('PUT', `/number/${nobody}/key`, { apiKey: KEY })).code).toBe('NOT_FOUND');
    expect(await read()).toEqual(begun);
  });
});
