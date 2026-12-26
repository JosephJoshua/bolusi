// Persist a device bundle into the client directory tables (api/02-auth §5.2; 10-db §9.5).
//
// The mirrors are OVERWRITTEN wholesale (users/roles/grants) — the bundle is the truth, no fold, no
// merge, no conflicts (03-state-machines §6). The ONE exception is `user_pin_verifiers`, which
// merges by the §5.3 greatest-`asOf` rule against any local write, so a PIN changed offline on this
// device is not clobbered by a staler bundle snapshot while it waits to be sent. Verifier minimization is already done by the
// server (bundle.ts) — only this store's active users carry a verifier — so this persists what the
// bundle contains and DELETES the rest (deactivation / unassignment remove the verifier, §5.2).
//
// Callers wrap this in a transaction and, after it commits, invalidate the permission memo
// (`evaluator.onBundleRefresh()`, 02-permissions §6) — the mirrors it reads just changed.
import { DeviceBundleSchema } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { TENANT_ID_META_KEY } from '../authz/directory.js';
import { clampIdleLockSeconds } from './constants.js';
import type { DeviceBundle } from './ports.js';
import {
  BOOKS_OPEN_FROM_META_KEY,
  deleteMeta,
  deleteVerifier,
  DEVICE_ID_META_KEY,
  FIRST_PIN_USER_META_KEY,
  PERSONAL_USER_META_KEY,
  PIN_HOLDERS_META_KEY,
  STAFF_OTHER_STORES_META_KEY,
  STAFF_WHEREABOUTS_META_KEY,
  readMeta,
  IDLE_LOCK_SECONDS_META_KEY,
  readVerifier,
  replaceRolesDirectory,
  replaceUserRolesDirectory,
  replaceUsersDirectory,
  STORE_NAME_META_KEY,
  STORES_META_KEY,
  TENANT_NAME_META_KEY,
  verifierUserIds,
  writeMeta,
  writeVerifier,
  type DirectoryGrantRow,
} from './repo.js';
import { deletePendingVerifiers } from './pin-flows.js';
import {
  assertVerifierInBounds,
  chooseEffectiveVerifier,
  compareVerifierAsOf,
} from './verifier.js';

/**
 * Apply `bundle` to the client directory (api/02-auth §5.2). Idempotent: re-applying the same bundle
 * yields the same tables. The tenant lands in `meta_kv` (single-tenant device, 10-db §9.5) so the
 * evaluator's `tenantId` matches (authz/directory.ts).
 */
export async function applyBundle<DB>(db: Kysely<DB>, received: DeviceBundle): Promise<void> {
  // Runtime-validate the server bundle BEFORE any field reaches the client DB (task 161). This is the
  // SINGLE writer of the directory tables, so parsing here gates EVERY path that applies a bundle from
  // one place (§2.8): enrollment (`runEnrollment` → here) and every steady-state refresh
  // (`bootstrap/bundle.ts` → here). The bundle is the server→client trust boundary (security-guide
  // §1); a malformed field — an unbounded `store.name`, a wrong-shaped `tenant`, a missing required
  // key — throws HERE, before the first write, so nothing lands in `meta_kv`/`roles_directory` (fail
  // closed) instead of being stored verbatim or surfacing as a NOT NULL / decrypt failure mid-apply.
  // The §5.3 verifier bounds stay owned by `assertVerifierInBounds` below (SEC-AUTH-01) — the schema
  // validates the verifier's shape only, so it does not duplicate or fork that guard.
  // What it does not know (a newer server's field) is dropped here. Verifiers are read from the list as
  // it came, typed for the bounds check below; the schema refuses any field it does not know on one.
  const bundle = DeviceBundleSchema.parse(received);

  await writeMeta(db, TENANT_ID_META_KEY, bundle.tenant.id);

  // The store/tenant DISPLAY NAMES ride every bundle (api/02-auth §5.2). Persist them HERE — the one
  // place that sees them on every refresh — so a rename delivered on the next pull refreshes the
  // on-device names (task 109); this is the SINGLE writer of these two keys. `deviceName` is NOT on
  // the bundle (it is the owner-typed genesis value) and stays enrollment-owned (apps/mobile). Unlike
  // `storeId` (never rewritten — the §7.4 store binding is irreversible), only the display names refresh.
  await writeMeta(db, STORE_NAME_META_KEY, bundle.store.name);
  await writeMeta(db, TENANT_NAME_META_KEY, bundle.tenant.name);
  // An older server sends no list: this store is the one the device knows.
  await writeMeta(
    db,
    STORES_META_KEY,
    JSON.stringify(
      bundle.stores ?? [{ id: bundle.store.id, name: bundle.store.name, kind: bundle.store.kind }],
    ),
  );

  // The tenant's idle-lock timeout (api/02-auth §6.4) rides every bundle exactly as the display
  // names do, and lands here for the same reason: it is server-owned, re-delivered on refresh, and
  // the DEVICE has to hold the current value for `SessionManager` to lock on it. Persisted at APPLY
  // time — not only at enrollment — so a `PATCH /v1/tenant/settings` that tightens 300 s to 60 s
  // takes effect on the next pull, and so a device enrolled today does not sit on the default until
  // its first refresh. Clamped on the way in (see the key's docblock).
  await writeMeta(
    db,
    IDLE_LOCK_SECONDS_META_KEY,
    String(clampIdleLockSeconds(bundle.settings.idleLockSeconds)),
  );

  if (bundle.booksOpenFrom !== undefined) {
    await writeMeta(db, BOOKS_OPEN_FROM_META_KEY, bundle.booksOpenFrom);
  }

  // Whose own device this is: the switcher offers only them, and nobody else's PIN is kept here.
  if (bundle.personalUserId === undefined || bundle.personalUserId === null) {
    if ((await readMeta(db, PERSONAL_USER_META_KEY)) !== null) {
      await deleteMeta(db, PERSONAL_USER_META_KEY);
    }
  } else {
    await writeMeta(db, PERSONAL_USER_META_KEY, bundle.personalUserId);
  }
  if (bundle.pinHolders === undefined) {
    if ((await readMeta(db, PIN_HOLDERS_META_KEY)) !== null) {
      await deleteMeta(db, PIN_HOLDERS_META_KEY);
    }
  } else {
    await writeMeta(db, PIN_HOLDERS_META_KEY, JSON.stringify(bundle.pinHolders));
  }

  await writeMeta(
    db,
    STAFF_WHEREABOUTS_META_KEY,
    JSON.stringify(
      Object.fromEntries(
        bundle.users
          .filter(
            ({ away, excused, elsewhereUntil }) =>
              away !== undefined || excused !== undefined || elsewhereUntil !== undefined,
          )
          .map(({ id, away, excused, elsewhereUntil }) => [id, { away, excused, elsewhereUntil }]),
      ),
    ),
  );

  await writeMeta(
    db,
    STAFF_OTHER_STORES_META_KEY,
    JSON.stringify(
      Object.fromEntries(
        bundle.users.flatMap(({ id, alsoAt = [] }) => (alsoAt.length === 0 ? [] : [[id, alsoAt]])),
      ),
    ),
  );

  await replaceUsersDirectory(
    db,
    bundle.users.map((u) => ({
      id: u.id,
      name: u.name,
      photoMediaId: u.photoMediaId,
      status: u.status,
    })),
  );

  await replaceRolesDirectory(
    db,
    bundle.rolesSnapshot.map((r) => ({
      id: r.id,
      name: r.name,
      scopeType: r.scopeType,
      isSystemDefault: r.isSystemDefault,
      permissionIds: r.permissionIds,
      limits: r.limits ?? null,
    })),
  );

  const grants: DirectoryGrantRow[] = bundle.users.flatMap((u) =>
    u.grants.map((g) => ({ userId: u.id, roleId: g.roleId, storeId: g.storeId })),
  );
  await replaceUserRolesDirectory(db, grants);

  await applyVerifiers(db, received);
}

/**
 * Merge the bundle's verifiers into `user_pin_verifiers` (§5.3), and delete every verifier the
 * bundle does not carry — a deactivated user (`pinVerifier: null`) or one unassigned from the store
 * (absent from `bundle.users`) loses their local verifier (§5.2).
 *
 * One exception: an ACTIVE user whose server row is still empty but who made a first PIN on THIS
 * phone keeps it. That PIN has not reached the server yet (its upload waits for the next contact);
 * deleting it would leave the person with no PIN anywhere.
 *
 * A newer PIN made here stands over the server's: this bundle may have been read before it arrived.
 * One the server refused is gone from here already (pin-flows.ts `drainPendingVerifiers`).
 *
 * And once the server has a PIN for the owner who enrolled this phone, their right to make their own
 * first PIN here ends (`FIRST_PIN_USER_META_KEY`), so it cannot outlive its purpose.
 */
async function applyVerifiers<DB>(db: Kysely<DB>, bundle: DeviceBundle): Promise<void> {
  const keep = new Set<string>();
  const thisDevice = await readMeta(db, DEVICE_ID_META_KEY);
  const firstPinUser = await readMeta(db, FIRST_PIN_USER_META_KEY);
  const personal = bundle.personalUserId ?? null;
  for (const user of bundle.users) {
    // On someone's own device nobody else signs in, so nobody else's PIN stays: not even one an
    // owner just made here for a colleague in Settings.
    if (personal !== null && user.id !== personal) continue;
    if (user.pinVerifier === null) {
      if (user.status === 'active' && thisDevice !== null) {
        const local = await readVerifier(db, user.id);
        if (local !== null && local.asOf.deviceId === thisDevice) keep.add(user.id);
      }
      continue;
    }
    if (user.id === firstPinUser) await deleteMeta(db, FIRST_PIN_USER_META_KEY);
    assertVerifierInBounds(user.pinVerifier); // SEC-AUTH-01 — re-check on the device, defence in depth
    const existing = await readVerifier(db, user.id);
    const winner = chooseEffectiveVerifier(existing, user.pinVerifier);
    if (winner !== null) {
      await writeVerifier(db, user.id, winner);
      keep.add(user.id);
      // The server's PIN is as new as any made here: nothing is left to send for this person.
      if (compareVerifierAsOf(winner, user.pinVerifier) === 0)
        await deletePendingVerifiers(db, user.id);
    }
  }
  // Every verifier NOT in `keep` is stale directory data — the user was deactivated, lost their
  // verifier, or left the store. Delete it (verifier minimization, §5.1/§5.2).
  for (const userId of await verifierUserIds(db)) {
    if (!keep.has(userId)) await deleteVerifier(db, userId);
  }
}
