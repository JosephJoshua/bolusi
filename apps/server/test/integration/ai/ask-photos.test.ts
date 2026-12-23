// Photos sent with a question (docs/ai.md, "Photos in a question"): read on a paid key only, kept
// for the person who sent them alone, and deleted with their conversation.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ASK_PHOTO_MAX_BYTES, ASK_PHOTOS_MAX } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AiRequest } from '../../../src/ai/gateway.js';
import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  conversations,
  NOV30,
  scriptedAi,
  type Conversation,
  type ScriptedAi,
} from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ask-photos-'));
  process.env['MEDIA_STORAGE_DIR'] = dir;
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
});
afterEach(async () => {
  await h.close();
  delete process.env['MEDIA_STORAGE_DIR'];
  await fs.rm(dir, { recursive: true, force: true });
});

const jpeg = (mark: string, bytes = 64) => {
  const image = Buffer.alloc(bytes, mark);
  image.set([0xff, 0xd8, 0xff]);
  return { mimeType: 'image/jpeg', image: image.toString('base64') };
};
const ask = (
  token: string,
  userId: string,
  photos: Parameters<typeof askIn>[6],
  conversationId?: string,
) => askIn(h, token, userId, 'Ini nota apa?', conversationId, false, photos);

/** The photos the model was sent, message by message. */
const sent = (request: AiRequest<unknown>) =>
  request.messages.flatMap((message) => {
    const images = message.parts.flatMap((part) => (part.kind === 'image' ? [part.base64] : []));
    return images.length === 0 ? [] : [images];
  });

const files = async () =>
  (await fs.readdir(dir, { recursive: true, withFileTypes: true })).filter((one) => one.isFile());

async function photo(token: string, userId: string, conversationId: string, id: string) {
  const res = await h.app.request(
    `http://srv.test/v1/ai/conversations/${conversationId}/photos/${id}`,
    { headers: { Authorization: `Bearer ${token}`, ...(await asPerson(h, token, userId)) } },
  );
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()), headers: res.headers };
}

test('a photo is read with its question and shown again in the person’s own conversation only', async () => {
  const { owner, manager, cashier, device } = await askShop(h);
  const one = jpeg('a');
  const two = jpeg('b');
  const { status, body } = await ask(device.token, owner, [one, two]);
  expect(status).toBe(200);
  expect(model.calls[0]!.paidOnly).toBe(true);
  expect(sent(model.calls[0]!)).toEqual([[one.image, two.image]]);

  const id = body.conversationId!;
  const opened = (await conversations(h, device.token, owner, `/${id}`)).body as Conversation;
  const photos = opened.turns[0]!.photos!;
  expect(photos).toHaveLength(2);
  const mine = await photo(device.token, owner, id, photos[1]!);
  expect(mine.status).toBe(200);
  expect(mine.bytes.toString('base64')).toBe(two.image);
  expect(mine.headers.get('Cache-Control')).toContain('no-store');

  const other = await ask(device.token, manager, [jpeg('c')]);
  expect((await photo(device.token, manager, id, photos[0]!)).status).toBe(404);
  // Nor through a conversation of their own.
  expect((await photo(device.token, manager, other.body.conversationId!, photos[0]!)).status).toBe(
    404,
  );
  expect((await photo(device.token, cashier, id, photos[0]!)).status).toBe(403);
});

test('a question back may name what is read off the photo', async () => {
  const { owner, device } = await askShop(h);
  const choices = [{ label: 'Rp 150.000' }, { label: 'Rp 180.000' }];
  model.script.push([['ask_back', { question: 'Totalnya yang mana?', choices }]]);
  const { body } = await ask(device.token, owner, [jpeg('a')]);
  expect(body.choices).toEqual(choices);
});

test('a follow-up is sent the latest photos again, on a paid key', async () => {
  const { owner, device } = await askShop(h);
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((mark) => jpeg(mark));
  const { conversationId } = (await ask(device.token, owner, [a!, b!])).body;
  await ask(device.token, owner, [c!, d!], conversationId);
  await askIn(h, device.token, owner, 'berapa totalnya?', conversationId);
  expect(sent(model.calls.at(-1)!)).toEqual([[a!.image], [c!.image, d!.image]]);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
});

test('a conversation goes on when a photo’s file is gone', async () => {
  const { owner, device } = await askShop(h);
  const { conversationId } = (await ask(device.token, owner, [jpeg('a')])).body;
  await fs.rm(dir, { recursive: true, force: true });
  const next = await askIn(h, device.token, owner, 'berapa totalnya?', conversationId);
  expect(next.status).toBe(200);
  expect(sent(model.calls.at(-1)!)).toEqual([]);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
});

test('deleting the conversation deletes its photos, and nobody else can', async () => {
  const { owner, manager, device } = await askShop(h);
  const { conversationId } = (await ask(device.token, owner, [jpeg('a')])).body;
  await ask(device.token, manager, [jpeg('b')]);
  expect(await files()).toHaveLength(2);
  const remove = (userId: string) =>
    conversations(h, device.token, userId, `/${conversationId!}`, 'DELETE');
  expect((await remove(manager)).status).toBe(404);
  expect(await files()).toHaveLength(2);
  expect((await remove(owner)).status).toBe(204);
  expect(await files()).toHaveLength(1);
  expect(await h.idb.db.selectFrom('aiTurnPhotos').select('id').execute()).toHaveLength(1);
});

test('a photo whose file cannot be deleted keeps its conversation, to be deleted again', async () => {
  const { owner, device } = await askShop(h);
  const { conversationId } = (await ask(device.token, owner, [jpeg('a')])).body;
  const [file] = await files();
  const stuck = path.join(file!.parentPath, file!.name);
  await fs.rm(stuck);
  await fs.mkdir(stuck);
  const remove = () =>
    conversations(h, device.token, owner, `/${conversationId!}`, 'DELETE').catch(() => null);
  expect((await remove())?.status).not.toBe(204);
  expect(await h.idb.db.selectFrom('aiTurnPhotos').select('id').execute()).toHaveLength(1);
  await fs.rmdir(stuck);
  expect((await remove())?.status).toBe(204);
  expect(await h.idb.db.selectFrom('aiTurnPhotos').select('id').execute()).toEqual([]);
});

test('what is not a small JPEG is refused, and nothing is kept of a question that failed', async () => {
  const { owner, device } = await askShop(h);
  const notJpeg = { mimeType: 'image/jpeg', image: Buffer.from('<svg/>').toString('base64') };
  const most = Array.from({ length: ASK_PHOTOS_MAX }, () => jpeg('a', ASK_PHOTO_MAX_BYTES));
  expect((await ask(device.token, owner, [notJpeg])).status).toBe(422);
  expect((await ask(device.token, owner, [...most, jpeg('a')])).status).toBe(422);
  expect((await ask(device.token, owner, [jpeg('a', ASK_PHOTO_MAX_BYTES + 4)])).status).toBe(422);
  expect((await ask(device.token, owner, most)).status).toBe(200);
  const kept = (await files()).length;

  model.paid = false;
  expect((await ask(device.token, owner, [jpeg('a')])).status).not.toBe(200);
  expect(await files()).toHaveLength(kept);
});
