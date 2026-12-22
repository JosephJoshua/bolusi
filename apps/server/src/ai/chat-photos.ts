// Every photo sent in Chat is described once (docs/ai.md, "Photos in Chat"; owner, 2026-12-22).
// It runs after a photo uploads whole and after a message with photos arrives, never on a timer.
// Without a paid key, in an outage or with the limit spent, photos wait for a later run; one that
// models were shown and could not describe is tried three times. The business pays, never a person's own limit.
import type { ForTenant, TenantDb } from '@bolusi/db-server';

import { describeChatPhoto } from '../chat/service.js';
import { streamToBytes, type BlobStore } from '../media/blob-store.js';

import { AiBudgetError } from './budget.js';
import { chatPhotoRequest } from './chat-photo.js';
import { AiUnavailableError, type AiGateway } from './gateway.js';

const TRIES = 3;
/** How long a photo that failed waits, and how old a claim is that a restart dropped. */
const AGAIN_AFTER_MS = 10 * 60_000;
const READABLE_MIME = ['image/jpeg', 'image/png', 'image/webp'];

export interface ChatPhotoDeps {
  readonly forTenant: ForTenant;
  readonly now: () => number;
  readonly ai?: AiGateway | undefined;
  readonly blobStore: BlobStore;
}

interface Photo {
  readonly mediaId: string;
  readonly deviceId: string;
  readonly mimeType: string;
  readonly storageKey: string;
  readonly storeId: string | null;
  readonly tries: number;
}

/** Describes the tenant's photos that have no description yet, one by one, the newest first. */
export async function describeChatPhotos(deps: ChatPhotoDeps, tenantId: string): Promise<void> {
  const { ai, forTenant } = deps;
  if (ai === undefined) return;
  // Stores whose own limit is spent: their photos wait, the others go on.
  const spent: string[] = [];
  for (;;) {
    const next = await forTenant(tenantId, (db) => candidate(db, spent, deps.now()));
    if (next === null) return;
    // Another run may have taken it since.
    if (!(await forTenant(tenantId, (db) => claim(db, tenantId, next, deps.now())))) continue;
    try {
      const text = await look(deps, ai, tenantId, next);
      await forTenant(tenantId, (db) => describeChatPhoto(db, tenantId, next, text, deps.now()));
    } catch (error) {
      if (error instanceof AiBudgetError && error.scope === 'store') {
        await forTenant(tenantId, (db) => giveBack(db, next));
        spent.push(error.scopeId);
        continue;
      }
      if (
        error instanceof AiBudgetError ||
        (error instanceof AiUnavailableError && !error.answered)
      ) {
        await forTenant(tenantId, (db) => giveBack(db, next));
        return;
      }
      if (!(error instanceof AiUnavailableError)) {
        console.error('chat photo not described', { tenantId, mediaId: next.mediaId, error });
      }
      await forTenant(tenantId, (db) => failed(db, next, deps.now()));
    }
  }
}

async function look(
  deps: ChatPhotoDeps,
  ai: AiGateway,
  tenantId: string,
  photo: Photo,
): Promise<string> {
  const bytes = await streamToBytes(await deps.blobStore.getStream(photo.storageKey));
  const { value } = await ai.run(
    { tenantId, storeId: photo.storeId, userId: null },
    'chatPhotos',
    chatPhotoRequest({
      kind: 'image',
      mimeType: photo.mimeType,
      base64: Buffer.from(bytes).toString('base64'),
    }),
  );
  return value;
}

/** The newest photo to describe. Only the sender's own file counts, in a message still there. */
async function candidate(
  db: TenantDb,
  spent: readonly string[],
  now: number,
): Promise<Photo | null> {
  let query = db
    .selectFrom('chatMessageMedia as a')
    .innerJoin('chatMessages as m', 'm.id', 'a.messageId')
    .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
    .innerJoin('media as f', (join) =>
      join.onRef('f.id', '=', 'a.mediaId').onRef('f.deviceId', '=', 'a.deviceId'),
    )
    .leftJoin('chatPhotoTexts as p', 'p.mediaId', 'a.mediaId')
    .select([
      'f.id as mediaId',
      'f.deviceId as deviceId',
      'f.mimeType as mimeType',
      'f.storageKey as storageKey',
      'c.storeId as storeId',
      'p.tries as tries',
    ])
    .where('a.kind', '=', 'image')
    .where('m.deletedAt', 'is', null)
    .where('f.status', '=', 'complete')
    .where('f.storageKey', 'is not', null)
    .where('f.mimeType', 'in', READABLE_MIME)
    .where((eb) =>
      eb.or([
        eb('p.mediaId', 'is', null),
        eb.and([
          eb('p.state', 'in', ['reading', 'again']),
          eb('p.at', '<', String(now - AGAIN_AFTER_MS)),
        ]),
      ]),
    );
  if (spent.length > 0) {
    query = query.where((eb) =>
      eb.or([eb('c.storeId', 'is', null), eb('c.storeId', 'not in', spent)]),
    );
  }
  const row = await query.orderBy('m.seq', 'desc').limit(1).executeTakeFirst();
  return row === undefined ? null : { ...row, storageKey: row.storageKey!, tries: row.tries ?? 0 };
}

/** Takes the photo for this run; false when another has it. */
async function claim(db: TenantDb, tenantId: string, photo: Photo, now: number): Promise<boolean> {
  const mine = await db
    .insertInto('chatPhotoTexts')
    .values({
      tenantId,
      mediaId: photo.mediaId,
      deviceId: photo.deviceId,
      state: 'reading',
      at: String(now),
    })
    .onConflict((oc) =>
      oc
        .columns(['tenantId', 'mediaId'])
        .doUpdateSet({ state: 'reading', at: String(now) })
        .where('chatPhotoTexts.state', 'in', ['reading', 'again'])
        .where('chatPhotoTexts.at', '<', String(now - AGAIN_AFTER_MS)),
    )
    .returning('mediaId')
    .executeTakeFirst();
  return mine !== undefined;
}

/** Nothing could be asked: the photo waits for the next run, and no try is counted. */
async function giveBack(db: TenantDb, photo: Photo): Promise<void> {
  await db
    .updateTable('chatPhotoTexts')
    .set({ state: 'again', at: '0' })
    .where('mediaId', '=', photo.mediaId)
    .where('state', '=', 'reading')
    .execute();
}

async function failed(db: TenantDb, photo: Photo, now: number): Promise<void> {
  const tries = photo.tries + 1;
  await db
    .updateTable('chatPhotoTexts')
    .set({ state: tries >= TRIES ? 'unread' : 'again', tries, at: String(now) })
    .where('mediaId', '=', photo.mediaId)
    .where('state', '=', 'reading')
    .execute();
}

/** Starts a run in the background; one a tenant at a time, a request arriving mid-run reruns. */
export function chatPhotoDescriber(deps: ChatPhotoDeps): (tenantId: string) => void {
  const running = new Map<string, boolean>();
  const start = (tenantId: string): void => {
    if (running.has(tenantId)) {
      running.set(tenantId, true);
      return;
    }
    running.set(tenantId, false);
    void describeChatPhotos(deps, tenantId)
      .catch((error: unknown) => console.error('chat photos not described', { tenantId, error }))
      .finally(() => {
        const again = running.get(tenantId) === true;
        running.delete(tenantId);
        if (again) start(tenantId);
      });
  };
  return start;
}
