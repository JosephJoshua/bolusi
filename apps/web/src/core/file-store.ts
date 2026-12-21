// The web app's files (photos, videos, cached catalog pictures) in a SQLite database of their own in
// the browser's private storage. SQLite in the worker is synchronous, which the media client needs,
// and one database is erased as a whole.
import type { Database } from '@sqlite.org/sqlite-wasm';

import type { FileStore } from '@desktop/core/platform.js';

/** Large videos are kept in pieces, so a ranged read touches only what it needs. */
const CHUNK = 256 * 1024;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  path        TEXT PRIMARY KEY,
  size        INTEGER NOT NULL,
  modified_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  path  TEXT NOT NULL,
  idx   INTEGER NOT NULL,
  data  BLOB NOT NULL,
  PRIMARY KEY (path, idx)
);`;

function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function missing(path: string): Error {
  return Object.assign(new Error(`no such file: ${path}`), { code: 'ENOENT' });
}

export function sqliteFileStore(
  db: Database,
  options: { readonly now?: () => number; readonly freeSpace?: () => number } = {},
): FileStore {
  const now = options.now ?? (() => Date.now());
  // A deleted photo's pages are zeroed, so no bytes stay behind in free pages after a sign-out.
  db.exec('PRAGMA secure_delete = ON');
  db.exec(SCHEMA);

  const sizeOf = (path: string): number | null => {
    const value = db.selectValue('SELECT size FROM files WHERE path = ?', [path]);
    return value === undefined ? null : Number(value);
  };

  /** Write `data` at the end of the file, which is `size` bytes long now. */
  const appendAt = (path: string, size: number, data: Uint8Array): void => {
    let written = 0;
    let at = size;
    while (written < data.length) {
      const idx = Math.floor(at / CHUNK);
      const within = at % CHUNK;
      const take = Math.min(CHUNK - within, data.length - written);
      const piece = data.subarray(written, written + take);
      if (within === 0) {
        db.exec({
          sql: 'INSERT OR REPLACE INTO chunks (path, idx, data) VALUES (?, ?, ?)',
          bind: [path, idx, piece],
        });
      } else {
        const old = db.selectValue('SELECT data FROM chunks WHERE path = ? AND idx = ?', [
          path,
          idx,
        ]) as Uint8Array;
        const joined = new Uint8Array(within + take);
        joined.set(old.subarray(0, within));
        joined.set(piece, within);
        db.exec({
          sql: 'UPDATE chunks SET data = ? WHERE path = ? AND idx = ?',
          bind: [joined, path, idx],
        });
      }
      written += take;
      at += take;
    }
    db.exec({
      sql: `INSERT INTO files (path, size, modified_at) VALUES (?, ?, ?)
            ON CONFLICT (path) DO UPDATE SET size = excluded.size, modified_at = excluded.modified_at`,
      bind: [path, at, now()],
    });
  };

  const removeFile = (path: string): void => {
    db.exec({ sql: 'DELETE FROM chunks WHERE path = ?', bind: [path] });
    db.exec({ sql: 'DELETE FROM files WHERE path = ?', bind: [path] });
  };

  const inTransaction = (body: () => void): void => {
    db.transaction(() => body());
  };

  const readRange = (path: string, offset: number, length: number): Uint8Array => {
    const size = sizeOf(path);
    if (size === null) throw missing(path);
    const end = Math.min(size, offset + length);
    if (end <= offset) return new Uint8Array(0);
    const out = new Uint8Array(end - offset);
    const rows = db.selectArrays(
      'SELECT idx, data FROM chunks WHERE path = ? AND idx BETWEEN ? AND ? ORDER BY idx',
      [path, Math.floor(offset / CHUNK), Math.floor((end - 1) / CHUNK)],
    );
    for (const [idx, data] of rows) {
      const start = Number(idx) * CHUNK;
      const bytes = data as Uint8Array;
      const from = Math.max(offset, start);
      const to = Math.min(end, start + bytes.length);
      if (to > from) out.set(bytes.subarray(from - start, to - start), from - offset);
    }
    return out;
  };

  return {
    exists: (path) => sizeOf(path) !== null,
    size(path) {
      const size = sizeOf(path);
      if (size === null) throw missing(path);
      return size;
    },
    modifiedAt(path) {
      const value = db.selectValue('SELECT modified_at FROM files WHERE path = ?', [path]);
      if (value === undefined) throw missing(path);
      return Number(value);
    },
    read: (path) => readRange(path, 0, sizeOf(path) ?? 0),
    readRange,
    write: (path, data) =>
      inTransaction(() => {
        removeFile(path);
        appendAt(path, 0, data);
      }),
    append: (path, data) => inTransaction(() => appendAt(path, sizeOf(path) ?? 0, data)),
    remove: (path) => inTransaction(() => removeFile(path)),
    list(folder) {
      const prefix = folder === '' ? '' : `${folder}/`;
      return db
        .selectValues('SELECT path FROM files WHERE path LIKE ? ESCAPE ?', [
          `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
          '\\',
        ])
        .map(String)
        .filter((path) => folderOf(path) === folder)
        .map((path) => path.slice(prefix.length));
    },
    removeAll() {
      inTransaction(() => {
        db.exec('DELETE FROM chunks; DELETE FROM files;');
      });
      db.exec('VACUUM');
    },
    freeSpaceBytes: () => options.freeSpace?.() ?? Number.MAX_SAFE_INTEGER,
  };
}
