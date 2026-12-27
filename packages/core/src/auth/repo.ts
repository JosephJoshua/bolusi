// The client directory / attempt-state DB seam (10-db §9.5).
//
// Platform-free by the same technique as authz/directory.ts: raw `sql` over the verbatim snake_case
// DDL, generic in `DB`, so core keeps its "kysely types + @bolusi/schemas only" boundary (08 §3.3)
// and the loader works whether or not the caller installed `CamelCasePlugin`. These tables are
// written ONLY from the enrollment bundle / bundle refreshes / local PIN writes — NEVER from ops
// (01-domain-model §1); the permission evaluator and the switcher read them.
import type { StoreKind } from '@bolusi/schemas';
import { sql, type Kysely, type RawBuilder } from 'kysely';

import { STORE_ID_META_KEY, TENANT_ID_META_KEY } from '../authz/directory.js';
import type { LimitAmounts } from '../authz/limits.js';
import { encryptColumnValue } from '../crypto/column-cipher.js';
import { jsonColumnToObject, type JsonColumnValue } from '../projection/columns.js';
import { int8ToNumber, type Int8Value } from '../projection/int8.js';
import { clampIdleLockSeconds } from './constants.js';
import type { BundleUser } from './ports.js';
import type { CanonicalRef, PinVerifier } from './verifier.js';

/** A `pin_attempt_state` row (10-db §9.5; api/02-auth §6.5). Absent ⇒ a clean slate (no failures). */
export interface PinAttemptRow {
  readonly userId: string;
  readonly deviceId: string;
  readonly consecutiveFailures: number;
  /** ms epoch of the first failure in the current streak; null when there is no streak. */
  readonly windowStartedAt: number | null;
  /** ms epoch before which the next attempt is refused unevaluated; null when unthrottled. */
  readonly notBefore: number | null;
}

/** A `users_directory` row (10-db §9.5). */
export interface DirectoryUserRow {
  readonly id: string;
  readonly name: string;
  readonly photoMediaId: string | null;
  readonly status: 'active' | 'deactivated';
}

/** A `roles_directory` row (10-db §9.5). */
export interface DirectoryRoleRow {
  readonly id: string;
  readonly name: string;
  readonly scopeType: 'tenant' | 'store';
  readonly isSystemDefault: boolean;
  readonly permissionIds: readonly string[];
  /** A limited role's amounts at this store; null for a role free of limits. */
  readonly limits?: LimitAmounts | null | undefined;
}

/** A `user_roles_directory` row — the `UserRoleGrant` tuple (10-db §9.5). */
export interface DirectoryGrantRow {
  readonly userId: string;
  readonly roleId: string;
  readonly storeId: string | null;
}

// ── meta_kv (device identity) ──────────────────────────────────────────────────────────────────

/**
 * `meta_kv` key holding the device's own id (10-db §9.1 names it; api/02-auth §4.1). Written once
 * by enrollment (enrollment.ts) — the id the sync loop speaks for (`SyncLoopOptions.deviceId`).
 */
export const DEVICE_ID_META_KEY = 'deviceId';

/**
 * `meta_kv` key naming the ONE user who may make their own first PIN on this device: the owner who
 * just enrolled it, whose password the server checked minutes ago. Everyone else gets a first PIN
 * from an owner (`resetPin`), because a stale phone could still show "no PIN" for a colleague who
 * already has one, and a self-made PIN would then take over their account. Cleared once used.
 */
export const FIRST_PIN_USER_META_KEY = 'auth.firstPinUserId';

/**
 * `meta_kv` key naming the person whose own device this is (permission-scoped sync), absent on a
 * device the store shares. Only they sign in here. Written by `applyBundle` alone, from the bundle.
 */
export const PERSONAL_USER_META_KEY = 'auth.personalUserId';

/**
 * `meta_kv` key: on a personal device, the JSON list of people of this store who have a PIN, whose
 * verifiers it does not hold. Written by `applyBundle` alone, from the bundle.
 */
export const PIN_HOLDERS_META_KEY = 'auth.pinHolders';

/**
 * `meta_kv` key: when each person did not work at this store, or worked at another one too, as JSON
 * by id. Written by `applyBundle` alone, from the bundle; read through `readStaffWhereabouts`.
 */
export const STAFF_WHEREABOUTS_META_KEY = 'auth.staffWhereabouts';

/**
 * `meta_kv` key holding the other stores this store's people work at ({@link BundleUser} `alsoAt`),
 * as JSON by id. Written by `applyBundle` alone; read through `readOtherStores`.
 */
export const STAFF_OTHER_STORES_META_KEY = 'auth.staffOtherStores';

/** When someone did not work at this store, or worked at another one too. */
export type StaffWhereabouts = Pick<BundleUser, 'away' | 'excused'>;

/** Whose own device this is, or null for a shared one. */
export async function readPersonalUserId<DB>(db: Kysely<DB>): Promise<string | null> {
  return readMeta(db, PERSONAL_USER_META_KEY);
}

export { STORE_ID_META_KEY };

/**
 * `meta_kv` key holding the store's DISPLAY NAME (10-db §9.1). Written by `applyBundle` from
 * `bundle.store.name` on EVERY bundle (enroll + every refresh), so a store rename delivered on the
 * next pull refreshes the on-device name (task 109). Distinct from `storeId`: the id is the
 * irreversible §7.4 binding and is never rewritten; only the display name refreshes. This is the ONE
 * definition of the key string — the mobile Settings reader (apps/mobile device-info.ts) imports it,
 * so the writer and the reader cannot drift onto different keys (§2.8).
 */
export const STORE_NAME_META_KEY = 'auth.storeName';

/**
 * `meta_kv` key holding the tenant's DISPLAY NAME (10-db §9.1). Written by `applyBundle` from
 * `bundle.tenant.name` on EVERY bundle, so a tenant rename refreshes the on-device name (task 109).
 * ONE definition of the key string, shared with the mobile reader (§2.8).
 */
export const TENANT_NAME_META_KEY = 'auth.tenantName';

/**
 * `meta_kv` key holding every store of the business as JSON `[{id, name}]`, written by `applyBundle`
 * from `bundle.stores` on every bundle, so a new or renamed store reaches the device on the next pull.
 * Read through `readStores`.
 */
export const STORES_META_KEY = 'auth.stores';

/**
 * `meta_kv` key holding the first store month (`2026-11`) the books take records in, written by
 * `applyBundle` from `bundle.booksOpenFrom`. Read through `readBooksOpenFrom`.
 */
export const BOOKS_OPEN_FROM_META_KEY = 'auth.booksOpenFrom';

/** That month as this device last heard; null before the server said. */
export const readBooksOpenFrom = (db: MetaReader): Promise<string | null> =>
  readMeta(db, BOOKS_OPEN_FROM_META_KEY);

/**
 * `meta_kv` key holding the tenant's effective idle-lock timeout, in SECONDS (api/02-auth §6.4).
 *
 * Written by `applyBundle` from `bundle.settings.idleLockSeconds` on EVERY bundle — the enroll
 * response's bundle AND every refresh — for the same reason the display names are: it is a tenant
 * setting the server owns and re-delivers, and the device must hold the CURRENT value, not the one
 * it saw at enrollment. One writer, so a `PATCH /v1/tenant/settings` reaches the device on the next
 * pull without a second code path deciding what "current" means.
 *
 * Stored ALREADY CLAMPED to §6.4's [60, 3600]. The clamp is the server's (routes/tenant.ts) and is
 * re-applied here as defence in depth — the value crosses the network, and a device that trusted a
 * hostile `idleLockSeconds: 86400` would keep a shared shop-counter terminal unlocked all day.
 * `SessionManager` clamps a third time on ingest; none of the three re-decides the range, they all
 * call `clampIdleLockSeconds`.
 */
export const IDLE_LOCK_SECONDS_META_KEY = 'auth.idleLockSeconds';

/**
 * The device's effective idle-lock timeout in seconds (api/02-auth §6.4), clamped to [60, 3600].
 *
 * Answers §6.4's DEFAULT (300) when the key is absent or unparseable rather than throwing or
 * answering 0: a device that has not yet applied a bundle must still lock, and "no configured value"
 * is not "no lock". `clampIdleLockSeconds` maps a non-finite input to that default, so an empty,
 * corrupted or hand-edited row degrades to the spec default instead of disabling the control.
 */
export async function readIdleLockSeconds<DB>(db: Kysely<DB>): Promise<number> {
  const raw = await readMeta(db, IDLE_LOCK_SECONDS_META_KEY);
  return clampIdleLockSeconds(raw === null ? Number.NaN : Number(raw));
}

/** Read the device's tenant id from `meta_kv` (10-db §9.1), or null when unbootstrapped. */
export async function readTenantId<DB>(db: Kysely<DB>): Promise<string | null> {
  const rows = await sql<{ value: string }>`
    SELECT value FROM meta_kv WHERE key = ${TENANT_ID_META_KEY}
  `.execute(db);
  return rows.rows[0]?.value ?? null;
}

/**
 * Read the device's own id from `meta_kv` (10-db §9.1), or null when the device is not yet enrolled
 * — the boot signal that gates the sync loop (task 89). Mirrors `readTenantId` (§2.8: one accessor
 * pattern, not a fourth); a null answer is the true "unenrolled" state, never a default.
 */
export async function readDeviceId<DB>(db: Kysely<DB>): Promise<string | null> {
  return readMeta(db, DEVICE_ID_META_KEY);
}

/** Read the device's bound store id from `meta_kv` (10-db §9.1), or null when unenrolled. */
export async function readStoreId<DB>(db: Kysely<DB>): Promise<string | null> {
  return readMeta(db, STORE_ID_META_KEY);
}

/** Any Kysely handle that can select, a query's read-only one included. */
export interface MetaReader {
  readonly selectFrom: unknown;
}

/** The `meta_kv` table as `readMeta` sees it. */
interface MetaKvDatabase {
  readonly meta_kv: { readonly key: string; readonly value: string };
}

/**
 * Read a `meta_kv` value by key (10-db §9.1), or null. Takes any handle that can select, so a
 * query's read-only `qctx.db` reads the store list too.
 */
export async function readMeta(db: MetaReader, key: string): Promise<string | null> {
  const row = await (db as unknown as Pick<Kysely<MetaKvDatabase>, 'selectFrom'>)
    .selectFrom('meta_kv')
    .select('value')
    .where('key', '=', key)
    .executeTakeFirst();
  return row?.value ?? null;
}

/** Upsert a `meta_kv` entry (10-db §9.1). */
export async function writeMeta<DB>(db: Kysely<DB>, key: string, value: string): Promise<void> {
  await sql`
    INSERT INTO meta_kv (key, value) VALUES (${key}, ${value})
    ON CONFLICT (key) DO UPDATE SET value = excluded.value
  `.execute(db);
}

/** Delete a `meta_kv` entry (10-db §9.1). */
export async function deleteMeta<DB>(db: Kysely<DB>, key: string): Promise<void> {
  await sql`DELETE FROM meta_kv WHERE key = ${key}`.execute(db);
}

/** Does this device already have its genesis op (seq 1)? — the enrollment idempotency backstop. */
export async function deviceHasGenesis<DB>(db: Kysely<DB>, deviceId: string): Promise<boolean> {
  const rows = await sql<{ one: number }>`
    SELECT 1 AS one FROM operations WHERE device_id = ${deviceId} AND seq = 1 LIMIT 1
  `.execute(db);
  return rows.rows.length > 0;
}

// ── directory mirrors (wholesale replace on bundle refresh, api/02-auth §5.2) ─────────────────────

/**
 * Replace `users_directory` wholesale (api/02-auth §5.2 — the mirror is overwritten, not merged).
 *
 * `name` is EMPLOYEE PII and is sealed at rest (D22 addendum 2 #11), so it is written through
 * `encryptColumnValue`. That is why nothing may filter, join or ORDER BY `name` in SQL any more —
 * see `listSwitcherUsers`, whose sort moved into JS for exactly this reason. `id`/`status`/
 * `photo_media_id` stay plaintext: the evaluator filters on `status` and joins on `id`.
 */
export async function replaceUsersDirectory<DB>(
  db: Kysely<DB>,
  users: readonly DirectoryUserRow[],
): Promise<void> {
  await sql`DELETE FROM users_directory`.execute(db);
  for (const u of users) {
    await sql`
      INSERT INTO users_directory (id, name, photo_media_id, status)
      VALUES (${u.id}, ${encryptColumnValue(db, u.name)}, ${u.photoMediaId}, ${u.status})
    `.execute(db);
  }
}

/** Replace `roles_directory` wholesale. `permissionIds` is stored as a JSON array (10-db §9.5). */
export async function replaceRolesDirectory<DB>(
  db: Kysely<DB>,
  roles: readonly DirectoryRoleRow[],
): Promise<void> {
  await sql`DELETE FROM roles_directory`.execute(db);
  for (const r of roles) {
    await sql`
      INSERT INTO roles_directory (id, name, scope_type, is_system_default, permission_ids, limits)
      VALUES (${r.id}, ${r.name}, ${r.scopeType}, ${r.isSystemDefault ? 1 : 0},
        ${JSON.stringify(r.permissionIds)}, ${r.limits == null ? null : JSON.stringify(r.limits)})
    `.execute(db);
  }
}

/**
 * Replace `user_roles_directory` wholesale with the bundle's grant tuples, written VERBATIM
 * (api/02-auth §5.2 — the evaluator reads the tuples as-is).
 */
export async function replaceUserRolesDirectory<DB>(
  db: Kysely<DB>,
  grants: readonly DirectoryGrantRow[],
): Promise<void> {
  await sql`DELETE FROM user_roles_directory`.execute(db);
  for (const g of grants) {
    await sql`
      INSERT INTO user_roles_directory (user_id, role_id, store_id)
      VALUES (${g.userId}, ${g.roleId}, ${g.storeId})
    `.execute(db);
  }
}

// ── user_pin_verifiers (bundle + local write; greatest-asOf merge, api/02-auth §5.3) ──────────────

/**
 * The `user_pin_verifiers.params` JSON shape (client-owned; §5.3 self-describing params).
 *
 * `p` is typed `number`, not the `1` a legitimately-written row carries: `readVerifier` reads it back
 * VERBATIM so a tampered `p` is visible to the verify-path bounds check (SEC-AUTH-01), not silently
 * narrowed to `1` by this cast — a check cannot reject a value the read just invented (T-13).
 */
interface StoredParams {
  readonly mKiB: number;
  readonly t: number;
  readonly p: number;
}

/** Read a user's stored verifier, or null. Reconstructs the self-describing `PinVerifier` (§5.3). */
export async function readVerifier<DB>(
  db: Kysely<DB>,
  userId: string,
): Promise<PinVerifier | null> {
  // THE RESULT TYPES ARE THE DRIVERS' TRUTH, NOT THE CLIENT'S (task 56; the fourth instance of the
  // class task 46/48 abolished). `user_pin_verifiers.params` is `jsonb` and `as_of_*` are `bigint`
  // server-side (10-db §9.5), so on the real `pg` driver `params` arrives PARSED and the int8
  // columns arrive as STRINGS — while the client SQLite mirror hands back TEXT and numbers. A raw
  // `sql<>` annotation is an ASSERTION the compiler simply believes: this used to claim the CLIENT
  // shapes (`params: string`, `asOf*: number`), so `JSON.parse(<object>)` threw and `"10" < "9"`
  // inverted the greatest-`asOf` merge (§5.3) — an AUTHENTICATION decision — silently past seq 9.
  // Each field is the UNION the drivers actually produce, so the compiler forces the normalisation
  // through the shared per-column-class seams below rather than take a hand-written word for it.
  const rows = await sql<StoredVerifierRow>`
    SELECT algo, salt, params, hash,
           as_of_timestamp AS "asOfTimestamp",
           as_of_device_id AS "asOfDeviceId",
           as_of_seq AS "asOfSeq"
    FROM user_pin_verifiers WHERE user_id = ${userId}
  `.execute(db);
  const row = rows.rows[0];
  return row === undefined ? null : verifierFromRow(row, 'user_pin_verifiers');
}

/**
 * A stored verifier's columns as the drivers return them. Shared by `user_pin_verifiers` and
 * `pending_pin_verifiers`, which hold the same material in the same column shapes.
 */
export interface StoredVerifierRow {
  readonly algo: string;
  readonly salt: string;
  readonly params: JsonColumnValue;
  readonly hash: string;
  readonly asOfTimestamp: Int8Value;
  readonly asOfDeviceId: string;
  readonly asOfSeq: Int8Value;
}

/** Rebuild the self-describing `PinVerifier` (§5.3) from a stored row, verbatim. */
export function verifierFromRow(row: StoredVerifierRow, table: string): PinVerifier {
  // `jsonColumnToObject` accepts the parsed jsonb object AND the client's TEXT JSON string, and
  // returns the stored object VERBATIM — so a tampered `p` stays visible to the caller's bounds
  // check (SEC-AUTH-01, T-13) rather than being narrowed away, and a params that is NOT an object
  // is REFUSED (fail-closed) rather than silently yielding undefined KDF params.
  const params = jsonColumnToObject(row.params, `${table}.params`) as StoredParams;
  // Reconstruct from the stored bytes VERBATIM — `algo` and `p` are read back as-is (not hardcoded to
  // `'argon2id'`/`1`), so a tampered local row is VISIBLE to the caller's bounds check rather than
  // normalized away before it can be seen (SEC-AUTH-01, T-13). readVerifier does not itself gate: the
  // verify path re-checks (pin-verify.ts, mirroring the bundle path at bundle-apply.ts), and callers
  // that only compare `asOf` (bundle-apply merge) never touch these fields.
  return {
    algorithm: row.algo as PinVerifier['algorithm'],
    saltB64: row.salt,
    mKiB: params.mKiB,
    t: params.t,
    p: params.p as PinVerifier['p'],
    hashB64: row.hash,
    asOf: {
      // Narrowed through the int8 seam, NOT `Number()`: `int8ToNumber` throws past ±(2^53 − 1)
      // rather than round (int8.ts) — a rounded `asOf` is a wrong canonical position returned with
      // no error, and a tampered out-of-range `as_of_seq` must fail closed, not silently win the
      // §5.3 merge. `compareCanonicalOrder` now sees real numbers, so ordering cannot invert.
      timestamp: int8ToNumber(row.asOfTimestamp, `${table}.as_of_timestamp`),
      deviceId: row.asOfDeviceId,
      seq: int8ToNumber(row.asOfSeq, `${table}.as_of_seq`),
    },
  };
}

/**
 * Upsert a user's verifier row (§5.3). Overwrites unconditionally — callers apply the merge rule.
 *
 * `salt`, `params` and `hash` are the SEC-AUTH-09 PIN-verifier material and are sealed at rest
 * (D22 addendum 2 #6–#8) — this is the leg that used to be carried by the whole-file SQLCipher
 * encryption. `algo` and the `as_of_*` canonical position stay plaintext: `as_of_*` is compared by
 * the §5.3 greatest-`asOf` merge, and `algo` is a CHECK-constrained enum, neither of which is secret.
 */
export async function writeVerifier<DB>(
  db: Kysely<DB>,
  userId: string,
  verifier: PinVerifier,
): Promise<void> {
  await sql`
    INSERT INTO user_pin_verifiers
      (user_id, algo, salt, params, hash, as_of_timestamp, as_of_device_id, as_of_seq)
    VALUES (${userId}, ${sealedVerifierValues(db, verifier)})
    ON CONFLICT (user_id) DO UPDATE SET
      algo = excluded.algo, salt = excluded.salt, params = excluded.params, hash = excluded.hash,
      as_of_timestamp = excluded.as_of_timestamp,
      as_of_device_id = excluded.as_of_device_id,
      as_of_seq = excluded.as_of_seq
  `.execute(db);
}

/**
 * The `algo, salt, params, hash, as_of_timestamp, as_of_device_id, as_of_seq` values of a verifier row,
 * with the secret material sealed for `db`. Shared by every table that stores a verifier.
 */
export function sealedVerifierValues<DB>(
  db: Kysely<DB>,
  verifier: PinVerifier,
): RawBuilder<unknown> {
  const params: StoredParams = { mKiB: verifier.mKiB, t: verifier.t, p: 1 };
  return sql.join([
    verifier.algorithm,
    encryptColumnValue(db, verifier.saltB64),
    encryptColumnValue(db, JSON.stringify(params)),
    encryptColumnValue(db, verifier.hashB64),
    verifier.asOf.timestamp,
    verifier.asOf.deviceId,
    verifier.asOf.seq,
  ]);
}

/** Delete a user's verifier row — the bundle no longer carries one (deactivation / unassignment). */
export async function deleteVerifier<DB>(db: Kysely<DB>, userId: string): Promise<void> {
  await sql`DELETE FROM user_pin_verifiers WHERE user_id = ${userId}`.execute(db);
}

/** Every user id with a stored verifier — the denominator for a wholesale verifier refresh. */
export async function verifierUserIds<DB>(db: Kysely<DB>): Promise<string[]> {
  const rows = await sql<{ userId: string }>`
    SELECT user_id AS "userId" FROM user_pin_verifiers
  `.execute(db);
  return rows.rows.map((r) => r.userId);
}

// ── pin_attempt_state (api/02-auth §6.5) ──────────────────────────────────────────────────────────

/** Read a `(userId, deviceId)` attempt row, or null when the pair has never failed. */
export async function readPinAttempt<DB>(
  db: Kysely<DB>,
  userId: string,
  deviceId: string,
): Promise<PinAttemptRow | null> {
  const rows = await sql<{
    consecutiveFailures: number;
    windowStartedAt: number | null;
    notBefore: number | null;
  }>`
    SELECT consecutive_failures AS "consecutiveFailures",
           window_started_at AS "windowStartedAt",
           not_before AS "notBefore"
    FROM pin_attempt_state WHERE user_id = ${userId} AND device_id = ${deviceId}
  `.execute(db);
  const row = rows.rows[0];
  if (row === undefined) return null;
  return {
    userId,
    deviceId,
    consecutiveFailures: Number(row.consecutiveFailures),
    windowStartedAt: row.windowStartedAt === null ? null : Number(row.windowStartedAt),
    notBefore: row.notBefore === null ? null : Number(row.notBefore),
  };
}

/**
 * Upsert the `(userId, deviceId)` attempt row (10-db §9.5), in its own transaction: a bare write on
 * the one client connection runs at once, so with a command's transaction open it would land inside
 * it and be lost when that command rolls back (a banked wrong PIN undone). Never called from inside a
 * transaction: the queue does not nest.
 */
export async function writePinAttempt<DB>(db: Kysely<DB>, row: PinAttemptRow): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
    INSERT INTO pin_attempt_state
      (user_id, device_id, consecutive_failures, window_started_at, not_before)
    VALUES (${row.userId}, ${row.deviceId}, ${row.consecutiveFailures}, ${row.windowStartedAt}, ${row.notBefore})
    ON CONFLICT (user_id, device_id) DO UPDATE SET
      consecutive_failures = excluded.consecutive_failures,
      window_started_at = excluded.window_started_at,
      not_before = excluded.not_before
  `.execute(trx);
  });
}

// ── directory membership / role checks (targeting restrictions, 02-permissions §5.4.6, §6.6) ──────

/** Is `userId` present in `users_directory` (a reset/unlock target must be — §5.4.6 rule 6)? */
export async function userInDirectory<DB>(db: Kysely<DB>, userId: string): Promise<boolean> {
  const rows = await sql<{ one: number }>`
    SELECT 1 AS one FROM users_directory WHERE id = ${userId} LIMIT 1
  `.execute(db);
  return rows.rows.length > 0;
}

/**
 * Does `userId` hold the `main_owner` role (api/02-auth §6.6 privileged-target rule)?
 *
 * The client identifies "the main_owner role" structurally, without a hardcoded id: it is the ONLY
 * tenant-scoped system-default role (02-permissions §10), so holding it means holding a tenant-wide
 * grant (`store_id IS NULL`) to a role that is `scope_type='tenant'` AND `is_system_default`. This
 * is the client arm; the server push-validates the same rule against its directory (§6.3).
 */
export async function holdsMainOwnerRole<DB>(db: Kysely<DB>, userId: string): Promise<boolean> {
  const rows = await sql<{ one: number }>`
    SELECT 1 AS one
    FROM user_roles_directory urd
    JOIN roles_directory rd ON rd.id = urd.role_id
    WHERE urd.user_id = ${userId}
      AND urd.store_id IS NULL
      AND rd.scope_type = 'tenant'
      AND rd.is_system_default = 1
    LIMIT 1
  `.execute(db);
  return rows.rows.length > 0;
}

/** A `CanonicalRef` for a device-computed verifier from the emitting op's canonical position. */
export function refFromOp(op: {
  readonly timestamp: number;
  readonly deviceId: string;
  readonly seq: number;
}): CanonicalRef {
  return { timestamp: op.timestamp, deviceId: op.deviceId, seq: op.seq };
}

// ── switcher usability (api/02-auth §5.1, 03-state-machines §6) ────────────────────────────────────

/**
 * The switcher-usable users: only `active` ones (api/02-auth §5.1), ordered by display name. A
 * deactivated user stays in `users_directory` (their name renders on historical ops) but is excluded
 * here — authentication is gated on status; name resolution is not.
 *
 * ── THE SORT IS IN JS, AND THAT IS LOAD-BEARING (D22 addendum 2 #11) ──────────────────────────
 * `name` is sealed at rest, so `ORDER BY name` in SQL would sort CIPHERTEXT — i.e. it would return a
 * stable but meaningless order (base64 of a random-nonce blob), silently, with no error. An encrypted
 * column can never be ordered, filtered or joined by content in SQL; the sort therefore happens AFTER
 * the rows come back (the connection's decrypt seam has already turned `name` back into plaintext by
 * then). The row set is one store's users — a handful — so an in-memory sort is free.
 *
 * `localeCompare` rather than `<`: names are Indonesian/English display names and the switcher is a
 * human-facing list (07-i18n), so byte order would be wrong for accented and mixed-case names.
 * `status = 'active'` stays in SQL — `status` is a plaintext enum (see `replaceUsersDirectory`).
 */
export async function listSwitcherUsers<DB>(
  db: Kysely<DB>,
): Promise<{ id: string; name: string; photoMediaId: string | null }[]> {
  const rows = await sql<{ id: string; name: string; photoMediaId: string | null }>`
    SELECT id, name, photo_media_id AS "photoMediaId"
    FROM users_directory WHERE status = 'active'
  `.execute(db);
  return rows.rows
    .map((r) => ({ id: r.id, name: r.name, photoMediaId: r.photoMediaId }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The people who no longer work here, deactivated or moved to another store, by name (sorted in JS, as `listSwitcherUsers`): they sign
 * in nowhere, but what is still owed to or by them (a last salary, kasbon) is settled after they
 * leave. Nothing here says they ever worked at a store; the
 * reader decides that from its own records.
 */
export async function listDeactivatedUsers<DB>(
  db: Kysely<DB>,
): Promise<{ id: string; name: string }[]> {
  const rows = await sql<{ id: string; name: string }>`
    SELECT id, name FROM users_directory WHERE status = 'deactivated'
  `.execute(db);
  return rows.rows
    .map((r) => ({ id: r.id, name: r.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The other stores each of this store's people works at, for those who work at any. */
export async function readOtherStores<DB>(
  db: Kysely<DB>,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const json = await readMeta(db, STAFF_OTHER_STORES_META_KEY);
  if (json === null) return new Map();
  return new Map(Object.entries(JSON.parse(json) as Record<string, readonly string[]>));
}

/** `STAFF_WHEREABOUTS_META_KEY` by person; whoever always worked only here is not in it. */
export async function readStaffWhereabouts<DB>(
  db: Kysely<DB>,
): Promise<ReadonlyMap<string, StaffWhereabouts>> {
  const json = await readMeta(db, STAFF_WHEREABOUTS_META_KEY);
  if (json === null) return new Map();
  const kept = JSON.parse(json) as Record<
    string,
    StaffWhereabouts & Pick<BundleUser, 'elsewhereUntil'>
  >;
  return new Map(
    Object.entries(kept).map(([id, { away, excused, elsewhereUntil }]) => [
      id,
      {
        away,
        // `elsewhereUntil` says no start: all the time before it.
        excused:
          excused ?? (elsewhereUntil === undefined ? undefined : [{ from: 0, to: elsewhereUntil }]),
      },
    ]),
  );
}

/**
 * Who may sign in on this device, as the switcher lists them: the active roster, or on someone's own
 * device (`PERSONAL_USER_META_KEY`) only that person. Names elsewhere still come from the full roster.
 */
export async function listSignInUsers<DB>(
  db: Kysely<DB>,
): Promise<{ id: string; name: string; photoMediaId: string | null }[]> {
  const [roster, personal] = await Promise.all([listSwitcherUsers(db), readPersonalUserId(db)]);
  return personal === null ? roster : roster.filter((user) => user.id === personal);
}

/**
 * Everyone in the directory by id, deactivated people included (history names them). A personal
 * device signs in only its own person, yet its screens still name the colleagues in its records.
 */
export async function readPeopleNames<DB>(
  db: Kysely<DB>,
): Promise<Readonly<Record<string, string>>> {
  const rows = await sql<{ id: string; name: string }>`
    SELECT id, name FROM visited_people UNION ALL SELECT id, name FROM users_directory
  `.execute(db);
  return Object.fromEntries(rows.rows.map((row) => [row.id, row.name]));
}

/** Resolve ANY user's display name from the directory — including a deactivated one (for history). */
export async function resolveUserName<DB>(db: Kysely<DB>, userId: string): Promise<string | null> {
  const rows = await sql<{ name: string }>`
    SELECT name FROM users_directory WHERE id = ${userId}
  `.execute(db);
  return rows.rows[0]?.name ?? null;
}

/** The stored `permission_ids` array length — a role's privilege breadth; 0 for a malformed value. */
function permissionBreadth(value: string | readonly unknown[]): number {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed.length : 0;
}

/**
 * The role name(s) to show on `userId`'s switcher card (design-system §8.2): their TOP-PRIVILEGE
 * role(s), returned as roleKeys for `role.<roleKey>.name` (07-i18n §7; the roleKey is the plaintext
 * `roles_directory.name`, an English internal enum per 02-permissions §12, NOT the opaque `id` FK —
 * `provision-tenant` seeds `name: role.key`).
 *
 * Privilege is measured STRUCTURALLY as the breadth of a role's permission set — the §12 matrix is a
 * strict superset chain (main_owner ⊃ store_owner ⊃ staff), so a larger `permission_ids` is
 * unambiguously more privileged. We never name a roleKey here (mirroring `holdsMainOwnerRole`'s
 * structural test), so a future custom role ranks itself by its own breadth. Ties at the maximum are
 * ALL returned — the owner ruling's "parallel at the top rank ⇒ list all"; two distinct roles of
 * equal breadth are genuinely co-equal, which a hardcoded key ranking could not express.
 *
 * `DISTINCT`: a store_owner holding grants in three stores is one role, shown once. Only roles held
 * here count (this store or tenant-wide): the bundle also carries owner-role grants at other stores.
 * Returns `[]` when the user holds no grant, so the card renders no role line rather than an empty
 * label.
 */
export async function resolveDisplayRoleKeys<DB>(
  db: Kysely<DB>,
  userId: string,
): Promise<string[]> {
  const rows = await sql<{ roleKey: string; permissionIds: string | readonly unknown[] }>`
    SELECT DISTINCT rd.name AS "roleKey", rd.permission_ids AS "permissionIds"
    FROM user_roles_directory urd
    JOIN roles_directory rd ON rd.id = urd.role_id
    WHERE urd.user_id = ${userId}
      AND (urd.store_id IS NULL
        OR urd.store_id = COALESCE((SELECT value FROM meta_kv WHERE key = ${STORE_ID_META_KEY}), urd.store_id))
  `.execute(db);
  if (rows.rows.length === 0) return [];
  const ranked = rows.rows.map((r) => ({
    roleKey: r.roleKey,
    breadth: permissionBreadth(r.permissionIds),
  }));
  const top = Math.max(...ranked.map((r) => r.breadth));
  return ranked.filter((r) => r.breadth === top).map((r) => r.roleKey);
}

/** A store of the business, as the bundle names it. */
export interface StoreName {
  readonly id: string;
  readonly name: string;
  /** Absent in a list an older server sent: a shop. */
  readonly kind?: StoreKind;
  /** The store has closed: nothing new is done there. */
  readonly closed?: boolean | undefined;
}

/**
 * What a store is, this device's own unless one is named, as the last bundle said; a shop before
 * the first bundle.
 */
export async function readStoreKind<DB>(
  db: Kysely<DB>,
  storeId: string | null = null,
): Promise<StoreKind> {
  const [home, stores] = await Promise.all([readMeta(db, STORE_ID_META_KEY), readStores(db)]);
  return stores.find((store) => store.id === (storeId ?? home))?.kind ?? 'store';
}

/** The business's stores as the last bundle listed them, by name; empty before the first bundle. */
export async function readStores(db: MetaReader): Promise<readonly StoreName[]> {
  const saved = await readMeta(db, STORES_META_KEY);
  if (saved === null) return [];
  try {
    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed) ? (parsed as StoreName[]) : [];
  } catch {
    return [];
  }
}
