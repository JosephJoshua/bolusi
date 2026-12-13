// The web app's platform, in the core's worker: SQLite in the browser's private storage (OPFS), the
// files in a second database there, noble crypto, and no WebSocket (a browser cannot send the device
// token on the upgrade, so live updates use the server-sent events transport, which can).
import type { RealtimeSocketCtor } from '@bolusi/device/bootstrap/realtime-client';
import type { CorePlatform } from '@desktop/core/platform.js';

import { webColumnAead, webCryptoPort, webSha256 } from './crypto.js';
import { sqliteFileStore } from './file-store.js';
import { openOpfsDriver, opfsPool } from './sqlite-driver.js';

const FILES_DB = '/bolusi-files.db';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Refused at once, so the live-updates client moves on to server-sent events. */
const noWebSocket = function NoWebSocket(): never {
  throw new Error('a browser cannot authenticate a WebSocket upgrade');
} as unknown as RealtimeSocketCtor;

export async function webPlatform(): Promise<CorePlatform> {
  const { pool } = await opfsPool();
  const filesDb = new pool.OpfsSAHPoolDb(FILES_DB);
  let free = Number.MAX_SAFE_INTEGER;
  const refreshFree = (): void => {
    void navigator.storage
      .estimate()
      .then(({ quota, usage }) => {
        if (quota !== undefined) free = quota - (usage ?? 0);
      })
      .catch(() => undefined);
  };
  refreshFree();
  setInterval(refreshFree, 60_000);
  return {
    kind: 'web',
    crypto: webCryptoPort,
    aead: webColumnAead,
    sha256: webSha256,
    driverFactory: openOpfsDriver,
    databaseLocation: '/',
    files: sqliteFileStore(filesDb, { freeSpace: () => free }),
    removeDatabase() {
      for (const name of pool.getFileNames()) {
        if (name !== FILES_DB) pool.unlink(name);
      }
    },
    realtimeSocket: noWebSocket,
    // One person's own browser (agreed 2026-12-13): it locks after 15 minutes idle and forgets
    // itself after 30 days without a sign-in.
    personal: { idleLockSeconds: 15 * 60, forgetAfterUnusedMs: 30 * DAY_MS },
  };
}
