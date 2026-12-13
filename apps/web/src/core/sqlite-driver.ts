// The web app's SQLite driver: the official SQLite build for the browser (`@sqlite.org/sqlite-wasm`),
// run in the core's worker. It implements the same `DbDriver` as the phone and PC drivers and
// passes the same conformance suite.
import sqlite3InitModule, {
  type Database,
  type PreparedStatement,
  type SqlValue,
} from '@sqlite.org/sqlite-wasm';

import {
  toDbError,
  type DbBatchCommand,
  type DbBatchResult,
  type DbDriver,
  type DbDriverFactory,
  type DbPreparedStatement,
  type DbQueryResult,
  type DbRow,
  type DbValue,
} from '@bolusi/db-client';

function normalizeValue(value: unknown): DbValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  return String(value);
}

function run(
  db: Database,
  statement: PreparedStatement,
  params: readonly DbValue[],
): DbQueryResult {
  try {
    if (params.length > 0) statement.bind(params as SqlValue[]);
    if (statement.columnCount > 0) {
      const columns = statement.getColumnNames();
      const rows: DbRow[] = [];
      while (statement.step()) {
        const row: DbRow = {};
        columns.forEach((name, index) => {
          row[name] = normalizeValue(statement.get(index));
        });
        rows.push(row);
      }
      return { rows, rowsAffected: 0, insertId: null };
    }
    statement.step();
    const changes = db.changes();
    return {
      rows: [],
      rowsAffected: changes,
      insertId: changes === 0 ? null : Number(db.selectValue('SELECT last_insert_rowid()')),
    };
  } finally {
    statement.reset(true);
  }
}

function once(db: Database, sql: string, params: readonly DbValue[]): DbQueryResult {
  const statement = db.prepare(sql);
  try {
    return run(db, statement, params);
  } finally {
    statement.finalize();
  }
}

export function createWasmSqliteDriver(db: Database): DbDriver {
  const attempt = <T>(body: () => T): Promise<T> => {
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(toDbError(error));
    }
  };
  return {
    execute: (sql, params) => attempt(() => once(db, sql, params ?? [])),
    executeBatch: (commands: readonly DbBatchCommand[]): Promise<DbBatchResult> =>
      attempt(() => {
        let rowsAffected = 0;
        db.exec('BEGIN');
        try {
          for (const [sql, params] of commands)
            rowsAffected += once(db, sql, params ?? []).rowsAffected;
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return { rowsAffected };
      }),
    prepare(sql: string): DbPreparedStatement {
      const statement = db.prepare(sql);
      return {
        execute: (params) => attempt(() => run(db, statement, params ?? [])),
        finalize: () => attempt(() => void statement.finalize()),
      };
    },
    begin: () => attempt(() => void db.exec('BEGIN')),
    commit: () => attempt(() => void db.exec('COMMIT')),
    rollback: () => attempt(() => void db.exec('ROLLBACK')),
    close: () => attempt(() => db.close()),
  };
}

/** An in-memory database, for tests. */
export async function openMemoryWasmDriver(): Promise<DbDriver> {
  const sqlite3 = await sqlite3InitModule();
  return createWasmSqliteDriver(new sqlite3.oo1.DB(':memory:', 'c'));
}

export type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
export type SahPool = Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>>;

let pool: Promise<{ sqlite3: Sqlite3; pool: SahPool }> | null = null;

/**
 * The browser's private file system (OPFS), through SQLite's own pool of sync access handles. It
 * needs a worker, and one tab at a time holds it: the page makes sure of that before it starts.
 */
export function opfsPool(): Promise<{ sqlite3: Sqlite3; pool: SahPool }> {
  pool ??= sqlite3InitModule().then(async (sqlite3) => ({
    sqlite3,
    pool: await sqlite3.installOpfsSAHPoolVfs({ name: 'bolusi', initialCapacity: 8 }),
  }));
  return pool;
}

/** The factory `bootstrap` takes: the database lives in the pool under its name. */
export const openOpfsDriver: DbDriverFactory = async (params) => {
  const { pool: files } = await opfsPool();
  try {
    return createWasmSqliteDriver(new files.OpfsSAHPoolDb(`/${params.name}`));
  } catch (error) {
    throw toDbError(error);
  }
};
