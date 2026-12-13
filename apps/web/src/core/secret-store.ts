// The web app's secret store (the device key, the database key, the server token), in the browser's
// IndexedDB. Each value is sealed with an AES-GCM key the browser made non-extractable, so the stored
// bytes are useless copied out of this browser profile.
import type { SecretsPort } from '@bolusi/device/ports/secret-keystores';

const DB_NAME = 'bolusi-secrets';
const STORE = 'secrets';
const WRAP_KEY = '\u0000wrap-key';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  return request(req);
}

interface Sealed {
  readonly iv: Uint8Array;
  readonly data: ArrayBuffer;
}

export async function openWebSecrets(): Promise<SecretsPort & { wipe(): Promise<void> }> {
  const db = await openDb();
  const store = (mode: IDBTransactionMode): IDBObjectStore =>
    db.transaction(STORE, mode).objectStore(STORE);

  let key = (await request(store('readonly').get(WRAP_KEY))) as CryptoKey | undefined;
  if (key === undefined) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await request(store('readwrite').put(key, WRAP_KEY));
  }
  const wrap = key;

  return {
    async get(name) {
      const sealed = (await request(store('readonly').get(name))) as Sealed | undefined;
      if (sealed === undefined) return null;
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: sealed.iv as BufferSource },
        wrap,
        sealed.data,
      );
      return new TextDecoder().decode(plain);
    },
    async set(name, value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        wrap,
        new TextEncoder().encode(value),
      );
      await request(store('readwrite').put({ iv, data } satisfies Sealed, name));
    },
    async delete(name) {
      await request(store('readwrite').delete(name));
    },
    /** Forget every secret, the wrapping key included. */
    async wipe() {
      await request(store('readwrite').clear());
    },
  };
}
