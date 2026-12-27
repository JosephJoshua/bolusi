// Profile photos (product-scope.md, "Internal chat") over real Postgres and the real routes: who
// sets, sees and removes one, and what a file must be to become one.
import { afterEach, beforeEach, expect, test } from 'vitest';

import type {
  ChatPeopleResponse,
  ChatSyncResponse,
  PersonPhoto,
  PersonPhotoChanged,
} from '@bolusi/schemas';

import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedControlSession,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

/** What a JPEG of this size is made of; the server reads its headers, not its picture. */
function jpeg(width: number, height: number, aside = ''): string {
  const edge = (n: number) => [n >> 8, n & 0xff];
  const note = Buffer.from(aside);
  return Buffer.from([
    ...[0xff, 0xd8],
    ...(aside === '' ? [] : [0xff, 0xe1, ...edge(note.length + 2), ...note]),
    ...[0xff, 0xc0, 0, 11, 8, ...edge(height), ...edge(width), 1, 1, 0x11, 0],
    ...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0xff, 0xd9],
  ]).toString('base64');
}

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A', 'B'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const seat = async (name: string, storeId: string, roleKey = 'technician') => {
    const device = await seedDevice(h, { tenantId: p.tenantId, storeId });
    const userId = await seedUser(h, {
      tenantId: p.tenantId,
      name,
      storeIds: [storeId],
      roleKeys: [roleKey],
    });
    const proof = await asPerson(h, device.token, userId);
    return { userId, headers: { Authorization: `Bearer ${device.token}`, ...proof } };
  };
  const owner = await seedControlSession(h, { tenantId: p.tenantId, userId: p.ownerUserId });
  return {
    p,
    budi: await seat('Budi', storeA),
    ani: await seat('Ani', storeA),
    bosA: await seat('Bos A', storeA, 'store_owner'),
    bosB: await seat('Bos B', storeB, 'store_owner'),
    owner: { userId: p.ownerUserId, headers: { Authorization: `Bearer ${owner}` } },
  };
}

type Seat = { readonly headers: Record<string, string> };
const call = (seat: Seat, method: string, path: string, body?: unknown) =>
  h.app.request(`http://srv.test/v1${path}`, {
    method,
    headers: { ...seat.headers, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const set = (seat: Seat, file: string) => call(seat, 'PUT', '/people/me/photo', { jpeg: file });

test('a person sets their own photo, colleagues see it, and only they or an owner of theirs removes it', async () => {
  const { p, budi, ani, bosA, bosB, owner } = await setup();
  const res = await set(budi, jpeg(256, 256, 'Exif: taken at home'));
  expect(res.status).toBe(200);
  const { version } = (await res.json()) as PersonPhotoChanged;

  const people = (await (await call(ani, 'GET', '/chat/people')).json()) as ChatPeopleResponse;
  expect(people.people.find((one) => one.userId === budi.userId)?.photo).toBe(version);
  expect(people.people.find((one) => one.userId === ani.userId)?.photo).toBeUndefined();

  const path = `/people/${budi.userId}/photo`;
  const seen = (await (await call(bosB, 'GET', path)).json()) as PersonPhoto;
  // Without what the camera wrote beside the picture.
  expect(seen).toEqual({ version, jpeg: jpeg(256, 256) });

  // A colleague, and the owner of a store he does not work at, may not take it away.
  expect((await call(ani, 'DELETE', path)).status).toBe(403);
  expect((await call(bosB, 'DELETE', path)).status).toBe(403);
  expect((await call(ani, 'GET', path)).status).toBe(200);
  expect((await call(bosA, 'DELETE', path)).status).toBe(200);
  expect((await call(ani, 'GET', path)).status).toBe(404);

  // The clock stands still by itself, and the log is read in order of time.
  h.clock.advance(1000);
  await set(budi, jpeg(256, 256));
  expect((await call(owner, 'DELETE', path)).status).toBe(200);
  await set(budi, jpeg(256, 256));
  expect((await call(budi, 'DELETE', path)).status).toBe(200);

  // What an owner did to somebody's photo is in the log; what they did to their own is not.
  const log = await h.idb.forTenant(p.tenantId, (db) =>
    db
      .selectFrom('identityAudit')
      .select(['actorUserId', 'entityId'])
      .where('action', '=', 'user.photo_removed')
      .orderBy('at')
      .orderBy('id')
      .execute(),
  );
  expect(log).toEqual([
    { actorUserId: bosA.userId, entityId: budi.userId },
    { actorUserId: owner.userId, entityId: budi.userId },
  ]);

  // The main owner's is theirs alone.
  expect((await set(owner, jpeg(128, 128))).status).toBe(200);
  expect((await call(bosA, 'DELETE', `/people/${owner.userId}/photo`)).status).toBe(403);
});

test('every chat sync says whether a photo of the business changed since', async () => {
  const { budi, ani } = await setup();
  const other = await setup();
  const mark = async (seat: Seat): Promise<string | undefined> => {
    const res = await call(seat, 'POST', '/chat/sync', { cursor: 0, want: [], changes: [] });
    expect(res.status).toBe(200);
    return ((await res.json()) as ChatSyncResponse).photos;
  };
  const none = await mark(ani);
  expect(none).toBeDefined();
  await set(budi, jpeg(256, 256));
  const one = await mark(ani);
  expect(one).not.toBe(none);
  expect(await mark(ani)).toBe(one);
  expect(await mark(other.ani)).toBe(none);
  await call(budi, 'DELETE', `/people/${budi.userId}/photo`);
  expect(await mark(ani)).not.toBe(one);
});

test('another business neither sees a photo nor removes it, and a device alone sees none', async () => {
  const { budi, owner } = await setup();
  const other = await setup();
  await set(budi, jpeg(256, 256));
  const path = `/people/${budi.userId}/photo`;
  expect((await call(other.ani, 'GET', path)).status).toBe(404);
  expect((await call(other.owner, 'DELETE', path)).status).toBe(200);
  expect((await call(owner, 'GET', path)).status).toBe(200);
  const bare = { headers: { Authorization: budi.headers['Authorization'] ?? '' } };
  expect((await call(bare, 'GET', path)).status).toBe(403);
});

test('only a small square JPEG becomes a photo', async () => {
  const { budi } = await setup();
  const big = Buffer.concat([
    Buffer.from(jpeg(256, 256), 'base64').subarray(0, -2),
    Buffer.alloc(60_000, 1),
    Buffer.from([0xff, 0xd9]),
  ]);
  const bad = [
    jpeg(256, 200),
    jpeg(1024, 1024),
    Buffer.from('<svg onload="x"/>').toString('base64'),
    Buffer.from(jpeg(256, 256), 'base64').subarray(0, 12).toString('base64'),
    big.toString('base64'),
  ];
  for (const file of bad) expect((await set(budi, file)).status).toBe(422);
  expect((await call(budi, 'GET', `/people/${budi.userId}/photo`)).status).toBe(404);
});
