// The shared better-sqlite3 `DbDriver` adapter (testing-guide §2.3) — the SINGLE home (§2.8) for
// the value/row normalizers + `createDriver`, extracted from the five byte-identical copies the
// 2026-07-26 duplication audit found (harness, core, modules, db-client, apps/mobile test trees).
//
// op-sqlite is a JSI native module that cannot run under Node, so every CI lane drives the ONE
// client dialect (`@bolusi/db-client`) + migrations through better-sqlite3 instead. That needs a
// `DbDriver` wrapping a `better-sqlite3` handle; the wrapper is identical everywhere, so it lives
// here once. Consumers own only their OPENER (how the handle is created — `:memory:`, file-backed,
// keyed, or key-recording); the driver body is imported.
//
// This owns NO protocol logic (T-7): it is a ~40-line shim over the single dialect, not a second
// dialect. Its one value edge is `@bolusi/db-client` (`toDbError` + the `DbDriver` interface it
// owns) — a value import, so this is test-tooling like `harness`, not type-only like `test-support`
// (08 §3.3 rule 9). It is test-only (never imported by shipping packages); the direct
// `better-sqlite3` edge now belongs to exactly three workspaces: this package, `db-client` (its
// keyed opener + the codegen scratch DB), and `apps/mobile` (its key-recording opener).
import Database from 'better-sqlite3';
import type { Database as BetterSqlite3Database, Statement } from 'better-sqlite3';

import {
  runClientMigrations,
  toDbError,
  type DbBatchCommand,
  type DbBatchResult,
  type DbDriver,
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

function normalizeRow(row: Record<string, unknown>): DbRow {
  const normalized: DbRow = {};
  for (const [key, value] of Object.entries(row)) {
    normalized[key] = normalizeValue(value);
  }
  return normalized;
}

let observer: ((sql: string) => void) | null = null;

/**
 * Calls `observe` with the text of every statement any driver runs until the returned function is
 * called, so a test can check the plan of each read the real code makes.
 */
export function observeStatements(observe: (sql: string) => void): () => void {
  observer = observe;
  return () => {
    observer = null;
  };
}

function runStatement(statement: Statement, params: readonly DbValue[]): DbQueryResult {
  observer?.(statement.source);
  if (statement.reader) {
    const rows = statement.all(...(params as unknown[])) as Record<string, unknown>[];
    return { rows: rows.map(normalizeRow), rowsAffected: 0, insertId: null };
  }
  const info = statement.run(...(params as unknown[]));
  return {
    rows: [],
    rowsAffected: info.changes,
    insertId: info.lastInsertRowid === undefined ? null : Number(info.lastInsertRowid),
  };
}

/**
 * Wraps an already-open better-sqlite3 handle in the canonical `DbDriver`. Callers own the handle's
 * creation (the opener) — this is the shared body every opener returns.
 */
export function createDriver(db: BetterSqlite3Database): DbDriver {
  // The same few hundred texts run over and over, and compiling one costs more than running it.
  // Forgotten after any statement that is not a plain read or write, which may change the schema.
  const compiled = new Map<string, Statement>();
  const run = (sql: string, params: readonly DbValue[] | undefined): DbQueryResult => {
    let statement = compiled.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      if (/^\s*(?:select|insert|update|delete|with)\b/i.test(sql)) compiled.set(sql, statement);
      else if (!/^\s*(?:begin|commit|rollback|savepoint|release)\b/i.test(sql)) compiled.clear();
    }
    return runStatement(statement, params ?? []);
  };
  const driver: DbDriver = {
    execute(sql: string, params?: readonly DbValue[]): Promise<DbQueryResult> {
      try {
        return Promise.resolve(run(sql, params));
      } catch (error) {
        return Promise.reject(toDbError(error));
      }
    },
    executeBatch(commands: readonly DbBatchCommand[]): Promise<DbBatchResult> {
      try {
        let rowsAffected = 0;
        db.transaction(() => {
          for (const [sql, params] of commands) {
            rowsAffected += run(sql, params).rowsAffected;
          }
        })();
        return Promise.resolve({ rowsAffected });
      } catch (error) {
        return Promise.reject(toDbError(error));
      }
    },
    prepare(sql: string): DbPreparedStatement {
      const statement = db.prepare(sql);
      return {
        execute(params?: readonly DbValue[]): Promise<DbQueryResult> {
          try {
            return Promise.resolve(runStatement(statement, params ?? []));
          } catch (error) {
            return Promise.reject(toDbError(error));
          }
        },
        finalize(): Promise<void> {
          return Promise.resolve();
        },
      };
    },
    async begin(): Promise<void> {
      await driver.execute('BEGIN');
    },
    async commit(): Promise<void> {
      await driver.execute('COMMIT');
    },
    async rollback(): Promise<void> {
      await driver.execute('ROLLBACK');
    },
    close(): Promise<void> {
      db.close();
      return Promise.resolve();
    },
  };
  return driver;
}

/** Opens a fresh in-memory better-sqlite3 driver — one independent DB per call (§2.3). */
export function openMemoryDriver(): DbDriver {
  return createDriver(new Database(':memory:'));
}

let migrated: Promise<Buffer> | undefined;

async function migratedImage(): Promise<Buffer> {
  const db = new Database(':memory:');
  await runClientMigrations(createDriver(db), { now: () => 1 });
  const image = db.serialize();
  db.close();
  return image;
}

/**
 * Opens a fresh in-memory driver with every client migration applied (stamped at 1). Running them
 * takes a tenth of a second, so a test file runs them once and each database is a copy of the result.
 */
export async function openMigratedDriver(): Promise<DbDriver> {
  migrated ??= migratedImage();
  return createDriver(new Database(await migrated));
}

/**
 * Opens a FILE-backed better-sqlite3 driver.
 *
 * `:memory:` cannot answer the at-rest question: proving "the sensitive columns are ciphertext on
 * disk" requires bytes on a disk to read back (D22; security-guide §6.4). This is the driver the
 * at-rest column-encryption probe opens its database through.
 */
export function openFileDriver(path: string): DbDriver {
  return createDriver(new Database(path));
}
