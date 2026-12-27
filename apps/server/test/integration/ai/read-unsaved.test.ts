// A photo read for a form that is not saved yet (docs/ai.md): the device's own media client puts it
// on the server the moment the form asks, over the real upload protocol, though no change names it.
// Nobody else sees it, a change can still name it afterwards, and one nobody saved is cleared.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createUuidV7Generator, type MediaFilePort } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import { createMediaClient, type MediaClient } from '@bolusi/device/media/client';
import { createFetchMediaTransport } from '@bolusi/device/media/transport';
import { openNodeSqliteDriver } from '@bolusi/node-sqlite';
import { ReadReceiptRes, type ReceiptReading } from '@bolusi/schemas';
import { noblePort, nodeColumnAead } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AiGateway } from '../../../src/ai/gateway.js';
import { UNNAMED_MEDIA_MS } from '../../../src/media/sweep.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';
import { buildImage } from '../../helpers/media.js';

const BASE = 'http://srv.test';
const RECEIPT: ReceiptReading = {
  shop: 'SPBU 84.981.01',
  date: '2026-11-30',
  what: 'Bensin motor',
  totalRp: 30_000,
  sure: true,
  categoryId: null,
};

let h: IdentityHarness;
let dir: string;
let db: ClientDb;
let client: MediaClient;
const files = new Map<string, Uint8Array>();
let online = true;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'bolusi-ai-unsaved-'));
  process.env['MEDIA_STORAGE_DIR'] = dir;
  online = true;
  const ai: AiGateway = {
    run: () => Promise.resolve({ value: RECEIPT as never, model: 'm', costMilliRp: 1 }),
  };
  h = await makeIdentityHarness({ deps: () => ({ ai }) });
  db = await openClientDb({
    keyStore: { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) },
    aead: nodeColumnAead,
    driverFactory: openNodeSqliteDriver,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => h.clock.now() });
});
afterEach(async () => {
  client.stop();
  await client.settle();
  await closeClientDb();
  await h.close();
  delete process.env['MEDIA_STORAGE_DIR'];
  await rm(dir, { recursive: true, force: true });
  files.clear();
});

/** The app served to the device's own transports; offline, the request never lands. */
const overWire = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  if (!online) throw new TypeError('Network request failed');
  return h.app.request(String(input), init);
};

const port: MediaFilePort = {
  readChunk: async (file, offset, length) => files.get(file)!.subarray(offset, offset + length),
  hashFile: async (file) => createHash('sha256').update(files.get(file)!).digest('hex'),
  sizeOf: async (file) => files.get(file)!.byteLength,
  exists: async (file) => files.has(file),
  deleteFile: async (file) => {
    files.delete(file);
  },
};

interface ReadAnswer {
  readonly kind: 'read';
  readonly result: ReadReceiptRes;
}

async function counterDevice() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['A'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const storeId = p.storeIds[0]!;
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId });
  const other = await seedDevice(h, { tenantId: p.tenantId, storeId });
  const manager = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'M',
    storeIds: [storeId],
    roleKeys: ['manager'],
  });
  const token = () => Promise.resolve(device.token);
  client = createMediaClient({
    db,
    heldOpTypes: () => [],
    transport: createFetchMediaTransport({
      baseUrl: BASE,
      deviceToken: token,
      fetchImpl: overWire as typeof fetch,
    }),
    files: port,
    scratch: { read: port.readChunk, size: port.sizeOf },
    compressor: { compress: () => Promise.reject(new Error('not used')) },
    crypto: noblePort,
    clock: { now: () => h.clock.now() },
    // No timer ever fires: what goes up here goes because the form asked.
    timer: { schedule: () => () => undefined },
    appState: { current: () => 'active', subscribe: () => () => undefined },
    netInfo: { subscribe: () => () => undefined },
    freeSpaceBytes: () => 10_000_000_000,
    moveToDocuments: async (from, id, extension) => {
      files.set(`/documents/${id}.${extension}`, files.get(from)!);
      return `/documents/${id}.${extension}`;
    },
    writeToCache: () => '/cache/none',
    findCached: () => null,
    writeCached: () => Promise.reject(new Error('not used')),
    evictCached: () => undefined,
    listRemoteCache: () => [],
    toRenderUri: (file) => Promise.resolve(file),
    clearRenderTemps: () => undefined,
    newId: createUuidV7Generator({
      now: () => h.clock.now(),
      randomBytes: (n) => noblePort.randomBytes(n),
    }),
    location: { getBestFix: () => null },
    background: null,
    onError: (error) => {
      throw error;
    },
  });
  files.set('/cache/shot.jpg', buildImage(300_000, 'image/jpeg', 'receipt'));
  const taken = await client.importImage(
    { tenantId: p.tenantId, storeId, userId: manager, deviceId: device.deviceId },
    { uri: '/cache/shot.jpg', mime: 'image/jpeg' },
  );
  if (taken.kind !== 'imported') throw new Error(taken.kind);
  const proof = await asPerson(h, device.token, manager);
  /** What the device's reader does (its bootstrap/ai-transport.ts): send the photo first, then ask. */
  const reader = async (mediaId: string): Promise<{ kind: 'notYet' } | ReadAnswer> => {
    void client.sendForReading(mediaId);
    if (!online) return { kind: 'notYet' };
    const res = await h.app.request(`${BASE}/v1/ai/read/receipt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...proof,
      },
      body: JSON.stringify({ mediaId, categories: [] }),
    });
    if (res.status === 404) return { kind: 'notYet' };
    expect(res.status).toBe(200);
    return { kind: 'read', result: ReadReceiptRes.parse(await res.json()) };
  };
  /** As the form does: asks, and asks again once the upload the ask started has run. */
  const read = async () => {
    const first = await reader(taken.ref.mediaId);
    await client.settle();
    return first.kind === 'notYet' ? reader(taken.ref.mediaId) : first;
  };
  return { p, device, other, manager, ref: taken.ref, reader, read };
}

test('a photo no change names is sent when a form asks to have it read, and read', async () => {
  const { ref, read, other, manager, reader } = await counterDevice();

  // Offline the form is told so and stays usable; the same ask after it is back reads it.
  online = false;
  expect(await read()).toEqual({ kind: 'notYet' });
  online = true;
  h.clock.advance(5_000);
  expect(await read()).toEqual({ kind: 'read', result: { reading: RECEIPT } });

  // Only the device that took it may have it: another device of the store does not know it.
  const asOther = await h.app.request(`${BASE}/v1/ai/read/receipt`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${other.token}`,
      ...(await asPerson(h, other.token, manager)),
    },
    body: JSON.stringify({ mediaId: ref.mediaId, categories: [] }),
  });
  expect(asOther.status).toBe(404);

  // Saved afterwards, the change takes the photo that is already up.
  await client.attach(ref, { id: 'op-1', userId: manager });
  const row = await db.db
    .selectFrom('mediaItems')
    .select(['attachedToOperationId', 'uploadStatus'])
    .where('id', '=', ref.mediaId)
    .executeTakeFirstOrThrow();
  expect(row).toEqual({ attachedToOperationId: 'op-1', uploadStatus: 'uploaded' });
  expect((await reader(ref.mediaId)).kind).toBe('read');
});

test('a photo read and never saved is cleared, once its device can hold no change for it', async () => {
  const { p, device, ref, read } = await counterDevice();
  await read();
  const held = () =>
    h.idb.db.selectFrom('media').select('id').where('id', '=', ref.mediaId).executeTakeFirst();
  /** Another photo read later, which is when old ones are cleared. */
  const readAnother = async () => {
    files.set('/cache/shot.jpg', buildImage(400, 'image/jpeg', `later-${h.clock.now()}`));
    const later = await client.importImage(
      {
        tenantId: p.tenantId,
        storeId: p.storeIds[0]!,
        userId: p.ownerUserId,
        deviceId: device.deviceId,
      },
      { uri: '/cache/shot.jpg', mime: 'image/jpeg' },
    );
    if (later.kind !== 'imported') throw new Error(later.kind);
    await client.sendForReading(later.ref.mediaId);
    await client.settle();
    const res = await h.app.request(`${BASE}/v1/ai/read/receipt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, p.ownerUserId)),
      },
      body: JSON.stringify({ mediaId: later.ref.mediaId, categories: [] }),
    });
    expect(res.status).toBe(200);
  };
  const synced = (at: number) =>
    h.idb.db
      .updateTable('devices')
      .set({ lastSyncAt: String(at) })
      .where('id', '=', device.deviceId)
      .execute();

  // A device silent since then may still hold the change that names it.
  await synced(h.clock.now());
  h.clock.advance(UNNAMED_MEDIA_MS + 1);
  await readAnother();
  expect(await held()).toBeDefined();

  await synced(h.clock.now());
  // A photo a change names is evidence, however old.
  await h.idb.db
    .insertInto('mediaReads')
    .values({
      tenantId: p.tenantId,
      mediaId: ref.mediaId,
      deviceId: device.deviceId,
      opType: 'money.spent',
    })
    .execute();
  await readAnother();
  expect(await held()).toBeDefined();

  await h.idb.db.deleteFrom('mediaReads').where('mediaId', '=', ref.mediaId).execute();
  await readAnother();
  expect(await held()).toBeUndefined();
});
