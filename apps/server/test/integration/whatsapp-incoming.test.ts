// What happens on a linked WhatsApp number (whatsapp/incoming.ts) over PostgreSQL, through its public
// address: only posts to the address that ends in that number's secret are taken, once each and in any order.
import { randomBytes } from 'node:crypto';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { loggedPath } from '../../src/middleware/access-log.js';
import { createSecretSealer } from '../../src/whatsapp/seal.js';
import { uuidv7 } from '../../src/uuidv7.js';
import { webhookSecretContext, webhookVerifyToken } from '../../src/whatsapp/incoming.js';
import { makeIdentityHarness, provision, type IdentityHarness } from '../helpers/identity-app.js';

const OWN = '628111222333';
const CUSTOMER = '6281234567890';
const SECRET = 'rahasia-nomor-toko';
const T = 1_796_000_000;

let h: IdentityHarness;
let tenantId: string;
let storeId: string;
let ownerId: string;
let connectionId: string;
let ids = 0;
const sealer = createSecretSealer(randomBytes(32).toString('base64'));
const nextId = () => uuidv7(h.clock.now() + (ids += 1));

async function connect(owner: { storeId: string } | { userId: string }, phoneNumber = OWN) {
  const id = nextId();
  await h.idb.db
    .insertInto('whatsappConnections')
    .values({
      id,
      tenantId,
      ...owner,
      phoneNumber,
      phoneNumberId: '1',
      businessId: 'w',
      healthy: true,
      connectedBy: ownerId,
      connectedAt: h.clock.now(),
      webhookSecretSealed: sealer.seal(SECRET, webhookSecretContext(tenantId, id)),
    })
    .execute();
  return id;
}

// WhatsApp may write the number with its spaces.
const change = (field: string, value: object, own = '+62 811-1222-333') => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'waba',
      changes: [
        {
          field,
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: own, phone_number_id: '1' },
            ...value,
          },
        },
      ],
    },
  ],
});
const text = (id: string, body: string, at = T) => ({
  from: CUSTOMER,
  id,
  timestamp: String(at),
  type: 'text',
  text: { body },
});
const address = (id = connectionId, secret = SECRET) => `/whatsapp/${tenantId}/${id}/${secret}`;

async function post(body: unknown, path = address()): Promise<number> {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await h.app.request(path, { method: 'POST', body: raw });
  return res.status;
}
const messages = () =>
  h.idb.db.selectFrom('whatsappMessages').selectAll().orderBy('sentAt').orderBy('id').execute();
const contacts = async () =>
  (
    await h.idb.db
      .selectFrom('whatsappContacts')
      .select(['customer', 'savedName', 'ownName'])
      .execute()
  ).map((one) => `${one.customer} ${one.savedName ?? one.ownName}`);

beforeEach(async () => {
  h = await makeIdentityHarness({ deps: () => ({ whatsappSealer: sealer }) });
  const made = await provision(h, {
    tenantName: 'Toko Uji',
    storeNames: ['Sorong'],
    ownerName: 'Pemilik',
    ownerLogin: 'pemilik',
  });
  tenantId = made.tenantId;
  storeId = made.storeIds[0]!;
  ownerId = made.ownerUserId;
  connectionId = await connect({ storeId });
}, 120_000);

afterEach(async () => {
  await h.close();
});

test('a customer’s text and the store’s answer are kept once, each the right way round', async () => {
  const asked = change('messages', {
    contacts: [{ wa_id: CUSTOMER, profile: { name: 'Yohanis' } }],
    messages: [text('m1', 'HP saya sudah jadi?')],
  });
  expect(await post(asked)).toBe(200);
  expect(await post(asked)).toBe(200);
  const answered = { ...text('m2', 'Sudah, silakan diambil', T + 60), from: OWN, to: CUSTOMER };
  expect(await post(change('smb_message_echoes', { message_echoes: [answered] }))).toBe(200);
  const kept = await messages();
  expect(kept.map((one) => [one.customer, one.fromCustomer, one.words])).toEqual([
    [CUSTOMER, true, 'HP saya sudah jadi?'],
    [CUSTOMER, false, 'Sudah, silakan diambil'],
  ]);
  expect(Number(kept[0]!.sentAt)).toBe(T * 1000);
  expect(await contacts()).toEqual([`${CUSTOMER} Yohanis`]);
});

test('only a post to the address that ends in this number’s secret is taken', async () => {
  const body = change('messages', { messages: [text('m1', 'halo')] });
  const other = await connect({ userId: ownerId }, '628555444333');
  await h.idb.db
    .updateTable('whatsappConnections')
    .set({ webhookSecretSealed: sealer.seal('lain', webhookSecretContext(tenantId, other)) })
    .where('id', '=', other)
    .execute();
  for (const path of [
    address(connectionId, 'lain'),
    address(connectionId, `${SECRET}x`),
    address(connectionId, 'x'.repeat(200)),
    address(nextId()),
    `/whatsapp/${nextId()}/${connectionId}/${SECRET}`,
    `/whatsapp/x/y/${SECRET}`,
    // Another number's secret opens only its own address.
    address(other),
  ]) {
    expect(await post(body, path)).toBe(401);
  }
  // A secret that no longer opens says no more than an unknown number.
  await h.idb.db
    .updateTable('whatsappConnections')
    .set({ webhookSecretSealed: 'v1.x.y' })
    .execute();
  expect(await post(body)).toBe(401);
  // A number linked without a secret takes nothing.
  await h.idb.db.updateTable('whatsappConnections').set({ webhookSecretSealed: null }).execute();
  expect(await post(body)).toBe(401);
  expect(await messages()).toEqual([]);
});

test('the address answers the partner’s check, and its secret is never logged', async () => {
  const check = async (over: Record<string, string> = {}, path = address()) => {
    const query = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.verify_token': webhookVerifyToken(SECRET),
      'hub.challenge': '1158201444',
      ...over,
    });
    const res = await h.app.request(`${path}?${query}`);
    return [res.status, await res.text()];
  };
  expect(await check()).toEqual([200, '1158201444']);
  expect(await check({ 'hub.verify_token': 'lain' })).toEqual([401, '']);
  expect(await check({ 'hub.mode': 'unsubscribe' })).toEqual([401, '']);
  expect(await check({ 'hub.challenge': '<b>x</b>' })).toEqual([401, '']);
  expect(await check({}, address(nextId()))).toEqual([401, '']);
  // The token that fits a made-up secret opens nothing.
  const forged = { 'hub.verify_token': webhookVerifyToken('lain') };
  expect(await check(forged, address(connectionId, 'lain'))).toEqual([401, '']);
  expect(loggedPath(address())).toBe(`/whatsapp/${tenantId}/${connectionId}/:secret`);
});

test('another number’s events, groups of nonsense and unknown fields are let go', async () => {
  const items = [text('m1', 'halo')];
  expect(await post(change('messages', { messages: items }, '628999888777'))).toBe(200);
  expect(await post(change('something_new', { messages: items }))).toBe(200);
  expect(await post('not json')).toBe(200);
  expect(await post('[]')).toBe(200);
  // One bad item loses only itself.
  const mixed = [
    { from: 1 },
    null,
    text('m2', 'nol\0 byte'),
    { ...text('m3', 'x'), timestamp: 'x' },
  ];
  expect(await post(change('messages', { messages: mixed }))).toBe(200);
  expect((await messages()).map((one) => one.words)).toEqual(['nol byte']);
});

test('an edit and a deletion stand, whichever comes first', async () => {
  const edit = (id: string, body: string, at: number) => ({
    from: CUSTOMER,
    id: `e-${id}-${at}`,
    timestamp: String(at),
    type: 'edit',
    edit: { original_message_id: id, message: { type: 'text', text: { body } } },
  });
  const revoke = (id: string, from = CUSTOMER) => ({
    from,
    ...(from === OWN ? { to: CUSTOMER } : {}),
    id: `r-${id}`,
    timestamp: String(T + 90),
    type: 'revoke',
    revoke: { original_message_id: id },
  });
  const say = (...items: object[]) => post(change('messages', { messages: items }));
  await say(text('m1', 'lama'), edit('m1', 'terbaru', T + 50), edit('m1', 'tengah', T + 20));
  await say(edit('m2', 'baru', T + 20));
  await say(text('m2', 'lama', T + 1));
  await say(text('m3', 'rahasia', T + 2), revoke('m3'));
  await say(revoke('m4'));
  await say(text('m4', 'rahasia', T + 3), edit('m4', 'rahasia', T + 95));
  // The store cannot take back what the customer wrote.
  await say(text('m5', 'tetap', T + 100), revoke('m5', OWN));
  // Every one stands at the time it was first written, not when it was edited or deleted.
  expect((await messages()).map((one) => Number(one.sentAt) / 1000 - T)).toEqual([0, 1, 2, 3, 100]);
  const kept = Object.fromEntries(
    (await messages()).map((one) => [
      one.providerMessageId,
      one.deletedAt === null ? one.words : `dihapus ${one.words}`,
    ]),
  );
  expect(kept).toEqual({
    m1: 'terbaru',
    m2: 'baru',
    m3: 'dihapus ',
    m4: 'dihapus ',
    m5: 'tetap',
  });
});

test('old chats are copied when a number is linked, their photos following on their own', async () => {
  const holder = { from: OWN, to: CUSTOMER, id: 'h2', timestamp: String(T - 500) };
  const thread = {
    id: CUSTOMER,
    messages: [text('h1', 'halo', T - 900), { ...holder, type: 'media_placeholder' }],
  };
  // One chat that cannot be read loses only itself.
  const chats = change('history', { history: [{ threads: [{ messages: 'x' }, thread] }] });
  const photo = change('history', {
    message_echoes: [{ ...holder, type: 'image', image: { id: 'media-1', caption: 'LCD baru' } }],
  });
  for (const part of [chats, photo, chats]) expect(await post(part)).toBe(200);
  expect(
    (await messages()).map((one) => [one.fromCustomer, one.kind, one.words, one.mediaId]),
  ).toEqual([
    [true, 'text', 'halo', null],
    [false, 'image', 'LCD baru', 'media-1'],
  ]);
});

test('the name saved on the phone stands, and an old event never undoes a newer one', async () => {
  const sync = (action: string, at: number, full_name?: string) =>
    post(
      change('smb_app_state_sync', {
        state_sync: [
          {
            type: 'contact',
            action,
            contact: { phone_number: `+${CUSTOMER}`, full_name },
            metadata: { timestamp: String(at) },
          },
        ],
      }),
    );
  await sync('add', T, 'Pak Yohanis');
  await sync('add', T + 10, 'Pak Yohanis Samsung');
  await sync('add', T, 'Pak Yohanis');
  await post(
    change('messages', {
      contacts: [{ wa_id: CUSTOMER, profile: { name: 'Yo\0hanis' } }],
      messages: [text('m1', 'halo', T + 20)],
    }),
  );
  expect(await contacts()).toEqual([`${CUSTOMER} Pak Yohanis Samsung`]);
  await sync('remove', T + 30);
  await sync('add', T + 10, 'Pak Yohanis Samsung');
  expect(await contacts()).toEqual([`${CUSTOMER} Yohanis`]);
});

test('what is not plain text still says something', async () => {
  const of = (id: string, type: string, value: object) => ({
    from: CUSTOMER,
    id,
    timestamp: String(T),
    type,
    [type]: value,
  });
  await post(
    change('messages', {
      messages: [
        of('k1', 'button', { text: 'Setuju', payload: 'x' }),
        of('k2', 'interactive', { type: 'list_reply', list_reply: { id: '1', title: 'Besok' } }),
        of('k3', 'reaction', { message_id: 'm9', emoji: '👍' }),
        of('k4', 'location', { latitude: -0.86, longitude: 131.25 }),
        of('k5', 'contacts', [{ name: { formatted_name: 'Budi' }, phones: [{ phone: '0812' }] }]),
        of('k6', 'document', { id: 'media-2', filename: 'nota.pdf' }),
        { ...text('k7', 'yang ini'), context: { from: OWN, id: 'm8' } },
        of('k8', 'constructor', {}),
      ],
    }),
  );
  const said = (await messages()).map((one) => [
    one.providerMessageId,
    one.words,
    one.aboutMessageId,
  ]);
  expect(said.sort()).toEqual([
    ['k1', 'Setuju', null],
    ['k2', 'Besok', null],
    ['k3', '👍', 'm9'],
    ['k4', '-0.86, 131.25', null],
    ['k5', 'Budi 0812', null],
    ['k6', 'nota.pdf', null],
    ['k7', 'yang ini', 'm8'],
    ['k8', '', null],
  ]);
});

test('a customer who hides their number is kept under WhatsApp’s id for them', async () => {
  const hidden = 'ID.13491208655302741918';
  const base = { timestamp: String(T), type: 'text', text: { body: 'halo' } };
  await post(
    change('messages', {
      contacts: [{ user_id: hidden, profile: { name: 'Maria' } }],
      messages: [{ ...base, id: 'u1', from_user_id: hidden }],
    }),
  );
  await post(
    change('smb_message_echoes', {
      message_echoes: [{ ...base, id: 'u2', from: OWN, to_user_id: hidden }],
    }),
  );
  await post(
    change('history', {
      history: [
        {
          threads: [
            {
              context: { user_id: hidden },
              messages: [{ ...base, id: 'u3', from_user_id: hidden }],
            },
          ],
        },
      ],
    }),
  );
  expect(
    (await messages()).map((one) => [one.providerMessageId, one.customer, one.fromCustomer]).sort(),
  ).toEqual([
    ['u1', hidden, true],
    ['u2', hidden, false],
    ['u3', hidden, true],
  ]);
  expect(await contacts()).toEqual([`${hidden} Maria`]);
});

test('a phone signed in again pauses the number until it is back', async () => {
  const account = (event: string, time: number) =>
    post({
      object: 'whatsapp_business_account',
      entry: [{ id: 'w', time, changes: [{ field: 'account_update', value: { event } }] }],
    });
  const healthy = async () => {
    const row = await h.idb.db
      .selectFrom('whatsappConnections')
      .select(['healthy', 'disconnectedAt'])
      .executeTakeFirstOrThrow();
    expect(row.disconnectedAt).toBeNull();
    return row.healthy;
  };
  await account('ACCOUNT_OFFBOARDED', T);
  expect(await healthy()).toBe(false);
  await account('ACCOUNT_RECONNECTED', T + 60);
  await account('ACCOUNT_OFFBOARDED', T);
  expect(await healthy()).toBe(true);
});

test('a number unlinked on its phone is marked so, and nothing more is kept from it', async () => {
  const removed = {
    object: 'whatsapp_business_account',
    entry: [
      { id: 'w', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED' } }] },
    ],
  };
  // Another account's end is not this number's.
  const other = { ...removed, entry: [{ ...removed.entry[0]!, id: 'x' }] };
  expect(await post(other)).toBe(200);
  const open = await h.idb.db.selectFrom('whatsappConnections').select('disconnectedAt').execute();
  expect(open).toEqual([{ disconnectedAt: null }]);
  expect(await post(removed)).toBe(200);
  const row = await h.idb.db
    .selectFrom('whatsappConnections')
    .select(['healthy', 'disconnectedAt'])
    .executeTakeFirstOrThrow();
  expect(row.healthy).toBe(false);
  expect(row.disconnectedAt).not.toBeNull();
  expect(await post(change('messages', { messages: [text('m1', 'halo')] }))).toBe(200);
  expect(await messages()).toEqual([]);
});

test('what became of a sent message is recorded, for the number that sent it', async () => {
  const id = nextId();
  const now = h.clock.now();
  await h.idb.db
    .insertInto('whatsappSends')
    .values({
      id,
      tenantId,
      connectionId,
      toNumber: CUSTOMER,
      template: 'phone_ready',
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  const status = (more: object) =>
    post(
      change('messages', {
        statuses: [{ id: 'w1', timestamp: String(T), biz_opaque_callback_data: id, ...more }],
      }),
    );
  await status({ status: 'delivered', pricing: { billable: true, category: 'utility' } });
  await status({ status: 'sent' });
  const row = () =>
    h.idb.db.selectFrom('whatsappSends').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  expect(await row()).toMatchObject({
    status: 'delivered',
    providerMessageId: 'w1',
    chargeCategory: 'utility',
    charged: true,
  });
  await h.idb.db.updateTable('whatsappSends').set({ status: 'accepted' }).execute();
  await status({ status: 'failed', errors: [{ code: 131026 }] });
  expect(await row()).toMatchObject({ status: 'failed', failure: 'unreachable' });
  await h.idb.db.updateTable('whatsappSends').set({ status: 'accepted', failure: null }).execute();
  await status({ status: 'failed', errors: [{ code: 133010 }] });
  expect(await row()).toMatchObject({ failure: 'connection' });
  const number = await h.idb.db
    .selectFrom('whatsappConnections')
    .select('healthy')
    .executeTakeFirstOrThrow();
  expect(number.healthy).toBe(false);
});

test('a message sent without our own mark is known by WhatsApp’s id, even when its news comes first', async () => {
  const id = nextId();
  const now = h.clock.now();
  await h.idb.db
    .insertInto('whatsappSends')
    .values({
      id,
      tenantId,
      connectionId,
      toNumber: CUSTOMER,
      template: 'phone_ready',
      status: 'unconfirmed',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  const delivered = change('messages', {
    statuses: [{ id: 'w1', timestamp: String(T), status: 'delivered' }],
  });
  // Dualhook's answer, which carries WhatsApp's id, is not here yet: asked for again.
  expect(await post(delivered)).toBe(503);
  await h.idb.db
    .updateTable('whatsappSends')
    .set({ status: 'accepted', providerMessageId: 'w1' })
    .execute();
  expect(await post(delivered)).toBe(200);
  const row = await h.idb.db.selectFrom('whatsappSends').select('status').executeTakeFirst();
  expect(row).toEqual({ status: 'delivered' });
});

test('a person’s own number is kept apart from the store’s', async () => {
  const own = await connect({ userId: ownerId }, '628555444333');
  const body = change('messages', { messages: [text('m1', 'BERHENTI')] }, '628555444333');
  expect(await post(body, address(own))).toBe(200);
  expect((await messages()).map((one) => one.connectionId)).toEqual([own]);
});
