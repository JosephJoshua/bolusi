// The app bootstrap (08 §6.3's order; task 24's item 2, completed by task 50).
//
//   DB key from SecureStore  →  open (plaintext file) + install the column cipher  →  migrations
//   →  read deviceId  →  "is this DB ours?" key-tag probe (task 160)  →  register modules
//   →  projection engine  →  sync state
//
// ── WHAT IS REAL HERE, AND WHAT IS STILL ABSENT ───────────────────────────────────────────────
// Task 24 left this file's job absent rather than stubbed, and the reason is worth restating because
// it governs every line below: "a fake `open()` returning a working-looking handle is precisely the
// green-for-the-wrong-reason shape". A stub here is the most expensive lie available — the shell
// would boot, screens would render, tests would pass, and nothing would persist.
//
//   REAL:    the at-rest column-encryption key (ports/db-keystore.ts), `openClientDb`, `runClientMigrations`,
//            `registerModules(CLIENT_MODULES)`, the projection engine, `readSyncState`, and — since
//            task 88 — `readDeviceId`, which exposes the enrolled device id (`deviceId` in `meta_kv`)
//            as the boot signal that gates the sync loop.
//   WIRED (task 89): the sync LOOP is now constructed and started when `deviceId` is non-null —
//            `createSyncClientForApp` (sync-client.ts) assembles the loop with the fetch transport,
//            the `BundleRefreshPort` producer (bundle.ts), NetInfo (trigger (a)), and the §5 triggers,
//            then hydrates and starts it. Root reads `loopState`/`isOffline`/`SyncState` from that
//            live client, so `lastSuccessfulSyncAt` becomes a real timestamp and the banner clears on
//            the first cycle. Proven end-to-end in `sync-client.test.ts` against a fake transport.
//   WIRED (task 92): the ENROLLMENT PATH. A production device now REACHES the enrolled state —
//            `runEnrollment`'s genesis append (`auth.device_enrolled`, seq 1) runs through the composed
//            `CommandRuntime` (bootstrap/runtime.ts) over the production `OpAppendStore`
//            (`@bolusi/db-client`), and `deviceId`/`storeId` persist to `meta_kv`. So on the NEXT boot
//            after enrollment (and live, via Root's re-derive), this `readDeviceId` returns a real id
//            and the loop starts. A FRESH, never-enrolled device still reads `deviceId: null` here —
//            the honest unenrolled state — and the loop stays unstarted until the wizard runs. The
//            on-device/on-server leg (a real POST, at-rest ciphertext on device) is owed to task 27a (D12/D13).
//
// ── ONE CONNECTION, APP-WIDE (08 §2.2) ────────────────────────────────────────────────────────
// op-sqlite's rule is EXACTLY ONE open connection per database, app-wide; concurrency comes from
// WAL, never a second handle. Violating it is data corruption, not a lint nit. This bootstrap does
// not re-implement that rule — `openClientDb` owns it and throws `already_open` on a second call —
// it CONSUMES it, and `bootstrap.test.ts` proves a second bootstrap cannot open a second connection.
//
// ── THE DRIVER IS INJECTED, AND THAT IS WHY THIS FILE IS TESTABLE ─────────────────────────────
// op-sqlite is a JSI native module that cannot load under Node (testing-guide §2.3), so `index.ts`
// — the one file no Node test imports — supplies `openOpSqliteDriver`, and the test lane supplies
// better-sqlite3. This file names neither. That is db-client's own stated design ("the device app
// injects this factory into `openClientDb`; CI injects the better-sqlite3 one"), and it means the
// migrations below run against a REAL SQLite engine in CI rather than a fake handle.
import {
  createProjectionEngine,
  DeviceReads,
  InvalidationBus,
  readDeviceId,
  readSyncState,
  registerModules,
  type ClockPort,
  type CryptoPort,
  type ModuleRegistry,
  type ProjectionEngine,
  type SyncState,
} from '@bolusi/core';
import {
  openClientDb,
  runClientMigrations,
  type AeadCipher,
  type ClientDb,
  type DbDriverFactory,
  type DbKeyStore,
} from '@bolusi/db-client';

import { readWipedAfterBlock } from './blocked-wipe.js';
import { assertDatabaseKeyBinding } from './db-identity.js';
import { CLIENT_MODULES } from './modules.js';
import { createPersonAccess, type PersonAccess, type SecretItemPort } from './person-access.js';
import { knowsOp } from './known-op.js';

/** The database-key store a boot needs: read the key, and mint it once on a first boot. */
export interface BootDbKeyStore extends DbKeyStore {
  ensureDatabaseEncryptionKey(): Promise<string>;
}

export interface BootstrapDeps {
  /** op-sqlite on device, better-sqlite3 in CI. See the header. */
  readonly driverFactory: DbDriverFactory;
  /** The database-key surface (security-guide §6.4) — feeds the at-rest column cipher (D22). */
  readonly keyStore: BootDbKeyStore;
  readonly crypto: CryptoPort;
  /**
   * The AES-256-GCM primitive backing at-rest column encryption (D22). Device binds quick-crypto
   * (`ports/aead.ts`); CI binds `node:crypto` (`@bolusi/test-support` `nodeColumnAead`). Required, so
   * a build cannot silently open a connection that seals nothing (SEC-DEV-06).
   */
  readonly aead: AeadCipher;
  readonly clock: ClockPort;
  /**
   * The secret-storage item (beside the device token) that keeps decision sessions whose decisions
   * are not sent yet across a restart (person-access.ts `held`).
   */
  readonly heldDecisions: SecretItemPort;
  /** Overrides the 10-db §9 default (`bolusi.db`). Tests pass `:memory:` through `location`. */
  readonly databaseName?: string | undefined;
  readonly databaseLocation?: string | undefined;
}

/**
 * What a booted app holds. Everything here is REAL — there is deliberately no field whose value is
 * a placeholder, because a placeholder on this object is indistinguishable from a working app.
 */
export interface Bootstrapped {
  readonly db: ClientDb;
  readonly registry: ModuleRegistry<never>;
  readonly engine: ProjectionEngine<never>;
  /**
   * The projection engine's per-table invalidation bus (04 §7), constructed HERE and handed in rather
   * than left to the engine's internal default — because a bus nobody can reach is a bus nobody can
   * subscribe to.
   *
   * THIS IS WHAT MAKES A MODULE SCREEN LIVE (task 119). `ProjectionEngine` emits on it after EVERY
   * applied op — own-device append (`applyAppendedOp`, the seam `runtime.ts` binds as
   * `applyProjection`) AND pulled remote op (`applyPulledOp`, the seam the sync loop folds through).
   * The notes runtime's `subscribe` binds to this exact object, so a note pulled from another device
   * re-runs the mounted list's query. Before this field the engine minted a private bus internally:
   * correct, and unreachable — every emit went to zero listeners, and no screen could ever update in
   * place. Exposing it is the difference between a live query and a query that runs once.
   */
  readonly invalidation: InvalidationBus;
  /**
   * What this device holds (least-privilege sync): the read set the server last sent, followed by
   * every pull. The engine folds only these types; the rest stay chain links (core device-reads).
   */
  readonly deviceReads: DeviceReads;
  /** The signed-in person's reads beyond the device, pulled into memory (person-access.ts). */
  readonly person: PersonAccess;
  /** Versions applied by THIS boot — empty on every boot after the first (the runner is idempotent). */
  readonly migrationsApplied: readonly number[];
  /**
   * The device's `SyncState`, READ FROM THE DATABASE (10-db §9.3's seeded singleton row).
   *
   * THIS IS THE LINE THE WHOLE TASK EXISTS FOR. `Root.tsx` used to pass a hand-built record with
   * `lastSuccessfulSyncAt: null` — correct, but correct as a LITERAL. Now it is a fact: a fresh
   * device reads `null` because the column IS null, and 03 §8 maps that to `stale`, so the loud
   * never-connected banner is what the database actually says rather than what a component asserts.
   * The two are indistinguishable on screen today and could not be more different: one keeps telling
   * the truth after the first sync lands, and one does not.
   *
   * There is deliberately no `?? Date.now()` anywhere on this path (T-19): a default on a value we
   * failed to read manufactures a plausible answer, and here that answer would be "your data is
   * fresh" — the one lie this product must never tell (design-system §4 rule 5).
   */
  readonly syncState: SyncState;
  /**
   * The enrolled device's id, READ FROM `meta_kv` (task 88), or `null` when the device is not yet
   * enrolled. This is the boot signal that gates the sync loop (task 89): a non-null value means the
   * loop can be constructed and started; `null` is the true "unenrolled" state — no device can enroll
   * until the mobile command-runtime composition lands (the genesis append), so in production this is
   * `null` today, and the sync loop is deliberately not started. Never defaulted — the null is read.
   */
  readonly deviceId: string | null;
  /** An unregistered database left by erasing a blocked device (blocked-wipe.ts): setup says so. */
  readonly wipedAfterBlock: boolean;
  close(): Promise<void>;
}

/**
 * Boot the data layer. Ordered per 08 §6.3; every step's failure is loud.
 *
 * @throws {DbOpenError} `missing_key` (no DB key — never a plaintext-column fallback, SEC-DEV-06),
 *   `already_open` (a connection is live — 08 §2.2's one-connection rule), `driver_open_failed`
 *   (wrong key or corrupt file, with the key scrubbed from the message).
 * @throws {ForeignDatabaseError} the file opened but was sealed with a key we do not hold — a restored
 *   foreign DB / Android partial data-clear (security-guide §6.6). `bootWithLocalRecovery` heals it.
 * @throws {ModuleRegistryError | PermissionRegistryError} a registration defect — duplicate module
 *   id, duplicate op type, unresolvable permission. 02 §3.2: "startup failure (not a warning)".
 */
export async function bootstrap(deps: BootstrapDeps): Promise<Bootstrapped> {
  // 1. The at-rest column-encryption key (security-guide §6.4). Generate-once lives in the key store; this call is
  //    what makes a first boot mint one, and every later boot read the same one back. It runs
  //    BEFORE `openClientDb` so a fresh device has a key by the time the driver is asked for it —
  //    `getDatabaseEncryptionKey` deliberately does not generate (see db-keystore.ts).
  await deps.keyStore.ensureDatabaseEncryptionKey();

  // 2. Open the ONE connection. db-client reads the key, passes it straight to the driver, and
  //    applies 10-db §9's pragmas (WAL first — it is what makes one connection sufficient).
  const db = await openClientDb({
    driverFactory: deps.driverFactory,
    keyStore: deps.keyStore,
    aead: deps.aead,
    name: deps.databaseName,
    location: deps.databaseLocation,
  });

  try {
    // 3. Migrate (10-db §9.1). Each migration runs in its own transaction, and the bookkeeping row
    //    is written inside it — so "recorded" and "applied" cannot drift.
    const { applied } = await runClientMigrations(db.driver, { now: () => deps.clock.now() });

    // 4. Register modules (04 §1/§3/§4; 02 §3.2). ONE list feeds the permission vocabulary, the
    //    op-type→applier map and the operation registry, so the device cannot validate a type it
    //    cannot fold. A defect throws HERE, before the first command — which is the point: 02 §3.2
    //    says "startup failure (not a warning)", because every defect otherwise degrades into
    //    something that looks like normal operation (a permanent `unknown_permission` denial reads
    //    as "you don't have permission", and nobody looks for a registry bug).
    const registry = registerModules<never>(CLIENT_MODULES);

    // 5. The projection engine over the SAME connection and the SAME registry — `applyPulledOp` is
    //    the seam the sync loop folds through (04 §4). The invalidation bus is constructed here and
    //    injected (rather than left to the engine's internal default) so the composition root can
    //    subscribe module screens to it — see `Bootstrapped.invalidation`.
    // Given the connection's transaction boundaries so listeners only see committed rows.
    const invalidation = new InvalidationBus(db);
    // Read before the engine: it folds only what the device holds (least-privilege sync).
    const syncState = await readSyncState(db.db as never);
    const deviceReads = new DeviceReads(registry.operations, syncState.readSet);
    const engine = createProjectionEngine<never>(db.db as never, registry.projections, {
      invalidation,
      folds: deviceReads.folds,
    });
    const person = createPersonAccess({
      db,
      registry,
      invalidation,
      deviceReads,
      crypto: deps.crypto,
      clock: deps.clock,
      knowsOp: (op) => knowsOp(registry.operations, op),
      heldDecisions: deps.heldDecisions,
    });
    await person.restore();

    // Is this device enrolled? `readDeviceId` returns the id `meta_kv` holds (task 88) or null. The
    // sync loop is constructed iff this is non-null (Root/index) — the real gate, not a comment.
    const deviceId = await readDeviceId(db.db as never);

    // 6. IS THIS DATABASE OURS? (security-guide §6.6; task 160). Since D22 the file is plaintext and
    //    `open()` takes no key, so a restored foreign DB (or an Android partial data-clear) opens fine
    //    and boots into a SILENT half-enrolled state — the loud SQLCipher `not_a_database` that
    //    recovery.ts used to heal can no longer fire. This probe compares the column-cipher key tag on
    //    disk (bound on first boot) against the tag of the key THIS boot opened with; a mismatch throws
    //    `ForeignDatabaseError`, which `bootWithLocalRecovery` routes into the SAME wipe-and-re-enrol
    //    heal. It runs BEFORE any sealed data is trusted, reads only plaintext `meta_kv`, and NEVER
    //    opens a sealed cell (SEC-DEV-06). A read failure here propagates raw — the transient never
    //    reaches the wipe. `deviceId` is passed for the defence-in-depth "enrolled but unbound" case.
    await assertDatabaseKeyBinding(db.db as never, db.columnCipherMarker, deviceId);

    // 7. The device's sync state (read above, before the engine), from the seeded singleton.
    //    `readSyncState` THROWS when the row is missing rather than returning defaults — a missing
    //    row is a broken migration, and substituting `cursor: 0` would silently re-pull the world
    //    and look like a sync bug rather than the schema failure it is.

    return {
      db,
      registry,
      engine,
      invalidation,
      deviceReads,
      person,
      migrationsApplied: applied,
      syncState,
      deviceId,
      wipedAfterBlock: deviceId === null && (await readWipedAfterBlock(db.db as never)),
      close: () => db.close(),
    };
  } catch (error) {
    // A half-booted app must not keep the connection: the next boot would hit `already_open` and
    // report a one-connection violation for what is really a migration failure — a misleading
    // error is worse than the original one.
    await db.close().catch(() => undefined);
    throw error;
  }
}

/** A boot shared by every caller in the realm. `forget` drops it once its database is closed. */
export type SharedBoot<A> = ((arg: A) => Promise<Bootstrapped>) & { readonly forget: () => void };

/**
 * Boot the data layer once per JS realm, however many callers want it.
 *
 * Android can destroy and recreate the activity while the process lives on ("Don't keep
 * activities", backing out and relaunching from the launcher, memory pressure). The JS realm
 * survives, so React mounts `Root` again and its boot effect calls `boot()` a second time. A killed
 * app woken for a background task boots before any Root exists, and a Root that mounts later joins
 * that realm too (headless.ts). op-sqlite allows one connection per database (08 §2.2), so a second
 * `bootstrap()` throws `already_open`, and the shell renders nothing until a force-stop.
 *
 * A later call reuses the first boot's connection, registry and engine, and re-reads `deviceId` and
 * `syncState`, because the device may have enrolled or synced since. `arg` reaches `boot` only for
 * the call that boots. A failed boot is not kept, so the next caller retries it, and a caller that
 * joined someone else's failed boot retries once with its own `arg`: the UI still gets its
 * self-healing boot after a background boot (which never wipes) failed.
 */
export function bootOncePerRealm<A = void>(boot: (arg: A) => Promise<Bootstrapped>): SharedBoot<A> {
  let first: Promise<Bootstrapped> | null = null;
  const run = async (arg: A, mayRetry: boolean): Promise<Bootstrapped> => {
    if (first === null) {
      const attempt = boot(arg);
      first = attempt;
      attempt.catch(() => {
        if (first === attempt) first = null;
      });
      return attempt;
    }
    let app: Bootstrapped;
    try {
      app = await first;
    } catch (error) {
      if (mayRetry) return run(arg, false);
      throw error;
    }
    const deviceId = await readDeviceId(app.db.db as never);
    return {
      ...app,
      migrationsApplied: [],
      deviceId,
      wipedAfterBlock: deviceId === null && (await readWipedAfterBlock(app.db.db as never)),
      syncState: await readSyncState(app.db.db as never),
    };
  };
  return Object.assign((arg: A) => run(arg, true), {
    forget: () => {
      first = null;
    },
  });
}
