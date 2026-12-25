// Uploads left unfinished for 48 hours are cleared by the tenant's next upload init, and a device
// that comes back afterwards starts the upload over. An uploaded item is deleted for good only when
// nothing at all names it.
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  ABANDONED_UPLOAD_MS,
  NAMED_BY,
  NOT_A_NAME,
  sweepUnnamedMedia,
  UNNAMED_MEDIA_MS,
} from '../../../src/media/sweep.js';
import { readError } from '../../helpers/http.js';
import {
  buildImage,
  chunkReq,
  detUuid,
  detUuidV7,
  initBodyFor,
  initReq,
  makeMediaHarness,
  completeReq,
  statusReq,
  uploadFull,
  type DeviceContext,
  type InitBody,
  type MediaHarness,
} from '../../helpers/media.js';

let h: MediaHarness;
beforeAll(async () => {
  h = await makeMediaHarness();
});
afterAll(async () => {
  await h.close();
});

const HOUR = 60 * 60 * 1000;
const CHUNK = 262144;

/** Upload `bytes` under `id` from `init` to `complete`. */
async function uploadAs(id: string, body: InitBody, bytes: Uint8Array, auth: string) {
  expect((await h.app.request(initReq(id, body, auth))).status).toBe(200);
  for (let i = 0; i * CHUNK < bytes.length; i += 1) {
    const part = bytes.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, bytes.length));
    expect((await h.app.request(chunkReq(id, i, part, auth))).status).toBe(200);
  }
  expect((await h.app.request(completeReq(id, auth))).status).toBe(200);
}

async function mediaRow(tenantId: string, id: string) {
  return h.db
    .selectFrom('media')
    .select(['status'])
    .where('tenantId', '=', tenantId)
    .where('id', '=', id)
    .executeTakeFirst();
}

async function chunkCount(tenantId: string, id: string): Promise<number> {
  const rows = await h.db
    .selectFrom('mediaChunks')
    .select('chunkIndex')
    .where('tenantId', '=', tenantId)
    .where('mediaId', '=', id)
    .execute();
  return rows.length;
}

describe('abandoned upload sweep', () => {
  test('an upload idle for 48 hours is cleared by the next init; a fresh one is kept', async () => {
    const ctx = await h.seedDevice('sweep-basic');
    // Two chunks, so one can be sent and the other left missing.
    const bytes = buildImage(262144 + 100, 'image/jpeg', 'sweep-basic');
    const stale = detUuidV7('sweep-basic:stale');
    const staleBody = initBodyFor(ctx, bytes, 'image/jpeg');
    expect((await h.app.request(initReq(stale, staleBody, ctx.auth))).status).toBe(200);
    expect(
      (await h.app.request(chunkReq(stale, 0, bytes.subarray(0, 262144), ctx.auth))).status,
    ).toBe(200);

    h.clock.advance(ABANDONED_UPLOAD_MS - HOUR);
    const recent = detUuidV7('sweep-basic:recent');
    const recentBytes = buildImage(400, 'image/jpeg', 'sweep-basic-recent');
    expect(
      (await h.app.request(initReq(recent, initBodyFor(ctx, recentBytes, 'image/jpeg'), ctx.auth)))
        .status,
    ).toBe(200);
    // Not yet 48 hours since the stale one's last chunk.
    expect(await mediaRow(ctx.tenantId, stale)).toEqual({ status: 'receiving' });

    h.clock.advance(2 * HOUR);
    const next = detUuidV7('sweep-basic:next');
    const nextBytes = buildImage(300, 'image/jpeg', 'sweep-basic-next');
    expect(
      (await h.app.request(initReq(next, initBodyFor(ctx, nextBytes, 'image/jpeg'), ctx.auth)))
        .status,
    ).toBe(200);

    expect(await mediaRow(ctx.tenantId, stale)).toBeUndefined();
    expect(await chunkCount(ctx.tenantId, stale)).toBe(0);
    expect(await mediaRow(ctx.tenantId, recent)).toEqual({ status: 'receiving' });

    // The device coming back is told the upload is gone, and starting over completes it.
    const status = await h.app.request(statusReq(stale, ctx.auth));
    expect(status.status).toBe(404);
    expect((await readError(status)).error.code).toBe('MEDIA_NOT_FOUND');
    await uploadAs(stale, staleBody, bytes, ctx.auth);
    expect(await mediaRow(ctx.tenantId, stale)).toEqual({ status: 'complete' });
  });

  test('a recent chunk keeps an old upload; finished uploads are never touched', async () => {
    const ctx = await h.seedDevice('sweep-active');
    const bytes = buildImage(262144 + 100, 'image/jpeg', 'sweep-active');
    const slow = detUuidV7('sweep-active:slow');
    expect(
      (await h.app.request(initReq(slow, initBodyFor(ctx, bytes, 'image/jpeg'), ctx.auth))).status,
    ).toBe(200);
    const doneBytes = buildImage(500, 'image/jpeg', 'sweep-active-done');
    const { mediaId: done } = await uploadFull(
      h,
      ctx,
      doneBytes,
      'image/jpeg',
      'sweep-active-done',
    );

    h.clock.advance(ABANDONED_UPLOAD_MS);
    expect(
      (await h.app.request(chunkReq(slow, 0, bytes.subarray(0, 262144), ctx.auth))).status,
    ).toBe(200);
    h.clock.advance(2 * HOUR);
    const trigger = detUuidV7('sweep-active:trigger');
    const triggerBytes = buildImage(300, 'image/jpeg', 'sweep-active-trigger');
    expect(
      (
        await h.app.request(
          initReq(trigger, initBodyFor(ctx, triggerBytes, 'image/jpeg'), ctx.auth),
        )
      ).status,
    ).toBe(200);

    expect(await mediaRow(ctx.tenantId, slow)).toEqual({ status: 'receiving' });
    expect(await chunkCount(ctx.tenantId, slow)).toBe(1);
    expect(await mediaRow(ctx.tenantId, done)).toEqual({ status: 'complete' });
  });

  test("one tenant's init never clears another tenant's uploads", async () => {
    const a = await h.seedDevice('sweep-tenant-a');
    const b = await h.seedDevice('sweep-tenant-b');
    const bytes = buildImage(500, 'image/jpeg', 'sweep-tenant');
    const held = detUuidV7('sweep-tenant:held');
    expect(
      (await h.app.request(initReq(held, initBodyFor(b, bytes, 'image/jpeg'), b.auth))).status,
    ).toBe(200);

    h.clock.advance(ABANDONED_UPLOAD_MS + HOUR);
    const other = detUuidV7('sweep-tenant:other');
    expect(
      (await h.app.request(initReq(other, initBodyFor(a, bytes, 'image/jpeg'), a.auth))).status,
    ).toBe(200);

    expect(await mediaRow(b.tenantId, held)).toEqual({ status: 'receiving' });
  });
});

describe('unnamed media sweep', () => {
  /** An item AI read, whose device has synced since; `seedCompleteMedia` completes it at 2. */
  async function oldItem(seed: string, lastSyncAt = UNNAMED_MEDIA_MS, read = true) {
    const ctx = await h.seedDevice(seed);
    await h.db
      .updateTable('devices')
      .set({ lastSyncAt: String(lastSyncAt) })
      .where('id', '=', ctx.deviceId)
      .execute();
    const media = await h.seedCompleteMedia({
      ...ctx,
      bytes: buildImage(300, 'image/jpeg', seed),
      seed,
    });
    if (read) {
      await h.db
        .insertInto('aiReads')
        .values({
          tenantId: ctx.tenantId,
          mediaId: media.mediaId,
          kind: 'nota',
          result: '{}',
          model: 'm',
          costMrp: '0',
          readBy: ctx.userId,
          createdAt: '2',
        })
        .execute();
    }
    return { ctx, ...media };
  }
  const sweep = (ctx: DeviceContext, now = UNNAMED_MEDIA_MS + 3) =>
    h.testDb.appForTenant(ctx.tenantId, (db) => sweepUnnamedMedia(db, ctx.tenantId, now));

  /** Words a CHECK allows, where any other text would not do. */
  const ALLOWED: Readonly<Record<string, string>> = {
    'chat_message_media.kind': 'image',
    'chat_message_media.mime': 'image/jpeg',
    'chat_photo_texts.state': 'done',
    'cost_nota_checks.outcome': 'reading',
    'handover_photo_checks.outcome': 'reading',
  };

  /** A row of `table` with `column` holding `mediaId`, whatever its other columns need. */
  async function nameIn(table: string, column: string, ctx: DeviceContext, mediaId: string) {
    if (table === 'users') {
      await sql`UPDATE users SET photo_media_id = ${mediaId} WHERE id = ${ctx.userId}`.execute(
        h.db,
      );
      return;
    }
    const columns = await sql<{ name: string; type: string }>`
      SELECT column_name AS name, data_type AS type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ${table}
         AND is_nullable = 'NO' AND column_default IS NULL
    `.execute(h.db);
    const row = new Map(
      columns.rows.map(({ name, type }) => [
        name,
        ALLOWED[`${table}.${name}`] ??
          (type === 'uuid' ? detUuid(`${table}.${name}`) : type === 'jsonb' ? '{}' : '1'),
      ]),
    );
    row.set('tenant_id', ctx.tenantId).set(column, mediaId);
    await h.db.transaction().execute(async (trx) => {
      // What the row itself refers to is beside the point: foreign keys are not looked at.
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`
        INSERT INTO ${sql.table(table)} (${sql.join([...row.keys()].map((name) => sql.ref(name)))})
        VALUES (${sql.join([...row.values()])})
      `.execute(trx);
    });
  }

  test('an old item read by AI that nothing names is cleared; a newer one is kept', async () => {
    const { ctx, mediaId, storageKey } = await oldItem('unnamed');
    expect(await sweep(ctx, UNNAMED_MEDIA_MS)).toEqual([]);
    expect(await sweep(ctx)).toEqual([storageKey]);
    expect(await mediaRow(ctx.tenantId, mediaId)).toBeUndefined();
  });

  test('a device silent since the item went up may still hold the change that names it', async () => {
    const { ctx } = await oldItem('unnamed-silent', 10);
    expect(await sweep(ctx)).toEqual([]);
  });

  test('an item never read may belong to a message its sender has not sent yet', async () => {
    const { ctx, mediaId } = await oldItem('unnamed-unread', UNNAMED_MEDIA_MS, false);
    expect(await sweep(ctx)).toEqual([]);
    expect(await mediaRow(ctx.tenantId, mediaId)).toEqual({ status: 'complete' });
  });

  test("another business's item is never cleared", async () => {
    const mine = await h.seedDevice('unnamed-mine');
    const { ctx, mediaId } = await oldItem('unnamed-other');
    expect(await sweep(mine)).toEqual([]);
    expect(await mediaRow(ctx.tenantId, mediaId)).toEqual({ status: 'complete' });
  });

  test.each(NAMED_BY)('an item $table names is kept', async ({ table, column }) => {
    const { ctx, mediaId } = await oldItem(`named-${table}`);
    await nameIn(table, column, ctx, mediaId);
    expect(await sweep(ctx)).toEqual([]);
    expect(await mediaRow(ctx.tenantId, mediaId)).toEqual({ status: 'complete' });
  });

  test('an item work held for the owner names is kept until the owner has decided', async () => {
    const { ctx, mediaId, storageKey } = await oldItem('unnamed-held');
    const id = detUuidV7('unnamed-held:op');
    await h.db
      .insertInto('heldOperations')
      .values({
        tenantId: ctx.tenantId,
        id,
        deviceId: ctx.deviceId,
        seq: 1,
        userId: ctx.userId,
        storeId: ctx.storeId!,
        type: 'purchasing.nota_photographed',
        entityType: 'purchasing_order',
        entityId: id,
        opAt: 1,
        op: JSON.stringify({ payload: { photo: { mediaId } } }),
        heldAt: 1,
      })
      .execute();
    const decide = (status: string) =>
      h.db
        .updateTable('heldOperations')
        .set({ status, decidedAt: '1' })
        .where('id', '=', id)
        .execute();
    expect(await sweep(ctx)).toEqual([]);
    await decide('deciding');
    expect(await sweep(ctx)).toEqual([]);
    await decide('declined');
    expect(await sweep(ctx)).toEqual([storageKey]);
  });

  test('every column that can hold a media id is looked at, or said to name nothing', async () => {
    const { rows } = await sql<{ table: string; column: string }>`
      SELECT c.table_name AS table, c.column_name AS column
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
         AND c.column_name LIKE '%media_id'
    `.execute(h.db);
    const known = [
      ...NAMED_BY.map(({ table, column }) => `${table}.${column}`),
      ...NOT_A_NAME.map((table) => `${table}.media_id`),
    ];
    expect(rows.map(({ table, column }) => `${table}.${column}`).sort()).toEqual(known.sort());
  });
});
