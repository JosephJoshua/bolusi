// Where the core keeps photos and videos, on any platform's file store: kept media sealed with the
// database key, the evictable download cache, capture scratch, and the catalog's phone photos.
import {
  bytesToBase64,
  deriveMediaFileKey,
  EncryptingMediaFile,
  hexToBytes,
  MediaFileCipher,
  scratchFiles,
  type MediaFilePort,
  type RawMediaFileIo,
  type Sha256Factory,
} from '@bolusi/core';
import type { AeadCipher } from '@bolusi/db-client';
import type { MediaClientDeps } from '@bolusi/device/media/client';
import type { PhonePhotoFiles } from '@bolusi/device/media/phone-photos';
import { MEDIA_EXTENSION } from '@bolusi/schemas';

import type { FileStore } from './platform.js';

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  jpeg: 'image/jpeg',
  ...Object.fromEntries(Object.entries(MEDIA_EXTENSION).map(([mime, ext]) => [ext, mime])),
};

const IMAGE_MIME: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
}

function rawIo(store: FileStore): RawMediaFileIo {
  return {
    size: (path) => Promise.resolve(store.size(path)),
    openRead: (path) =>
      Promise.resolve({
        read: (offset, length) => Promise.resolve(store.readRange(path, offset, length)),
        close: () => Promise.resolve(),
      }),
    openWrite(path) {
      store.write(path, new Uint8Array(0));
      return Promise.resolve({
        write: (data) => Promise.resolve(store.append(path, data)),
        close: () => Promise.resolve(),
      });
    },
    exists: (path) => Promise.resolve(store.exists(path)),
    delete: (path) => Promise.resolve(store.remove(path)),
  };
}

export type CoreMediaFiles = Pick<
  MediaClientDeps,
  | 'files'
  | 'scratch'
  | 'freeSpaceBytes'
  | 'moveToDocuments'
  | 'writeToCache'
  | 'findCached'
  | 'writeCached'
  | 'evictCached'
  | 'listRemoteCache'
  | 'toRenderUri'
  | 'clearRenderTemps'
>;

export function createMediaFiles(
  store: FileStore,
  aead: AeadCipher,
  sha256: Sha256Factory,
  dbKeyHex: () => Promise<string | null>,
): CoreMediaFiles {
  const documents = 'media';
  const cache = 'media-cache';
  const scratch = 'media-capture';

  const io = rawIo(store);
  let enc: EncryptingMediaFile | null = null;
  const resolveEnc = async (): Promise<EncryptingMediaFile> => {
    if (enc !== null) return enc;
    const hex = await dbKeyHex();
    if (hex === null) throw new Error('media encryption unavailable: no database key');
    const cipher = new MediaFileCipher(deriveMediaFileKey(aead, hexToBytes(hex)), aead);
    enc = new EncryptingMediaFile(cipher, io, sha256);
    return enc;
  };

  const files: MediaFilePort = {
    readChunk: async (path, offset, length) => (await resolveEnc()).readChunk(path, offset, length),
    hashFile: async (path) => (await resolveEnc()).hashFile(path),
    sizeOf: async (path) => (await resolveEnc()).sizeOf(path),
    exists: (path) => Promise.resolve(store.exists(path)),
    deleteFile: (path) => Promise.resolve(store.remove(path)),
  };

  return {
    files,
    scratch: scratchFiles(io),
    freeSpaceBytes: () => store.freeSpaceBytes(),
    writeToCache(data, mediaId, extension) {
      const path = `${scratch}/${mediaId}.${extension}`;
      store.write(path, data);
      return path;
    },
    async moveToDocuments(cachePath, mediaId, extension) {
      const destination = `${documents}/${mediaId}.${extension}`;
      await (await resolveEnc()).encryptPlaintextFileTo(cachePath, destination);
      return destination;
    },
    findCached(mediaId, extension) {
      const path = `${cache}/${mediaId}.${extension}`;
      return store.exists(path) ? path : null;
    },
    async writeCached(mediaId, extension, data) {
      const path = `${cache}/${mediaId}.${extension}`;
      await (await resolveEnc()).encryptToFile(path, data);
      return path;
    },
    evictCached(mediaId) {
      for (const name of store.list(cache)) {
        if (name.split('.')[0] === mediaId) store.remove(`${cache}/${name}`);
      }
    },
    listRemoteCache() {
      return store.list(cache).flatMap((name) => {
        const id = name.split('.')[0];
        if (id === undefined || id === '') return [];
        return [{ id, lastUsedAt: store.modifiedAt(`${cache}/${name}`) }];
      });
    },
    async toRenderUri(path) {
      const plaintext = await (await resolveEnc()).decryptToBuffer(path);
      const mime = MIME_BY_EXTENSION[extensionOf(path)] ?? 'application/octet-stream';
      return `data:${mime};base64,${bytesToBase64(plaintext)}`;
    },
    clearRenderTemps: () => undefined,
  };
}

/** Catalog phone photos (public pictures, not sealed), cached in their own folder. */
export function createPhonePhotoFiles(store: FileStore): PhonePhotoFiles {
  const folder = 'phone-models';
  return {
    find(name) {
      const path = `${folder}/${name}`;
      return store.exists(path) ? path : null;
    },
    write(name, data) {
      const path = `${folder}/${name}`;
      store.write(path, data);
      return path;
    },
  };
}

/** A stored picture as a `data:` URI the window can show. */
export function fileDataUri(store: FileStore, path: string): string {
  const mime = IMAGE_MIME[extensionOf(path)] ?? 'image/jpeg';
  return `data:${mime};base64,${bytesToBase64(store.read(path))}`;
}
