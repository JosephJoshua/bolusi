// GET /v1/media/:id (download) — the device-scoped read (api/03-media §2 = the sync pull rule),
// the §2.2 existence-oracle defense (every out-of-scope/incomplete/nonexistent id → an
// indistinguishable 404), headers, and 304. Fixtures are asserted to EXIST (owner handle) before a
// 404 is believed — an empty store would pass the 404 legs vacuously (testing-guide T-14b).
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { TenantDb } from '@bolusi/db-server';

import { mayReadMedia } from '../../../src/media/reads.js';
import { serverModuleRegistry } from '../../../src/deps.js';
import {
  buildImage,
  detUuidV7,
  downloadReq,
  initBodyFor,
  initReq,
  makeMediaHarness,
  sha256Hex,
  type MediaHarness,
} from '../../helpers/media.js';

let h: MediaHarness;
beforeAll(async () => {
  h = await makeMediaHarness();
});
afterAll(async () => {
  await h.close();
});

async function bodyOf(res: Response): Promise<string> {
  return res.text();
}

describe('download scope matrix (api/03 §2)', () => {
  test('same tenant + same store → 200; store_id NULL → 200 (tenant-wide)', async () => {
    const ctx = await h.seedDevice('dl-in'); // tenant A, store S1
    const sameStore = buildImage(400, 'image/jpeg', 'dl-in-same');
    const nullStore = buildImage(400, 'image/png', 'dl-in-null');
    const a = await h.seedCompleteMedia({
      tenantId: ctx.tenantId,
      storeId: ctx.storeId,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      bytes: sameStore,
      mime: 'image/jpeg',
      seed: 'dl-in-same',
    });
    const b = await h.seedCompleteMedia({
      tenantId: ctx.tenantId,
      storeId: null,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      bytes: nullStore,
      mime: 'image/png',
      seed: 'dl-in-null',
    });

    const r1 = await h.app.request(downloadReq(a.mediaId, ctx.auth));
    expect(r1.status).toBe(200);
    expect(sha256Hex(new Uint8Array(await r1.arrayBuffer()))).toBe(sha256Hex(sameStore));

    const r2 = await h.app.request(downloadReq(b.mediaId, ctx.auth));
    expect(r2.status).toBe(200);
    expect(sha256Hex(new Uint8Array(await r2.arrayBuffer()))).toBe(sha256Hex(nullStore));
  });

  test('all out-of-scope / incomplete / nonexistent ids → an indistinguishable 404', async () => {
    const ctx = await h.seedDevice('dl-scope'); // tenant A, store S1

    // Leg 1: same tenant, a store the device is NOT assigned to (S2).
    const s2 = await h.seedStore(ctx.tenantId, 'dl-scope-s2');
    const otherStore = await h.seedCompleteMedia({
      tenantId: ctx.tenantId,
      storeId: s2,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      bytes: buildImage(300, 'image/jpeg', 'dl-scope-s2'),
      seed: 'dl-scope-s2',
    });

    // Leg 2: another tenant entirely.
    const other = await h.seedDevice('dl-scope-b'); // tenant B
    const otherTenant = await h.seedCompleteMedia({
      tenantId: other.tenantId,
      storeId: other.storeId,
      deviceId: other.deviceId,
      userId: other.userId,
      bytes: buildImage(300, 'image/png', 'dl-scope-b'),
      mime: 'image/png',
      seed: 'dl-scope-b',
    });

    // Leg 3: a receiving (incomplete) media in the device's OWN scope.
    const incompleteId = detUuidV7('dl-scope-inc:media');
    const incBytes = buildImage(300, 'image/jpeg', 'dl-scope-inc');
    await h.app.request(initReq(incompleteId, initBodyFor(ctx, incBytes, 'image/jpeg'), ctx.auth));

    // Leg 4: a nonexistent id.
    const nonexistent = detUuidV7('dl-scope-none');

    // NON-VACUITY (T-14b): every hidden row EXISTS (owner handle) before we assert 404.
    const existing = await h.db
      .selectFrom('media')
      .select('id')
      .where('id', 'in', [otherStore.mediaId, otherTenant.mediaId, incompleteId])
      .execute();
    expect(existing.map((r) => r.id).sort()).toEqual(
      [otherStore.mediaId, otherTenant.mediaId, incompleteId].sort(),
    );

    const legs = [otherStore.mediaId, otherTenant.mediaId, incompleteId, nonexistent];
    const responses: { status: number; body: string; etag: string | null }[] = [];
    for (const id of legs) {
      const res = await h.app.request(downloadReq(id, ctx.auth));
      responses.push({
        status: res.status,
        body: await bodyOf(res),
        etag: res.headers.get('ETag'),
      });
    }
    for (const r of responses) {
      expect(r.status).toBe(404);
      expect(JSON.parse(r.body).error.code).toBe('MEDIA_NOT_FOUND');
      expect(r.etag).toBeNull(); // no header distinguishes the legs
    }
    // Byte-indistinguishable: every leg's response body is identical.
    expect(new Set(responses.map((r) => r.body)).size).toBe(1);
  });
});

describe('download is limited to who may read a change naming it (audit 2026-12-07)', () => {
  test('another device of the store gets it only once a change it may read names it', async () => {
    const uploader = await h.seedDevice('dl-read-up');
    const other = await h.seedDeviceInTenant('dl-read-other', uploader);
    const photo = async (seed: string) =>
      h.seedCompleteMedia({
        tenantId: uploader.tenantId,
        storeId: uploader.storeId,
        deviceId: uploader.deviceId,
        userId: uploader.userId,
        bytes: buildImage(300, 'image/jpeg', seed),
        seed,
      });
    const named = async (mediaId: string, opType: string, deviceId = uploader.deviceId) =>
      h.db
        .insertInto('mediaReads')
        .values({ tenantId: uploader.tenantId, mediaId, opType, deviceId })
        .execute();

    // Nothing names it yet: the uploader alone.
    const fresh = await photo('dl-read-fresh');
    expect((await h.app.request(downloadReq(fresh.mediaId, uploader.auth))).status).toBe(200);
    expect((await h.app.request(downloadReq(fresh.mediaId, other.auth))).status).toBe(404);

    // Named by a change read with a permission nobody at this store holds (a cost's nota photo).
    const owners = await photo('dl-read-owners');
    await named(owners.mediaId, 'money.cash_moved');
    expect((await h.app.request(downloadReq(owners.mediaId, other.auth))).status).toBe(404);
    // Not even by the device that took it: a counter phone does not open a KTP it has sent.
    expect((await h.app.request(downloadReq(owners.mediaId, uploader.auth))).status).toBe(404);
    // A session that proves nobody adds nothing.
    const forged = downloadReq(owners.mediaId, other.auth, { 'X-Person-Session': 'bps_nobody' });
    expect((await h.app.request(forged)).status).toBe(404);

    // Review 2026-12-09: a tampered app on another device names the owner's photo id in a change
    // everyone reads (its own note). Only the taking device's changes count, so it opens nothing.
    await named(owners.mediaId, 'notes.note_created', other.deviceId);
    expect((await h.app.request(downloadReq(owners.mediaId, other.auth))).status).toBe(404);

    // Also named by a change every device reads: now it is the store's.
    await named(owners.mediaId, 'platform.conflict_detected');
    expect((await h.app.request(downloadReq(owners.mediaId, other.auth))).status).toBe(200);
  });

  test("a supplier's nota, which prints buy prices, opens for who buys, not for who receives", async () => {
    const registry = serverModuleRegistry.operations;
    const receives = [registry.readPermissionFor('purchasing.nota_photographed')!];
    const uploader = await h.seedDevice('dl-nota-up');
    const { mediaId } = await h.seedCompleteMedia({
      tenantId: uploader.tenantId,
      storeId: uploader.storeId,
      deviceId: uploader.deviceId,
      userId: uploader.userId,
      bytes: buildImage(300, 'image/jpeg', 'dl-nota'),
      seed: 'dl-nota',
    });
    await h.db
      .insertInto('mediaReads')
      .values({
        tenantId: uploader.tenantId,
        mediaId,
        opType: 'purchasing.nota_photographed',
        deviceId: uploader.deviceId,
      })
      .execute();
    const may = (readSet: readonly string[]) =>
      mayReadMedia(
        h.db as unknown as TenantDb,
        registry,
        { id: mediaId, deviceId: uploader.deviceId },
        { deviceId: uploader.deviceId, readSet },
      );
    expect(await may(receives)).toBe(false);
    expect(await may([...receives, 'purchasing.buy'])).toBe(true);
  });
});

describe('download headers & conditional', () => {
  test('headers: Content-Type/Length, ETag, immutable Cache-Control; bytes hash-match', async () => {
    const ctx = await h.seedDevice('dl-hdr');
    const bytes = buildImage(777, 'image/png', 'dl-hdr');
    const m = await h.seedCompleteMedia({
      tenantId: ctx.tenantId,
      storeId: ctx.storeId,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      bytes,
      mime: 'image/png',
      seed: 'dl-hdr',
    });
    const res = await h.app.request(downloadReq(m.mediaId, ctx.auth));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Length')).toBe(String(bytes.length));
    expect(res.headers.get('ETag')).toBe(`"${m.sha256}"`);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(sha256Hex(new Uint8Array(await res.arrayBuffer()))).toBe(m.sha256);
  });

  test('If-None-Match matching ETag → 304, no body', async () => {
    const ctx = await h.seedDevice('dl-304');
    const bytes = buildImage(400, 'image/jpeg', 'dl-304');
    const m = await h.seedCompleteMedia({
      tenantId: ctx.tenantId,
      storeId: ctx.storeId,
      deviceId: ctx.deviceId,
      userId: ctx.userId,
      bytes,
      seed: 'dl-304',
    });
    const res = await h.app.request(
      downloadReq(m.mediaId, ctx.auth, { 'If-None-Match': `"${m.sha256}"` }),
    );
    expect(res.status).toBe(304);
    expect((await res.text()).length).toBe(0);
  });
});
