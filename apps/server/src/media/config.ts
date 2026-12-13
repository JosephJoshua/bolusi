// Media surface runtime knobs.
//
// Media lives either in an S3-compatible bucket (`MEDIA_S3_*`, production) or on server disk under
// `MEDIA_STORAGE_DIR`. One of them is REQUIRED for a running server: main.ts refuses to boot without
// it (`requireMediaStorage`), because media is evidence and must persist. An app built without
// main.ts (tests, the harness lane) gets a fresh private temp directory instead, never a fixed
// shared path another local user could create first.
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { LocalDiskBlobStore, type BlobStore } from './blob-store.js';
import { S3BlobStore, S3Bucket, s3LocationFromEnv } from './s3.js';

/** Chunk-PUT rate limit — 600 / min / device (api/03-media §8). Other media endpoints inherit the
 *  api/00 §11 default (deps.deviceRateLimits.perRoutePerMinute). */
export const MEDIA_CHUNK_RATE_PER_MINUTE = 600;

/** Resolve the blob storage root (api/03-media §6). Unset (tests only, see `requireMediaStorageDir`)
 *  ⇒ an unguessable path under the OS temp dir, which the blob store creates 0700 on first write. */
export function resolveMediaStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env['MEDIA_STORAGE_DIR'];
  if (dir !== undefined && dir !== '') return dir;
  return path.join(os.tmpdir(), `bolusi-media-${randomUUID()}`);
}

/** Boot check (main.ts): a running server must keep media in a bucket or on a persistent path,
 *  and exactly one of them, so nobody wonders which one holds the photos. */
export function requireMediaStorage(env: NodeJS.ProcessEnv = process.env): void {
  const dir = env['MEDIA_STORAGE_DIR'];
  const hasDir = dir !== undefined && dir !== '';
  const bucket = s3LocationFromEnv(env, 'MEDIA_S3');
  if (bucket !== undefined && hasDir) {
    throw new Error(
      'Both MEDIA_S3_* and MEDIA_STORAGE_DIR are set: keep only the one that holds the media.',
    );
  }
  if (bucket === undefined && !hasDir) {
    throw new Error(
      'Neither MEDIA_S3_* nor MEDIA_STORAGE_DIR is set — refusing to boot without persistent ' +
        'media storage (api/03-media §6). Set the bucket, or a backed-up directory only the ' +
        'server user can access.',
    );
  }
}

/** The media blob store: the bucket when `MEDIA_S3_*` is set, else disk under the directory. */
export function mediaBlobStore(env: NodeJS.ProcessEnv = process.env): BlobStore {
  const bucket = s3LocationFromEnv(env, 'MEDIA_S3');
  if (bucket !== undefined) return new S3BlobStore(new S3Bucket(bucket));
  return new LocalDiskBlobStore(resolveMediaStorageDir(env));
}
