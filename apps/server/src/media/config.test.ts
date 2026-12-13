// MEDIA_STORAGE_DIR: required to boot, and the test-only fallback is never a fixed shared path.
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { LocalDiskBlobStore } from './blob-store.js';
import { mediaBlobStore, requireMediaStorage, resolveMediaStorageDir } from './config.js';
import { S3BlobStore } from './s3.js';

const BUCKET = {
  MEDIA_S3_ENDPOINT: 'https://s3.example.com',
  MEDIA_S3_REGION: 'auto',
  MEDIA_S3_BUCKET: 'bolusi-media',
  MEDIA_S3_ACCESS_KEY_ID: 'id',
  MEDIA_S3_SECRET_ACCESS_KEY: 'secret',
};

describe('media storage', () => {
  test('the server refuses to boot without a bucket or MEDIA_STORAGE_DIR', () => {
    expect(() => requireMediaStorage({})).toThrow(/Neither MEDIA_S3_\* nor MEDIA_STORAGE_DIR/);
    expect(() => requireMediaStorage({ MEDIA_STORAGE_DIR: '' })).toThrow(/MEDIA_STORAGE_DIR/);
    expect(() => requireMediaStorage({ MEDIA_STORAGE_DIR: '/srv/media' })).not.toThrow();
    expect(() => requireMediaStorage(BUCKET)).not.toThrow();
  });

  test('a half-set bucket or both stores set refuse to boot', () => {
    expect(() => requireMediaStorage({ ...BUCKET, MEDIA_S3_SECRET_ACCESS_KEY: '' })).toThrow(
      /set MEDIA_S3_SECRET_ACCESS_KEY/,
    );
    expect(() => requireMediaStorage({ ...BUCKET, MEDIA_STORAGE_DIR: '/srv/media' })).toThrow(
      /keep only the one/,
    );
    expect(() =>
      requireMediaStorage({ ...BUCKET, MEDIA_S3_ENDPOINT: 'http://s3.example.com' }),
    ).toThrow(/must be https/);
  });

  test('the bucket is used when set, else the directory', () => {
    expect(mediaBlobStore(BUCKET)).toBeInstanceOf(S3BlobStore);
    expect(mediaBlobStore({ MEDIA_STORAGE_DIR: '/srv/media' })).toBeInstanceOf(LocalDiskBlobStore);
  });

  test('a set MEDIA_STORAGE_DIR is used as is', () => {
    expect(resolveMediaStorageDir({ MEDIA_STORAGE_DIR: '/srv/media' })).toBe('/srv/media');
  });

  test('the unset fallback is a fresh unguessable path, not a shared predictable one', () => {
    const a = resolveMediaStorageDir({});
    const b = resolveMediaStorageDir({});
    expect(a).not.toBe(b);
    expect(a).not.toBe(path.join(os.tmpdir(), 'bolusi-media-v0'));
    expect(path.dirname(a)).toBe(os.tmpdir());
  });
});
