// Profile photos on a device: fetched once per version, kept sealed for when there is no connection,
// gone when the person or an owner takes them away.
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import type { ChatPerson } from '@bolusi/schemas';
import { nodeColumnAead } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { createPersonPhotoStore } from '../bootstrap/person-photos.js';
import { createPersonPhotos } from './person-photos.js';

const ME = '01900000-0000-7000-8000-000000000001';
const ANI = '01900000-0000-7000-8000-000000000002';
const V1 = 'a'.repeat(32);
const V2 = 'b'.repeat(32);
const FACE = 'RkFDRQ==';

let db: ClientDb;
beforeEach(async () => {
  await closeClientDb();
  db = await openClientDb({
    driverFactory: openBetterSqlite3Driver,
    keyStore: { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) },
    aead: nodeColumnAead,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => 1 });
});
afterEach(async () => {
  await closeClientDb();
});

/** The server's photos, and what was asked of it. */
function server() {
  const photos = new Map<string, { version: string; jpeg: string }>();
  const asked: string[] = [];
  let online = true;
  const fetchImpl = ((url: string, init: RequestInit) => {
    if (!online) return Promise.reject(new TypeError('offline'));
    const who = url.split('/').at(-2) ?? '';
    asked.push(`${init.method ?? ''} ${who}`);
    const answer = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (init.method === 'PUT') {
      const { jpeg } = JSON.parse(init.body as string) as { jpeg: string };
      photos.set(ME, { version: V2, jpeg });
      return answer({ version: V2 });
    }
    if (init.method === 'DELETE') {
      if (who !== ME) return answer({}, 403);
      photos.delete(who);
      return answer({ version: null });
    }
    const photo = photos.get(who);
    return photo === undefined ? answer({}, 404) : answer(photo);
  }) as typeof fetch;
  return { photos, asked, fetchImpl, setOnline: (is: boolean) => (online = is) };
}

function device(s: ReturnType<typeof server>) {
  let people: ReadonlyMap<string, ChatPerson> = new Map();
  let now = 0;
  let reads = 0;
  const listeners = new Set<() => void>();
  const photos = createPersonPhotos({
    userId: ME,
    store: createPersonPhotoStore(
      { baseUrl: 'http://srv', deviceToken: () => Promise.resolve('t'), fetchImpl: s.fetchImpl },
      ME,
      db.db,
    ),
    people: {
      state: () => ({ people }),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      peopleChanged: () => (reads += 1),
    },
    now: () => now,
  });
  photos.subscribe(() => undefined);
  const poke = () => {
    for (const listener of listeners) listener();
  };
  return {
    photos,
    poke,
    reads: () => reads,
    later: (ms: number) => (now += ms),
    list: (having: Record<string, string>) => {
      people = new Map(
        [ME, ANI].map((userId) => {
          const photo = having[userId];
          return [
            userId,
            {
              userId,
              name: userId,
              storeIds: [],
              active: true,
              roles: [],
              ...(photo === undefined ? {} : { photo }),
            },
          ];
        }),
      );
      poke();
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a colleague’s photo is fetched when their avatar shows, once, and still shows offline', async () => {
  const s = server();
  s.photos.set(ANI, { version: V1, jpeg: FACE });
  const first = device(s);
  first.list({ [ANI]: V1 });
  await settle();
  expect(s.asked).toEqual([]);
  expect(first.photos.photoOf(ANI)).toBeNull();
  first.photos.want(ANI);
  first.photos.want(ME);
  await settle();
  expect(s.asked).toEqual([`GET ${ANI}`]);
  expect(first.photos.photoOf(ANI)).toBe(`data:image/jpeg;base64,${FACE}`);
  const rows = await db.driver.execute('SELECT body FROM person_photos');
  expect(JSON.stringify(rows.rows)).not.toContain(FACE);

  // The next start, with no connection and before anyone's list is read.
  s.setOnline(false);
  const again = device(s);
  again.photos.want(ANI);
  await settle();
  expect(again.photos.photoOf(ANI)).toBe(`data:image/jpeg;base64,${FACE}`);

  // Taken away: gone from the screen and from the device.
  again.list({});
  await settle();
  expect(again.photos.photoOf(ANI)).toBeNull();
  expect((await db.driver.execute('SELECT * FROM person_photos')).rows).toHaveLength(0);
});

test('a photo that did not come is asked for again, but not at once', async () => {
  const s = server();
  s.photos.set(ANI, { version: V1, jpeg: FACE });
  s.setOnline(false);
  const d = device(s);
  d.list({ [ANI]: V1 });
  d.photos.want(ANI);
  await settle();
  s.setOnline(true);
  d.poke();
  await settle();
  expect(s.asked).toEqual([]);
  d.later(60_000);
  d.poke();
  await settle();
  expect(d.photos.photoOf(ANI)).not.toBeNull();
});

test('a new photo of their own shows at once, and so does taking it away', async () => {
  const s = server();
  const d = device(s);
  d.list({});
  expect(await d.photos.setOwn(FACE)).toBe('done');
  // The list of people is asked for again, so one asked for before cannot take the photo back.
  expect(d.reads()).toBe(1);
  expect(d.photos.photoOf(ME)).toBe(`data:image/jpeg;base64,${FACE}`);
  expect(d.photos.has(ME)).toBe(true);
  expect(await d.photos.remove(ANI)).toBe('refused');
  s.setOnline(false);
  expect(await d.photos.remove(ME)).toBe('offline');
  expect(d.photos.has(ME)).toBe(true);
  s.setOnline(true);
  expect(await d.photos.remove(ME)).toBe('done');
  expect(d.photos.photoOf(ME)).toBeNull();
});
