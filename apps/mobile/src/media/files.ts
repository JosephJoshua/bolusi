// The `MediaFilePort` adapter — expo-file-system SDK 57 (06-media-pipeline §2.2 step 6, §5.5) — now
// ENCRYPTING at rest (task 158, SEC-MEDIA-09). Captured media files under `<documentDirectory>/media/`
// and the render cache under `<cacheDirectory>/media/` are AES-256-GCM ciphertext on disk; the crypto
// is the platform-free `EncryptingMediaFile` (packages/core, proven against an in-memory store) bound
// here to expo `FileHandle` raw IO and the device `deviceColumnAead`, keyed by a SIBLING of the
// SecureStore DB key. This file is the native glue; the security property is proven in core.
//
// NOTHING HERE IS DEVICE-VERIFIED (D12/D13): every expo call is type-checked against the installed SDK
// 57 declarations and unexecuted. The encrypt/decrypt LOGIC does run — in the core lane, over the raw
// store fake. That expo-file-system writes these exact bytes on a device is emulator-deferred (D21,
// the SEC-AUTH-09 posture).
//
// VERIFIED SDK 57 API (compiler probe, not memory): `File.open()` → `FileHandle` with settable
// `offset`, `readBytes(length): Uint8Array` (SYNC) and `writeBytes(bytes): void` (SYNC, File.types
// .d.ts:83); `File#write`/`#create`/`Directory#create` return void; `File#size` is `number`;
// `FileHandle.close()` releases a native fd (the drain opens one per chunk on a 2 GB device).
// `Paths.availableDiskSpace` — not the throwing legacy API (`getFreeDiskStorageAsync` throws in SDK 54+).
import { Directory, File, Paths } from 'expo-file-system';
import {
  deriveMediaFileKey,
  EncryptingMediaFile,
  hexToBytes,
  MediaFileCipher,
  scratchFiles,
  type MediaFilePort,
  type RawMediaFileIo,
  type RawReadHandle,
  type RawWriteHandle,
  type ScratchFilePort,
  type Sha256Factory,
} from '@bolusi/core';
import { MEDIA_EXTENSION, VIDEO_MIMES } from '@bolusi/schemas';
import { createHash } from 'react-native-quick-crypto';

import { deviceColumnAead } from '../ports/aead.js';
import type { PhonePhotoFiles } from '@bolusi/device/media/phone-photos';

/** `<documentDirectory>/media/` — self-captured evidence (06 §2.2 step 5). Encrypted at rest. */
export function mediaDocumentDirectory(): Directory {
  return new Directory(Paths.document, 'media');
}

/** `<cacheDirectory>/media/` — the remote render cache (06 §6); encrypted at rest, evictable. */
export function mediaCacheDirectory(): Directory {
  return new Directory(Paths.cache, 'media');
}

/**
 * `<cacheDirectory>/media-capture/` — the PLAINTEXT scratch a signature is encoded into before §2.2
 * step 5 moves it. Plaintext only transiently: `moveToDocuments` encrypts it into the document dir and
 * DELETES it. Separate from `mediaCacheDirectory()` (the evictable render cache) so a pruning pass over
 * the render cache can never delete un-uploaded evidence.
 */
function captureScratchDirectory(): Directory {
  return new Directory(Paths.cache, 'media-capture');
}

/**
 * `<cacheDirectory>/media-render/` — transient PLAINTEXT temps the OS image loader reads (task 158). A
 * rendered file is decrypted here just long enough for `<Image>` to decode it; the directory is in the
 * OS-evictable cache and is re-derivable from the encrypted source, so losing a temp costs one decrypt.
 * This is the accepted render-window residual of encrypting at rest.
 */
function renderTempDirectory(): Directory {
  return new Directory(Paths.cache, 'media-render');
}

const VIDEO_EXTENSIONS = new Set(VIDEO_MIMES.map((mime) => MEDIA_EXTENSION[mime]));

/** Free space in bytes (06 §7). `Paths.availableDiskSpace`, not the throwing legacy API. */
export function availableDiskSpaceBytes(): number {
  return Paths.availableDiskSpace;
}

/** Incremental SHA-256 over PLAINTEXT via quick-crypto — injected so `hashFile` streams frame-by-frame. */
const sha256Factory: Sha256Factory = () => {
  const hash = createHash('sha256');
  return {
    update: (bytes) => {
      hash.update(bytes);
    },
    digestHex: () => hash.digest('hex'),
  };
};

/**
 * The raw byte seam over expo `FileHandle`. Every method is over the ENCRYPTED on-disk bytes — no
 * method sees plaintext. `readBytes`/`writeBytes` are synchronous in SDK 57; the async signatures are
 * the `RawMediaFileIo` contract (a port may be async), not an await.
 */
const rawMediaFileIo: RawMediaFileIo = {
  async size(path: string): Promise<number> {
    const file = new File(path);
    if (!file.exists) throw new Error(`cannot size missing file ${path}`);
    return file.size;
  },
  async openRead(path: string): Promise<RawReadHandle> {
    const handle = new File(path).open();
    return {
      read: async (offset, length) => {
        handle.offset = offset;
        return handle.readBytes(length);
      },
      close: async () => {
        handle.close();
      },
    };
  },
  async openWrite(path: string): Promise<RawWriteHandle> {
    const file = new File(path);
    if (!file.exists) file.create();
    const handle = file.open();
    handle.offset = 0;
    return {
      write: async (bytes) => {
        handle.writeBytes(bytes);
      },
      close: async () => {
        handle.close();
      },
    };
  },
  async exists(path: string): Promise<boolean> {
    return new File(path).exists;
  },
  async delete(path: string): Promise<void> {
    const file = new File(path);
    if (file.exists) file.delete();
  },
};

export interface RemoteCacheEntry {
  readonly id: string;
  readonly lastUsedAt: number;
}

export interface EncryptingMediaFileParts {
  readonly port: MediaFilePort;
  readonly scratch: ScratchFilePort;
  readonly writeToCache: (bytes: Uint8Array, mediaId: string, extension: string) => string;
  readonly moveToDocuments: (
    cacheUri: string,
    mediaId: string,
    extension: string,
  ) => Promise<string>;
  readonly findCached: (mediaId: string, extension: string) => string | null;
  readonly writeCached: (mediaId: string, extension: string, bytes: Uint8Array) => Promise<string>;
  readonly evictCached: (mediaId: string) => void;
  readonly listRemoteCache: () => readonly RemoteCacheEntry[];
  readonly toRenderUri: (path: string) => Promise<string>;
  /** Delete all transient render-decrypt temps (task 158) — plaintext, re-derivable, pruned wholesale. */
  readonly clearRenderTemps: () => void;
}

/**
 * Every media-file part, bound to the media-file cipher (task 158). The key is a SIBLING of the DB key
 * (`deriveMediaFileKey`) so a media-file leak is not the DB-column key. It is read lazily on first file
 * op and memoised: it is present after `bootstrap` (which mints/reads it, §6.4), and its absence is a
 * fail-closed error (SEC-DEV-06 — never a plaintext fallback).
 */
export function createEncryptingMediaFileParts(
  dbKeyHex: () => Promise<string | null>,
): EncryptingMediaFileParts {
  let enc: EncryptingMediaFile | null = null;

  async function resolveEnc(): Promise<EncryptingMediaFile> {
    if (enc !== null) return enc;
    const hex = await dbKeyHex();
    if (hex === null) {
      throw new Error('media-file encryption unavailable: the at-rest DB key is not present');
    }
    const cipher = new MediaFileCipher(
      deriveMediaFileKey(deviceColumnAead, hexToBytes(hex)),
      deviceColumnAead,
    );
    enc = new EncryptingMediaFile(cipher, rawMediaFileIo, sha256Factory);
    return enc;
  }

  const port: MediaFilePort = {
    async readChunk(path, offset, length) {
      return (await resolveEnc()).readChunk(path, offset, length);
    },
    async hashFile(path) {
      return (await resolveEnc()).hashFile(path);
    },
    async sizeOf(path) {
      return (await resolveEnc()).sizeOf(path);
    },
    async exists(path) {
      return new File(path).exists;
    },
    async deleteFile(path) {
      const file = new File(path);
      if (file.exists) file.delete();
    },
  };

  return {
    port,
    scratch: scratchFiles(rawMediaFileIo),

    /**
     * Write a signature PNG into the PLAINTEXT capture scratch (06 §2.3) — plaintext only until the
     * move encrypts it. Synchronous, like every `File#write`. The photo path never touches this: its
     * source is the image-manipulator cache output.
     */
    writeToCache(bytes, mediaId, extension) {
      const dir = captureScratchDirectory();
      if (!dir.exists) dir.create({ intermediates: true });
      const file = new File(dir, `${mediaId}.${extension}`);
      if (!file.exists) file.create();
      file.write(bytes);
      return file.uri;
    },

    /**
     * 06 §2.2 step 5 — cache → document dir, ENCRYPTING (task 158). The plaintext capture source is
     * re-encrypted frame-by-frame into the document-dir evidence file and then DELETED, so no plaintext
     * evidence file survives the move. Returns the new path; the caller inserts the row only after this
     * resolves (the ordering the old plaintext `move()` guarded, now upheld by `encryptPlaintextFileTo`).
     */
    async moveToDocuments(cacheUri, mediaId, extension) {
      const dir = mediaDocumentDirectory();
      if (!dir.exists) dir.create({ intermediates: true });
      const destination = new File(dir, `${mediaId}.${extension}`);
      await (await resolveEnc()).encryptPlaintextFileTo(cacheUri, destination.uri);
      return destination.uri;
    },

    /** A cached file's uri if present, else null. NEVER a path to an absent file. */
    findCached(mediaId, extension) {
      const file = new File(mediaCacheDirectory(), `${mediaId}.${extension}`);
      return file.exists ? file.uri : null;
    },

    /**
     * Write verified downloaded bytes into the render cache, ENCRYPTED (task 158). Async because
     * encryption resolves the cipher; the read paths (`port`/`toRenderUri`) decrypt.
     */
    async writeCached(mediaId, extension, bytes) {
      const dir = mediaCacheDirectory();
      if (!dir.exists) dir.create({ intermediates: true });
      const file = new File(dir, `${mediaId}.${extension}`);
      await (await resolveEnc()).encryptToFile(file.uri, bytes);
      return file.uri;
    },

    /** Evict by id, whatever the extension. A missing entry is success — eviction is idempotent. */
    evictCached(mediaId) {
      const dir = mediaCacheDirectory();
      if (!dir.exists) return;
      for (const entry of dir.list()) {
        if (entry instanceof File && entry.name.split('.')[0] === mediaId) entry.delete();
      }
    },

    /**
     * Render cache contents for §7's oldest-first eviction. `modificationTime` is `number | null` in
     * SDK 57; null maps to 0 (evict first) — bounded because this cache is re-fetchable (06 §6).
     */
    listRemoteCache() {
      const dir = mediaCacheDirectory();
      if (!dir.exists) return [];
      const entries: RemoteCacheEntry[] = [];
      for (const entry of dir.list()) {
        if (!(entry instanceof File)) continue;
        const id = entry.name.split('.')[0];
        if (id === undefined || id === '') continue;
        const modified = entry.modificationTime;
        entries.push({ id, lastUsedAt: modified === null ? 0 : modified });
      }
      return entries;
    },

    /**
     * Decrypt a verified media file to a transient plaintext temp and return its uri for `<Image>` or
     * the video player (task 158). Called only after the bytes were hash-verified (remote-cache.ts);
     * decryption follows verification, never replaces it. A photo is small enough to buffer; a clip
     * streams to its temp one frame at a time.
     */
    async toRenderUri(path) {
      const enc = await resolveEnc();
      const dir = renderTempDirectory();
      if (!dir.exists) dir.create({ intermediates: true });
      const temp = new File(dir, new File(path).name);
      if (VIDEO_EXTENSIONS.has(temp.extension.replace('.', ''))) {
        await enc.decryptToFile(path, temp.uri);
        return temp.uri;
      }
      const plaintext = await enc.decryptToBuffer(path);
      if (!temp.exists) temp.create();
      temp.write(plaintext);
      return temp.uri;
    },

    /**
     * Wholesale-delete the render-temp dir (task 158). These are transient PLAINTEXT decrypts of files
     * that are ciphertext at rest; leaving them would let a lost device yield recently-VIEWED photos,
     * defeating the point. They are re-derivable, so the pruning pass clears them all every run.
     */
    clearRenderTemps() {
      const dir = renderTempDirectory();
      if (!dir.exists) return;
      for (const entry of dir.list()) {
        if (entry instanceof File) entry.delete();
      }
    },
  };
}

/**
 * `<cacheDirectory>/phone-models/` — catalog photos of phone models (phone-photos.ts). Public
 * pictures, hash-checked before they are written, so stored plainly; evictable like any cache.
 */
export const phonePhotoFiles: PhonePhotoFiles = {
  find(name) {
    const file = new File(new Directory(Paths.cache, 'phone-models'), name);
    return file.exists ? file.uri : null;
  },
  write(name, bytes) {
    const dir = new Directory(Paths.cache, 'phone-models');
    if (!dir.exists) dir.create({ intermediates: true });
    const file = new File(dir, name);
    if (!file.exists) file.create();
    file.write(bytes);
    return file.uri;
  },
};

/** SHA-256 hex of a whole buffer, via quick-crypto. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Erase a blocked phone's files (blocked-wipe.ts): captured photos, videos and signatures, and the
 * whole cache (render temps, slips, catalog photos, picker copies). Keys and the database are the
 * caller's, after this.
 */
export function eraseAppFiles(): void {
  const media = mediaDocumentDirectory();
  if (media.exists) media.delete();
  const cache = new Directory(Paths.cache);
  if (!cache.exists) return;
  for (const entry of cache.list()) entry.delete();
}

/** A file of the app's in base64, to send inside a request. */
export const fileBase64 = (uri: string): Promise<string> => new File(uri).base64();
