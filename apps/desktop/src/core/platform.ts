// What the core host needs from the machine it runs on. The PC's core process (Node in Electron)
// and the web app's worker (a browser tab) each supply one, and everything above it is the same
// code: the same database, sync, media and module calls.
import type { CryptoPort } from '@bolusi/core';
import type { Sha256Factory } from '@bolusi/core';
import type { AeadCipher, DbDriverFactory } from '@bolusi/db-client';
import type { RealtimeSocketCtor } from '@bolusi/device/bootstrap/realtime-client';
import type { DevicePlatform } from '@bolusi/schemas';

/**
 * The app's own files, by path relative to its files folder ('/' between folders). Synchronous,
 * as the media client asks for some of them without waiting.
 */
export interface FileStore {
  exists(path: string): boolean;
  size(path: string): number;
  /** When the file was last written, in ms since the epoch. */
  modifiedAt(path: string): number;
  read(path: string): Uint8Array;
  /** Up to `length` bytes from `offset`; fewer at the end of the file. */
  readRange(path: string, offset: number, length: number): Uint8Array;
  /** Create or replace the file. */
  write(path: string, bytes: Uint8Array): void;
  /** Add to the end of the file, creating it when absent. */
  append(path: string, bytes: Uint8Array): void;
  remove(path: string): void;
  /** The names of the files directly in `folder`; none when it does not exist. */
  list(folder: string): string[];
  /** Remove every file. */
  removeAll(): void;
  freeSpaceBytes(): number;
}

/**
 * A device that is one person's own and keeps their data between visits (the web app's browser):
 * it registers for whoever signs in, locks after its own idle time, and forgets itself when unused.
 */
export interface PersonalDevicePolicy {
  readonly idleLockSeconds: number;
  /** A start this long after the last PIN sign-in erases the device. */
  readonly forgetAfterUnusedMs: number;
}

export interface CorePlatform {
  /** What the device registers as. */
  readonly kind: DevicePlatform;
  readonly crypto: CryptoPort;
  /** The at-rest column cipher (AES-256-GCM). */
  readonly aead: AeadCipher;
  readonly sha256: Sha256Factory;
  readonly driverFactory: DbDriverFactory;
  /** Where the driver keeps the database. */
  readonly databaseLocation: string;
  readonly files: FileStore;
  /** Delete the database and its side files, for an erase. */
  removeDatabase(): void;
  /** The live-updates WebSocket; null where none can carry the device token (a browser uses SSE). */
  readonly realtimeSocket: RealtimeSocketCtor | null;
  /** Null for a store's shared device (the counter PC). */
  readonly personal: PersonalDevicePolicy | null;
}
