// The photos sent with a question to Tanya AI (docs/ai.md, "Photos in a question"): kept in the media
// store for the person who sent them, read only through their own conversation, and never synced to a
// device. A follow-up is sent the latest ones again, since it is often about them.
import type { TenantDb } from '@bolusi/db-server';
import { ASK_PHOTOS_MAX, type AskPhoto } from '@bolusi/schemas';

import { ApiError } from '../errors.js';
import { magicBytesMatch } from '../media/assemble.js';
import { streamToBytes, type BlobStore } from '../media/blob-store.js';
import { uuidv7 } from '../uuidv7.js';

import type { AiPart } from './providers.js';

export type PhotoPart = AiPart & { readonly kind: 'image' };

const MIME = 'image/jpeg';
/** Only server-made ids ever reach a key. */
const keyOf = (tenantId: string, id: string): string => `t/${tenantId}/ask/${id}`;

/** The photos as a model reads them; refused when one is not the picture it says it is. */
export function photoParts(photos: readonly AskPhoto[]): PhotoPart[] {
  return photos.map(({ image }) => {
    if (!magicBytesMatch(Buffer.from(image, 'base64'), MIME)) {
      throw new ApiError('VALIDATION_FAILED');
    }
    return { kind: 'image', mimeType: MIME, base64: image };
  });
}

/** Stores the files; their ids go with the question once it is kept. */
export async function storePhotos(
  store: BlobStore,
  tenantId: string,
  photos: readonly PhotoPart[],
  now: number,
): Promise<string[]> {
  const kept = photos.map(({ base64 }) => ({
    id: uuidv7(now),
    body: Buffer.from(base64, 'base64'),
  }));
  await storeAsked(store, tenantId, kept);
  return kept.map(({ id }) => id);
}

/** Keeps what came with a question, all of it or none. */
export async function storeAsked(
  store: BlobStore,
  tenantId: string,
  kept: readonly { readonly id: string; readonly body: Buffer }[],
): Promise<void> {
  const stored = await Promise.allSettled(
    kept.map(({ id, body }) => store.put(keyOf(tenantId, id), body)),
  );
  const failed = stored.find((one) => one.status === 'rejected');
  if (failed === undefined) return;
  await dropUnkept(
    store,
    tenantId,
    kept.map(({ id }) => id),
  );
  throw failed.reason;
}

/** Deletes what was kept under these ids, photos and files alike. */
export async function dropAsked(
  store: BlobStore,
  tenantId: string,
  ids: readonly string[],
): Promise<void> {
  await Promise.all(ids.map((id) => store.delete(keyOf(tenantId, id))));
}

/** Drops the photos and files of a question that was not kept; what went wrong with it is what is told. */
export async function dropUnkept(
  store: BlobStore,
  tenantId: string,
  ids: readonly string[],
): Promise<void> {
  await dropAsked(store, tenantId, ids).catch((error: unknown) => {
    console.error('what came with a failed question not deleted', { tenantId, ids, error });
  });
}

/** The photos of these questions, in the order they were sent. */
export async function photosOf(
  db: TenantDb,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const of = new Map<string, string[]>();
  if (turnIds.length === 0) return of;
  const rows = await db
    .selectFrom('aiTurnPhotos')
    .select(['id', 'turnId'])
    .where('turnId', 'in', [...turnIds])
    .orderBy('position')
    .execute();
  for (const { id, turnId } of rows) of.set(turnId, [...(of.get(turnId) ?? []), id]);
  return of;
}

/** Every photo of a conversation of the person's. */
export async function photosIn(
  db: TenantDb,
  userId: string,
  conversationId: string,
): Promise<string[]> {
  const rows = await db
    .selectFrom('aiTurnPhotos as p')
    .innerJoin('aiTurns as t', 't.id', 'p.turnId')
    .innerJoin('aiConversations as c', 'c.id', 't.conversationId')
    .select('p.id')
    .where('c.id', '=', conversationId)
    .where('c.userId', '=', userId)
    .execute();
  return rows.map((row) => row.id);
}

/** Whether the photo is in the person's own conversation. */
export async function ownsPhoto(
  db: TenantDb,
  userId: string,
  conversationId: string,
  id: string,
): Promise<boolean> {
  return (await photosIn(db, userId, conversationId)).includes(id);
}

/** What was kept under this id, a photo or what was read of a file. */
export async function askedBytes(
  store: BlobStore,
  tenantId: string,
  id: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await streamToBytes(await store.getStream(keyOf(tenantId, id))));
}

/** Null when its file cannot be read: the conversation goes on without it. */
async function photoAgain(
  store: BlobStore,
  tenantId: string,
  id: string,
): Promise<PhotoPart | null> {
  try {
    const bytes = await askedBytes(store, tenantId, id);
    return { kind: 'image', mimeType: MIME, base64: Buffer.from(bytes).toString('base64') };
  } catch (error) {
    console.error('photo of a question not read', { tenantId, id, error });
    return null;
  }
}

/** The latest photos of the conversation, by the question they came with. */
export async function photosAgain(
  store: BlobStore,
  tenantId: string,
  history: readonly { readonly turnId: string; readonly photoIds: readonly string[] }[],
): Promise<ReadonlyMap<string, readonly PhotoPart[]>> {
  const again = new Map<string, PhotoPart[]>();
  let left = ASK_PHOTOS_MAX;
  for (const { turnId, photoIds } of [...history].reverse()) {
    const ids = photoIds.slice(0, left);
    left -= ids.length;
    if (ids.length === 0) continue;
    const read = await Promise.all(ids.map((id) => photoAgain(store, tenantId, id)));
    again.set(
      turnId,
      read.filter((photo) => photo !== null),
    );
  }
  return again;
}
