// The module-singleton client connection (10-db §9 preamble; 08 §2.2; security-guide §6.4).
//
// op-sqlite's hard rule is EXACTLY ONE open connection per database, app-wide —
// concurrency comes from WAL, never from a second handle. This module is where that rule
// is enforced, and it is the only place the database key is ever read.
//
// SINCE D22 THE KEY DOES NOT OPEN THE FILE — IT OPENS THE VALUES. SQLCipher is gone (it vendored a
// second `libcrypto` that made the Android APK unassemblable, task 148), so the SQLite file itself is
// plaintext and `open()` takes no key. The SAME 32-byte SecureStore key now drives an application-
// layer AES-256-GCM cipher over the sensitive COLUMNS (D22 addendum 2's signed-off set), installed
// here as a Kysely plugin (decrypt-on-read for every query) and registered on the connection so the
// raw-`sql` writers in @bolusi/core can seal their values too. What is protected changed shape —
// values, not the whole file — and the threat model in security-guide §1/§6.5 says so explicitly.
import { CamelCasePlugin, Kysely } from 'kysely';

import { hexToBytes, registerColumnCipher } from '@bolusi/core';

import type { AeadCipher } from './crypto/aead.js';
import { Aes256GcmColumnCipher } from './crypto/column-cipher.js';
import { createColumnEncryptionPlugin } from './crypto/column-encryption-plugin.js';
import { createClientDialect } from './dialect/index.js';
import { toDbError, type DbDriver, type DbDriverFactory } from './driver.js';
import type { ClientDatabase } from './generated/index.js';

/** 10-db §9: the database file name. */
export const DEFAULT_DATABASE_NAME = 'bolusi.db';

/**
 * The ONE CamelCasePlugin configuration for the client (10-db §11.4).
 *
 * `underscoreBetweenUppercaseLetters: true` is REQUIRED, not a preference. kysely-codegen
 * and CamelCasePlugin are **not inverses at default options**: codegen turns the column
 * `op_a_id` into the property `opAId`, but the plugin's DEFAULT `snakeCase('opAId')` is
 * `'op_aid'` — a column that does not exist. Such a query typechecks and dies at runtime
 * ("no such column"). The shape that triggers it is a single-letter segment between camel
 * humps; `conflicts.op_a_id` / `op_b_id` (10-db §9.6) are the live cases.
 *
 * Changing this MUST stay in lockstep with `--camel-case` in scripts/codegen.ts, and
 * `test/codegen-camel-case.test.ts` re-derives every generated property against the real
 * migrated schema so a regression fails there rather than in the first applier that
 * touches `conflicts`.
 *
 * db-server carries its own copy (`packages/db-server/src/camel-case.ts`) by necessity:
 * 08 §3.3 hard rule 2 forbids db-client and db-server importing each other, and the
 * shared normative source is the 10-db §11.4 spec line, guarded by a property-by-property
 * test on each side.
 */
export const CLIENT_CAMEL_CASE_OPTIONS = { underscoreBetweenUppercaseLetters: true } as const;

/**
 * Applied post-open, in this exact order (10-db §9 preamble). Order is part of the spec,
 * not incidental: `journal_mode = WAL` is what makes a single connection sufficient.
 *
 * `auto_vacuum` comes first because SQLite takes it only on a new, empty file and only before
 * WAL is turned on; on an existing database it changes nothing. A new device's file can then
 * hand back the pages its ready copy frees once it is checked (copy.ts `reclaimFreePages`).
 */
export const CLIENT_PRAGMAS: readonly string[] = [
  'PRAGMA auto_vacuum = INCREMENTAL',
  'PRAGMA journal_mode = WAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA busy_timeout = 5000',
  'PRAGMA synchronous = NORMAL',
  // Temp tables hold a signed-in person's extra reads (core sync/person-store.ts): memory only, never a
  // temp file, so nothing of it reaches the device's storage.
  'PRAGMA temp_store = MEMORY',
];

/**
 * The DB-key surface, declared structurally and ON PURPOSE: `@bolusi/core` is contended
 * and owned by other tasks, so this package types the seam it needs rather than importing
 * a port module from it.
 *
 * WHO IMPLEMENTS THIS (corrected by task 50 — the previous text was checked and was wrong).
 * It said the real SecureStore-backed `KeyStorePort` (tasks 14/24) satisfies this. It does
 * not, and never did: `KeyStorePort` (core/auth/ports.ts) declares no
 * `getDatabaseEncryptionKey` — its own `wipe()` doc says "The DB key is owned elsewhere" —
 * and `apps/mobile`'s `SecureStoreKeyStore` explicitly disclaims the key. Assigning one to
 * a `DbKeyStore` is `TS2741: Property 'getDatabaseEncryptionKey' is missing`, verified by
 * construction. The two files each named the other as owner and the ring closed, so until
 * task 50 this interface had two consumers and ZERO producers — every other reference in
 * the repo was a test fake, which is why nothing failed (T-16: a mention is not a producer).
 *
 * The producer is `apps/mobile/src/ports/db-keystore.ts` (`SecureStoreDbKeyStore`), which
 * satisfies this structurally and owns generate-once. See its header for why the SecureStore
 * binding lives in the app rather than here.
 *
 * The key is 32 CSPRNG bytes as hex, generated once and stored in expo-secure-store —
 * encrypted-at-rest storage that app code can read back, NOT a hardware enclave
 * (security-guide §6.2: qualified claims only).
 */
export interface DbKeyStore {
  getDatabaseEncryptionKey(): Promise<string | null>;
}

export type DbOpenErrorCode =
  /** The key store returned nothing. Fails before any driver call — never a plaintext open. */
  | 'missing_key'
  /** A connection is already live (op-sqlite's one-connection-per-DB rule). */
  | 'already_open'
  /** A caller asked for the connection before `openClientDb` ran. */
  | 'not_open'
  /** The driver refused to open — wrong key, corrupt file, or I/O failure (SEC-DEV-06). */
  | 'driver_open_failed';

export class DbOpenError extends Error {
  override readonly name = 'DbOpenError';
  readonly code: DbOpenErrorCode;

  constructor(code: DbOpenErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

export interface OpenClientDbOptions {
  /** Adapter injection: op-sqlite on device, better-sqlite3 in CI. */
  readonly driverFactory: DbDriverFactory;
  readonly keyStore: DbKeyStore;
  /**
   * The AES-256-GCM primitive backing the at-rest column cipher (D22). `apps/mobile` injects a
   * quick-crypto adapter; CI/tests inject a `node:crypto` one — both API-identical (see crypto/aead.ts).
   * Injected, not imported, so no `node:crypto` leaks into the device bundle.
   */
  readonly aead: AeadCipher;
  readonly name?: string | undefined;
  readonly location?: string | undefined;
}

export interface ClientDb {
  /** Typed query builder over the one connection. */
  readonly db: Kysely<ClientDatabase>;
  /** Raw helpers (prepared statements, executeBatch) over that SAME connection. */
  readonly driver: DbDriver;
  /**
   * This connection's at-rest column-cipher marker — the scheme prefix plus the key-derived tag
   * (`Aes256GcmColumnCipher.marker`, §9.7). It is a PURE FUNCTION OF THE DB KEY (deterministic,
   * reopen-stable), so it is the same every time the same key reopens the same file, and DIFFERENT
   * for a different key — which is exactly what the boot "is this database ours?" probe compares
   * against a stored copy (apps/mobile db-identity.ts, task 160). It is a PUBLIC identifier, not a
   * secret: the same bytes already prefix every sealed cell on disk (see column-cipher.ts header).
   */
  readonly columnCipherMarker: string;
  /** Runs `fn` between begin/commit, rolling back on any throw. */
  transaction<T>(fn: (driver: DbDriver) => Promise<T>): Promise<T>;
  /** True between a `driver.begin()` and its commit or rollback. */
  readonly inTransaction: boolean;
  /**
   * Calls `listener` after every commit or rollback of a `driver` transaction, so core's
   * `InvalidationBus` can hold what a transaction emits until its rows are final.
   * Returns unsubscribe.
   */
  onTransactionEnd(listener: () => void): () => void;
  close(): Promise<void>;
}

let current: ClientDb | null = null;

/**
 * Scrubs the key out of text before it can reach an error message or a log line.
 *
 * A driver is free to echo its open params in an error string; without this, the key
 * would ride out inside `error.message` and into logcat. security-guide §6.4: the key is
 * never logged.
 */
function redactKey(text: string, key: string): string {
  return key.length > 0 ? text.split(key).join('[redacted]') : text;
}

/**
 * Re-wraps a driver failure with the key scrubbed from both message and cause.
 *
 * The native error is NOT attached verbatim: anything holding the key in `.message`
 * leaks the moment someone logs `error.cause`. The redacted copy keeps the diagnostic
 * text; the key is what we refuse to carry.
 */
function sanitizeOpenFailure(error: unknown, key: string): DbOpenError {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = redactKey(raw, key);
  const cause = new Error(redacted);
  cause.name = error instanceof Error ? error.name : 'Error';
  return new DbOpenError('driver_open_failed', `failed to open the client database: ${redacted}`, {
    cause,
  });
}

/**
 * Serializes transactions on the one connection and reports when each one ends. SQLite has a single
 * transaction per connection, and every writer here (the append path, the pull, a background rebuild
 * batch, Kysely's `db.transaction()`) shares it, so two overlapping BEGINs would fail ("cannot start
 * a transaction within a transaction") or one caller's ROLLBACK would discard the other's writes.
 * `begin` waits for the previous transaction to end. A successful COMMIT or any ROLLBACK ends it: the
 * end listeners run (core's `InvalidationBus` holds what a transaction emits until then), and then
 * the next transaction may begin. A failed COMMIT leaves the transaction open for the caller's
 * rollback.
 *
 * Statements outside a transaction are not queued: a read may still land inside another caller's
 * open transaction and see its uncommitted rows, which is why a rebuild batch removes one entity's
 * rows at a time (core projection/rebuild.ts). A nested BEGIN from inside a transaction now waits
 * forever instead of failing, so nothing may open a transaction while it holds one.
 */
export function serializeTransactions(driver: DbDriver) {
  let tail: Promise<void> = Promise.resolve();
  let release: (() => void) | null = null;
  let open = false;
  const listeners = new Set<() => void>();
  const free = (): void => {
    const done = release;
    release = null;
    done?.();
  };
  const end = (): void => {
    if (!open) return;
    open = false;
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // A listener must not turn a committed transaction into a reported failure.
      }
    }
    free();
  };
  const serialized: DbDriver = {
    execute: (sql, params) => driver.execute(sql, params),
    executeBatch: (commands) => driver.executeBatch(commands),
    prepare: (sql) => driver.prepare(sql),
    async begin(): Promise<void> {
      const previous = tail;
      let unlock!: () => void;
      tail = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      await previous;
      release = unlock;
      try {
        await driver.begin();
      } catch (error) {
        free();
        throw error;
      }
      open = true;
    },
    async commit(): Promise<void> {
      await driver.commit();
      end();
    },
    async rollback(): Promise<void> {
      try {
        await driver.rollback();
      } finally {
        end();
      }
    },
    close: () => driver.close(),
  };
  return {
    driver: serialized,
    /** True between a successful BEGIN and its commit or rollback. */
    isOpen: (): boolean => open,
    onEnd(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Opens the one client connection: read key → open keyed → apply pragmas → build Kysely.
 *
 * There is deliberately no unkeyed fallback anywhere in this function. A wrong or missing
 * key fails loudly; it never degrades into opening a plaintext database (SEC-DEV-06).
 */
export async function openClientDb(options: OpenClientDbOptions): Promise<ClientDb> {
  if (current !== null) {
    throw new DbOpenError(
      'already_open',
      'a client database connection is already open — op-sqlite allows exactly one connection per database app-wide (08 §2.2); close it first',
    );
  }

  const encryptionKey = await options.keyStore.getDatabaseEncryptionKey();
  if (encryptionKey === null || encryptionKey === '') {
    // Before any driver call: refusing without a key is still load-bearing — the key now feeds the
    // column cipher, so no key means the sensitive columns would be written in the CLEAR. There is no
    // "open it and see" (SEC-DEV-06); a missing key fails loudly, it never degrades to plaintext.
    throw new DbOpenError(
      'missing_key',
      'no database key available from the key store — refusing to open the client database (security-guide §6.4)',
    );
  }

  // Build the at-rest column cipher from the SAME 32-byte key that used to feed SQLCipher (D22). A
  // malformed key (wrong length) throws HERE, before any row is written — never a silent weak key.
  let cipher: Aes256GcmColumnCipher;
  try {
    cipher = new Aes256GcmColumnCipher(hexToBytes(encryptionKey), options.aead);
  } catch (error) {
    throw sanitizeOpenFailure(error, encryptionKey);
  }

  let rawDriver: DbDriver;
  try {
    rawDriver = await options.driverFactory({
      name: options.name ?? DEFAULT_DATABASE_NAME,
      location: options.location,
    });
  } catch (error) {
    throw sanitizeOpenFailure(error, encryptionKey);
  }
  const transactions = serializeTransactions(rawDriver);
  const driver = transactions.driver;

  try {
    for (const pragma of CLIENT_PRAGMAS) {
      await driver.execute(pragma);
    }
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw sanitizeOpenFailure(error, encryptionKey);
  }

  // CamelCasePlugin is the runtime half of the client codegen contract (10-db §11.4): it
  // maps camelCase identifiers down to the snake_case DDL and maps result keys back up.
  // The server does the same over the same column names, so a module's appliers see ONE
  // set of identifiers on both engines and can be written once against `ProjectionDb`
  // (04 §2). It must stay in lockstep with `--camel-case` in scripts/codegen.ts.
  //
  // Only the Kysely surface is affected. `driver` stays raw: `driver.execute` speaks the
  // verbatim snake_case SQL of 10-db §9, which is what the migration runner needs.
  // Plugin ORDER matters: CamelCasePlugin first so the encryption plugin sees snake_case column
  // identifiers on the way in (its builder-column map is snake_case). On the way OUT the encryption
  // plugin decrypts by VALUE (marker), not by key, so the reverse result-transform order is immaterial.
  const db = new Kysely<ClientDatabase>({
    dialect: createClientDialect(driver),
    plugins: [new CamelCasePlugin(CLIENT_CAMEL_CASE_OPTIONS), createColumnEncryptionPlugin(cipher)],
  });

  // Register the cipher ON the connection so @bolusi/core's raw-`sql` writers (the op log, verifiers,
  // users, quarantine, media) seal their values via `encryptColumnValue(db, …)`. The builder writes
  // (notes, repair) are sealed by the plugin above; both use THIS cipher, one format.
  registerColumnCipher(db, cipher);

  const connection: ClientDb = {
    db,
    driver,
    // Exposed from the cipher actually installed on THIS connection (one source of truth — never
    // re-derived by a consumer), so the boot probe compares the marker of the key the DB is really
    // reading through, not a recomputation that could drift (task 160).
    columnCipherMarker: cipher.marker,
    async transaction<T>(fn: (handle: DbDriver) => Promise<T>): Promise<T> {
      await driver.begin();
      try {
        const result = await fn(driver);
        await driver.commit();
        return result;
      } catch (error) {
        try {
          await driver.rollback();
        } catch {
          /* preserve the original error */
        }
        throw toDbError(error);
      }
    },
    get inTransaction(): boolean {
      return transactions.isOpen();
    },
    onTransactionEnd: (listener) => transactions.onEnd(listener),
    async close(): Promise<void> {
      // Kysely first (its dialect close is inert — see dialect/index.ts), then the driver
      // exactly once. The connection owns the handle's lifecycle.
      await db.destroy();
      await driver.close();
      if (current === connection) current = null;
    },
  };

  current = connection;
  return connection;
}

/** The live connection. Throws when nothing is open — callers must not get a null handle. */
export function getClientDb(): ClientDb {
  if (current === null) {
    throw new DbOpenError('not_open', 'no client database connection is open');
  }
  return current;
}

export function isClientDbOpen(): boolean {
  return current !== null;
}

/** Closes the live connection, if any. Safe to call when nothing is open. */
export async function closeClientDb(): Promise<void> {
  await current?.close();
  current = null;
}
