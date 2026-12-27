// @vitest-environment node
// The web app's platform pieces against the PC's, which the server and every other device already
// agree with: same signatures, same sealed columns, same file bytes.
import { describe, expect, test } from 'vitest';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

import { nodeColumnAead, nodeCryptoPort } from '@desktop/core/crypto.js';
import { createMediaFiles } from '@desktop/core/media-files.js';
import { nodeFileStore } from '@desktop/core/node-platform.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { webColumnAead, webCryptoPort, webSha256 } from '../src/core/crypto.js';
import { sqliteFileStore } from '../src/core/file-store.js';

const bytes = (n: number, seed = 1): Uint8Array =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256);

describe('crypto', () => {
  test('a key, a signature and a hash are the same as on the PC', () => {
    const seed = bytes(32, 7);
    const web = webCryptoPort.ed25519Keygen(seed);
    const pc = nodeCryptoPort.ed25519Keygen(seed);
    expect(web.publicKey).toEqual(pc.publicKey);

    const message = bytes(100);
    const signature = webCryptoPort.sign(message, seed);
    expect(signature).toEqual(nodeCryptoPort.sign(message, seed));
    expect(nodeCryptoPort.verify(signature, message, pc.publicKey)).toBe(true);
    expect(webCryptoPort.verify(signature, bytes(100, 2), web.publicKey)).toBe(false);
    expect(webCryptoPort.verify(new Uint8Array(3), message, web.publicKey)).toBe(false);

    expect(webCryptoPort.sha256(message)).toEqual(nodeCryptoPort.sha256(message));
    const hash = webSha256();
    hash.update(message.subarray(0, 40));
    hash.update(message.subarray(40));
    expect(hash.digestHex()).toBe(createHash('sha256').update(message).digest('hex'));
  });

  test('a PIN hashes to the same key', async () => {
    const params = { memoryCost: 1024, timeCost: 2, parallelism: 1, outputLength: 32 };
    expect(await webCryptoPort.kdf(bytes(6), bytes(16), params)).toEqual(
      await nodeCryptoPort.kdf(bytes(6), bytes(16), params),
    );
  });

  test('a column sealed in the browser opens on the PC and the other way round', () => {
    const key = bytes(32, 3);
    const nonce = bytes(12, 5);
    const plain = bytes(77);
    const sealed = webColumnAead.seal(key, nonce, plain);
    expect(sealed).toEqual(nodeColumnAead.seal(key, nonce, plain));
    expect(nodeColumnAead.open(key, nonce, sealed)).toEqual(plain);
    expect(webColumnAead.open(key, nonce, nodeColumnAead.seal(key, nonce, plain))).toEqual(plain);
    expect(webColumnAead.hmacSha256(key, plain)).toEqual(nodeColumnAead.hmacSha256(key, plain));

    const tampered = Uint8Array.from(sealed);
    tampered[0] = (tampered[0] ?? 0) ^ 1;
    expect(() => webColumnAead.open(key, nonce, tampered)).toThrow();
    expect(() => webColumnAead.open(key, nonce, new Uint8Array(4))).toThrow();
  });
});

async function memoryFiles(now = () => 1_000) {
  const sqlite3 = await sqlite3InitModule();
  return sqliteFileStore(new sqlite3.oo1.DB(':memory:', 'c'), { now });
}

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

describe('the file store', () => {
  test('writes, appends across pieces, and reads any range back', async () => {
    const files = await memoryFiles();
    const big = bytes(600_000);
    files.write('media/a.mp4', big.subarray(0, 100_000));
    files.append('media/a.mp4', big.subarray(100_000, 300_001));
    files.append('media/a.mp4', big.subarray(300_001));
    expect(files.size('media/a.mp4')).toBe(big.length);
    expect(files.read('media/a.mp4')).toEqual(big);
    expect(files.readRange('media/a.mp4', 262_000, 5_000)).toEqual(big.subarray(262_000, 267_000));
    expect(files.readRange('media/a.mp4', 599_990, 100)).toEqual(big.subarray(599_990));
    expect(files.readRange('media/a.mp4', 700_000, 10)).toEqual(new Uint8Array(0));

    // A rewrite replaces the whole file, its old pieces too.
    files.write('media/a.mp4', bytes(10));
    expect(files.read('media/a.mp4')).toEqual(bytes(10));
  });

  test('lists one folder, removes files, and knows what is missing', async () => {
    let clock = 5;
    const files = await memoryFiles(() => clock);
    files.write('media-cache/x.jpg', bytes(3));
    clock = 9;
    files.write('media-cache/y_1.jpg', bytes(3));
    files.write('media-cache/deeper/z.jpg', bytes(3));
    files.write('media-cachez/w.jpg', bytes(3));
    expect(files.list('media-cache').sort()).toEqual(['x.jpg', 'y_1.jpg']);
    expect(files.list('nothing')).toEqual([]);
    expect(files.modifiedAt('media-cache/y_1.jpg')).toBe(9);

    files.remove('media-cache/x.jpg');
    expect(files.exists('media-cache/x.jpg')).toBe(false);
    expect(() => files.size('media-cache/x.jpg')).toThrow();
    files.removeAll();
    expect(files.list('media-cache')).toEqual([]);
  });

  test('a removed photo leaves none of its bytes in the database', async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(':memory:', 'c');
    const files = sqliteFileStore(db);
    const marker = new TextEncoder().encode('WEBCAM-CAPTURE-BYTES-0123456789');
    const photo = new Uint8Array(300_000).fill(7);
    photo.set(marker, 1_000);
    photo.set(marker, 290_000);
    files.write('media/one.jpg', photo);
    files.write('media/two.jpg', photo);
    expect(contains(sqlite3.capi.sqlite3_js_db_export(db), marker)).toBe(true);

    files.remove('media/one.jpg');
    files.removeAll();
    expect(contains(sqlite3.capi.sqlite3_js_db_export(db), marker)).toBe(false);
  });

  test('a photo sealed in the browser reads back the same, as on the PC', async () => {
    const key = async () => 'ab'.repeat(32);
    const web = createMediaFiles(await memoryFiles(), webColumnAead, webSha256, key);
    const pc = createMediaFiles(
      nodeFileStore(mkdtempSync(join(tmpdir(), 'bolusi-web-files-'))),
      nodeColumnAead,
      () => {
        const h = createHash('sha256');
        return { update: (b) => void h.update(b), digestHex: () => h.digest('hex') };
      },
      key,
    );
    const photo = bytes(300_000, 9);
    for (const files of [web, pc]) {
      const scratch = files.writeToCache(photo, 'm1', 'jpg');
      // A picked file is read as it lies there, before it is sealed (a document's own check).
      expect(await files.scratch.size(scratch)).toBe(photo.length);
      expect(await files.scratch.read(scratch, 5, 9)).toEqual(photo.slice(5, 14));
      const kept = await files.moveToDocuments(scratch, 'm1', 'jpg');
      expect(kept).toBe('media/m1.jpg');
      expect(await files.files.sizeOf(kept)).toBe(photo.length);
      expect(await files.files.hashFile(kept)).toBe(
        createHash('sha256').update(photo).digest('hex'),
      );
      expect(await files.toRenderUri(kept)).toBe(
        `data:image/jpeg;base64,${Buffer.from(photo).toString('base64')}`,
      );
    }
  });
});
