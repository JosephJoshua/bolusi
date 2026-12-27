// Photos sent in Chat are described once and found by what they show (docs/ai.md, "Photos in
// Chat"): only the sender's own file, only on a paid key, and never paid for twice.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { CHAT_LEVEL, storeConversationId } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { AiBudgetError } from '../../../src/ai/budget.js';
import { describeChatPhotos } from '../../../src/ai/chat-photos.js';
import { AiUnavailableError, type AiGateway } from '../../../src/ai/gateway.js';
import { findMessages } from '../../../src/chat/lookup.js';
import { syncChat } from '../../../src/chat/service.js';
import { LocalDiskBlobStore, mediaStorageKey } from '../../../src/media/blob-store.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';

import { askShop, NOV30, scriptedAi } from './asking.js';

const NOTA = 'Nota Toko Papua Cellular, 12 LCD, total Rp 3.720.000.';
const MINUTE = 60_000;

let h: IdentityHarness;
let shop: Awaited<ReturnType<typeof askShop>>;
let dir: string;
let calls: Parameters<AiGateway['run']>[];
let answer: () => Promise<string>;

beforeEach(async () => {
  h = await makeIdentityHarness({ deps: () => ({ ai: scriptedAi().ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  dir = await mkdtemp(path.join(os.tmpdir(), 'bolusi-chat-photos-'));
  calls = [];
  answer = () => Promise.resolve(NOTA);
});
afterEach(async () => {
  await h.close();
  await rm(dir, { recursive: true, force: true });
});

const ai = {
  async run(...call: Parameters<AiGateway['run']>) {
    calls.push(call);
    return { value: await answer(), model: 'gemini-3.1-flash-lite', costMilliRp: 9_000 };
  },
} as unknown as AiGateway;
const describe = () =>
  describeChatPhotos(
    {
      forTenant: h.idb.forTenant,
      now: () => h.clock.now(),
      ai,
      blobStore: new LocalDiskBlobStore(dir),
    },
    shop.tenantId,
  );

/** A photo this device uploaded. */
async function photo(status = 'complete'): Promise<string> {
  const id = uuidv7(h.clock.now());
  const key = mediaStorageKey(shop.tenantId, id);
  await new LocalDiskBlobStore(dir).put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  await h.idb.db
    .insertInto('media')
    .values({
      id,
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      deviceId: shop.device.deviceId,
      type: 'image',
      mimeType: 'image/jpeg',
      byteSize: 7n,
      sha256: 'a'.repeat(64),
      chunkSize: 262_144,
      chunksTotal: 1,
      capturedAt: BigInt(h.clock.now()),
      capturedByUserId: shop.manager,
      createdAt: BigInt(h.clock.now()),
      completedAt: BigInt(h.clock.now()),
      status,
      storageKey: key,
    })
    .execute();
  return id;
}

const change = (one: object, deviceId = shop.device.deviceId) =>
  h.idb.forTenant(shop.tenantId, (db) =>
    syncChat(
      db,
      { tenantId: shop.tenantId, userId: shop.manager, deviceId },
      { cursor: 0, want: [], changes: [{ ...one, changeId: uuidv7(NOV30) } as never] },
      NOV30,
      CHAT_LEVEL,
    ),
  );

async function send(
  mediaId: string,
  {
    deviceId = shop.device.deviceId,
    conversationId = storeConversationId(shop.storeA),
  }: { readonly deviceId?: string; readonly conversationId?: string } = {},
): Promise<string> {
  const messageId = uuidv7(NOV30);
  const { results } = await change(
    {
      type: 'message.send',
      messageId,
      conversationId,
      body: '',
      media: [
        {
          kind: 'image',
          mediaId,
          mime: 'image/jpeg',
          sha256: 'a'.repeat(64),
          sizeBytes: 7,
        },
      ],
      card: null,
      location: null,
      replyTo: null,
      mentions: [],
      announcement: false,
      forwardOf: null,
      sentAt: NOV30,
    },
    deviceId,
  );
  expect(results).toMatchObject([{ status: 'ok' }]);
  return messageId;
}

const found = async (...words: string[]) =>
  (
    await h.idb.forTenant(shop.tenantId, (db) =>
      findMessages(db, { chats: [storeConversationId(shop.storeA)], searches: [words] }, 10),
    )
  ).rows.map((one) => ({ id: one.id, photos: one.photos }));

test('a photo is described once, on a paid key, and found by what it shows', async () => {
  const id = await send(await photo());
  await describe();
  expect(calls).toHaveLength(1);
  const [caller, feature, request] = calls[0]!;
  expect([caller, feature, request.paidOnly]).toEqual([
    { tenantId: shop.tenantId, storeId: shop.storeA, userId: null },
    'chatPhotos',
    true,
  ]);
  expect(await found('papua', 'cellular')).toEqual([{ id, photos: [NOTA] }]);
  expect(await found('baterai')).toEqual([]);
  await describe();
  expect(calls).toHaveLength(1);
});

test('a photo sent again is not paid for again, and is found in both places', async () => {
  const mediaId = await photo();
  const first = await send(mediaId);
  await describe();
  const second = await send(mediaId);
  await describe();
  expect(calls).toHaveLength(1);
  expect((await found('cellular')).map((one) => one.id).sort()).toEqual([first, second].sort());
});

test("naming a photo another device took tells nothing of it, whoever's was described", async () => {
  const mediaId = await photo();
  await send(mediaId, { deviceId: uuidv7(NOV30) });
  await describe();
  expect(calls).toHaveLength(0);
  const own = await send(mediaId);
  await describe();
  expect(await found('cellular')).toEqual([{ id: own, photos: [NOTA] }]);
});

test('a photo still uploading waits, and one of a deleted message is left alone', async () => {
  const waiting = await photo('receiving');
  await send(waiting);
  const gone = await send(await photo());
  await change({ type: 'message.delete', messageId: gone });
  await describe();
  expect(calls).toHaveLength(0);
  await h.idb.db
    .updateTable('media')
    .set({ status: 'complete' })
    .where('id', '=', waiting)
    .execute();
  await describe();
  expect(calls).toHaveLength(1);
});

test('a described photo is found by nobody once its message is deleted', async () => {
  const id = await send(await photo());
  await describe();
  await change({ type: 'message.delete', messageId: id });
  expect(await found('cellular')).toEqual([]);
  const row = await h.idb.db
    .selectFrom('chatMessages')
    .select('photoText')
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  expect(row.photoText).toBe('');
});

test.each([
  ['the limit is spent', () => new AiBudgetError('business', '')],
  ['there is no paid key', () => new AiUnavailableError(undefined)],
  ['the provider is down', () => new AiUnavailableError('gemini: HTTP 503')],
])('when %s every photo waits, and the next run describes them', async (_why, error) => {
  await send(await photo());
  await send(await photo());
  answer = () => Promise.reject(error());
  await describe();
  expect(calls).toHaveLength(1);
  answer = () => Promise.resolve(NOTA);
  await describe();
  expect(calls).toHaveLength(3);
  expect(await found('cellular')).toHaveLength(2);
});

test('a photo no model can describe is tried three times, apart', async () => {
  await send(await photo());
  answer = () => Promise.reject(new AiUnavailableError('the reply is not JSON', true));
  for (let run = 1; run <= 5; run += 1) {
    await describe();
    // At once again changes nothing: it waits first.
    await describe();
    expect(calls).toHaveLength(Math.min(run, 3));
    h.clock.set(h.clock.now() + 11 * MINUTE);
  }
});

test("a store's own limit holds back that store's photos only", async () => {
  const group = uuidv7(NOV30);
  await change({
    type: 'group.create',
    conversationId: group,
    title: 'Teknisi',
    memberIds: [shop.cashier],
  });
  await send(await photo(), { conversationId: group });
  await send(await photo());
  answer = () => {
    const [caller] = calls.at(-1)!;
    return caller.storeId === null
      ? Promise.resolve(NOTA)
      : Promise.reject(new AiBudgetError('store', caller.storeId));
  };
  await describe();
  expect(calls.map(([caller]) => caller.storeId)).toEqual([shop.storeA, null]);
});

test('one run describes them all, also when some were sent twice', async () => {
  const twice = await photo();
  for (let n = 0; n < 12; n += 1) await send(await photo());
  await send(twice);
  await send(twice);
  await describe();
  expect(calls).toHaveLength(13);
  expect(await found('cellular')).toHaveLength(10);
});

test('a photo whose message is deleted while others are described is not sent out', async () => {
  const second = await send(await photo());
  await send(await photo());
  answer = async () => {
    await change({ type: 'message.delete', messageId: second });
    return NOTA;
  };
  await describe();
  expect(calls).toHaveLength(1);
});

test('two runs at once pay for a photo once', async () => {
  for (let n = 0; n < 4; n += 1) await send(await photo());
  await Promise.all([describe(), describe()]);
  expect(calls).toHaveLength(4);
});
