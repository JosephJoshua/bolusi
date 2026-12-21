// The custom client Kysely dialect (D6; 08 §2.2). It is built on kysely-generic-sqlite
// 2.0.0 over `DbDriver` — NEVER over op-sqlite directly. There is exactly one dialect
// implementation and two driver adapters beneath it (testing-guide §2.3); that is the
// whole reason CI's better-sqlite3 run licenses a claim about the device.
import {
  BaseSqliteDialect,
  GenericSqliteConnection,
  GenericSqliteDriver,
  buildQueryFn,
  defaultIsQuery,
  parseBigInt,
} from 'kysely-generic-sqlite';
import type { IGenericSqlite } from 'kysely-generic-sqlite';
import { SqliteAdapter } from 'kysely';
import type {
  AbortableOperationOptions,
  DatabaseConnection,
  Dialect,
  QueryResult,
  RootOperationNode,
  CompiledQuery,
} from 'kysely';

import type { DbDriver, DbRow, DbValue } from '../driver.js';

/**
 * kysely-generic-sqlite's default classifier deliberately does not parse SQL: it returns
 * `false` for every RawNode, including raw `SELECT` and `PRAGMA`. Those reach us through
 * `sql\`...\`` template queries, so without this override their rows would be dropped.
 */
function isRowReturningStatement(sql: string, node: RootOperationNode | undefined): boolean {
  if (defaultIsQuery(sql, node)) return true;
  return /^\s*(?:select|pragma|with|explain|values)\b/i.test(sql);
}

/** The exact statements kysely-generic-sqlite issues for `beginTransaction` and friends. */
const TRANSACTION_CONTROL: ReadonlyMap<string, 'begin' | 'commit' | 'rollback'> = new Map([
  ['begin', 'begin'],
  ['commit', 'commit'],
  ['rollback', 'rollback'],
]);

/**
 * Adapts the driver to kysely-generic-sqlite's executor contract.
 *
 * `close` is intentionally inert: the connection singleton owns the driver's lifecycle
 * (`closeClientDb` closes it exactly once). Kysely's `destroy()` reaches this method, and
 * letting it close a driver that raw helpers still share would tear the connection out
 * from under them.
 */
function toGenericSqlite(driver: DbDriver): IGenericSqlite<DbDriver> {
  return {
    db: driver,
    close: () => undefined,
    query: buildQueryFn({
      isQuery: isRowReturningStatement,
      all: async (sql, parameters) => {
        const result = await driver.execute(sql, parameters as readonly DbValue[] | undefined);
        return result.rows as DbRow[];
      },
      run: async (sql, parameters) => {
        // `db.transaction()` reaches us as the raw statements below; routing them to the driver's own
        // primitives puts Kysely transactions in the same queue as every other one (connection.ts).
        const control = TRANSACTION_CONTROL.get(sql);
        if (control !== undefined) {
          await driver[control]();
          return { rows: [] };
        }
        const result = await driver.execute(sql, parameters as readonly DbValue[] | undefined);
        const insertId = parseBigInt(result.insertId);
        const numAffectedRows = parseBigInt(result.rowsAffected);
        // `exactOptionalPropertyTypes` (08 §4.1) forbids assigning an explicit `undefined`
        // to an optional key — the keys are omitted instead of set to undefined.
        return {
          ...(insertId === undefined ? {} : { insertId }),
          ...(numAffectedRows === undefined ? {} : { numAffectedRows }),
          rows: result.rows as DbRow[],
        };
      },
    }),
  };
}

/** The `db.transaction()` that is open now, and when it ends. */
interface OpenTransaction {
  readonly owner: DatabaseConnection;
  readonly ended: Promise<void>;
  readonly end: () => void;
}

/**
 * Kysely's SQLite adapter makes every caller take one lock, and `db.transaction()` takes it before it
 * queues for its BEGIN (connection.ts). A `driver` transaction ahead of it in that queue then waits
 * for the lock with its own first Kysely statement, and neither ever finishes. So Kysely takes no
 * lock here, and `ClientSqliteDriver` holds others back only once a transaction has begun.
 */
class ClientSqliteAdapter extends SqliteAdapter {
  override get supportsMultipleConnections(): boolean {
    return true;
  }
}

/**
 * One caller's view of the one connection. A statement of another caller waits until the open
 * `db.transaction()` has ended, so it neither reads that one's unfinished rows nor is undone with it.
 */
class ClientSqliteConnection extends GenericSqliteConnection {
  constructor(
    db: IGenericSqlite,
    private readonly openTransaction: () => OpenTransaction | null,
  ) {
    super(db);
  }

  override async executeQuery<R>(
    query: CompiledQuery,
    options?: AbortableOperationOptions,
  ): Promise<QueryResult<R>> {
    for (;;) {
      const open = this.openTransaction();
      if (open === null || open.owner === this) return super.executeQuery<R>(query, options);
      await open.ended;
    }
  }
}

class ClientSqliteDriver extends GenericSqliteDriver {
  #open: OpenTransaction | null = null;

  constructor(private readonly executor: IGenericSqlite) {
    super(() => executor);
  }

  override async acquireConnection(): Promise<DatabaseConnection> {
    return new ClientSqliteConnection(this.executor, () => this.#open);
  }

  override async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await super.beginTransaction(connection);
    let end!: () => void;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    this.#open = { owner: connection, ended, end };
  }

  /** A failed COMMIT leaves the transaction open for the rollback that follows it. */
  override async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await super.commitTransaction(connection);
    this.#end();
  }

  override async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    try {
      await super.rollbackTransaction(connection);
    } finally {
      this.#end();
    }
  }

  #end(): void {
    const open = this.#open;
    this.#open = null;
    open?.end();
  }
}

class ClientSqliteDialect extends BaseSqliteDialect {
  override createAdapter(): SqliteAdapter {
    return new ClientSqliteAdapter();
  }
}

/**
 * Builds the Kysely dialect for an already-open driver.
 *
 * The executor factory closes over the single driver instance and hands back that exact
 * object every time — it never opens anything. The op-sqlite single-connection rule
 * (08 §2.2) is a hard constraint, so "the dialect might open its own handle" must be
 * impossible by construction, not by convention.
 */
export function createClientDialect(driver: DbDriver): Dialect {
  const executor = toGenericSqlite(driver);
  return new ClientSqliteDialect(() => new ClientSqliteDriver(executor));
}
