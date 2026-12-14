// The PC's platform: Node's file system, SQLite, crypto and WebSocket, inside Electron's core process.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

import { DEFAULT_DATABASE_NAME } from '@bolusi/db-client';
import type { Sha256Factory } from '@bolusi/core';

import { nodeColumnAead, nodeCryptoPort } from './crypto.js';
import type { CorePlatform, FileStore } from './platform.js';
import { openNodeSqliteDriver } from '@bolusi/node-sqlite';
import { nodeRealtimeSocket } from './websocket.js';

const nodeSha256: Sha256Factory = () => {
  const hash = createHash('sha256');
  return {
    update: (bytes) => {
      hash.update(bytes);
    },
    digestHex: () => hash.digest('hex'),
  };
};

function bytes(buffer: Buffer): Uint8Array {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/** The files folder `root` on disk. */
export function nodeFileStore(root: string): FileStore {
  // Media saved before paths were relative to the folder are stored by their full path.
  const at = (path: string): string => (isAbsolute(path) ? path : join(root, path));
  const parent = (path: string): void => {
    mkdirSync(dirname(at(path)), { recursive: true });
  };
  return {
    exists: (path) => existsSync(at(path)),
    size: (path) => statSync(at(path)).size,
    modifiedAt: (path) => statSync(at(path)).mtimeMs,
    read: (path) => bytes(readFileSync(at(path))),
    readRange(path, offset, length) {
      const fd = openSync(at(path), 'r');
      try {
        const buffer = Buffer.alloc(length);
        const read = readSync(fd, buffer, 0, length, offset);
        return new Uint8Array(buffer.buffer, buffer.byteOffset, read);
      } finally {
        closeSync(fd);
      }
    },
    write(path, data) {
      parent(path);
      writeFileSync(at(path), data);
    },
    append(path, data) {
      parent(path);
      appendFileSync(at(path), data);
    },
    remove: (path) => rmSync(at(path), { force: true }),
    list: (folder) => (existsSync(at(folder)) ? readdirSync(at(folder)) : []),
    removeAll: () => rmSync(root, { recursive: true, force: true }),
    freeSpaceBytes() {
      mkdirSync(root, { recursive: true });
      const stats = statfsSync(root);
      return stats.bavail * stats.bsize;
    },
  };
}

/** The PC's platform over its data folder (Electron's `userData`). */
export function nodePlatform(dataDir: string): CorePlatform {
  return {
    kind: 'windows',
    crypto: nodeCryptoPort,
    aead: nodeColumnAead,
    sha256: nodeSha256,
    driverFactory: openNodeSqliteDriver,
    databaseLocation: dataDir,
    files: nodeFileStore(join(dataDir, 'files')),
    removeDatabase() {
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        rmSync(join(dataDir, `${DEFAULT_DATABASE_NAME}${suffix}`), { force: true });
      }
    },
    realtimeSocket: nodeRealtimeSocket,
    // The counter PC is always shared by its store.
    personal: null,
  };
}
