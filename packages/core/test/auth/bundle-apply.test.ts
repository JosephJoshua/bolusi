// Persisting the bundle into the client directory (api/02-auth §5.2) — the four directory tables,
// the greatest-`asOf` verifier merge (§5.3), and verifier minimization on deactivation/unassignment
// (§5.1/§5.2). Runs against a real better-sqlite3 client DB behind the real dialect + migrations.
import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';

import { createClientDialect, type ClientDatabase, type DbDriver } from '@bolusi/db-client';
import { noblePort } from '@bolusi/test-support';

import {
  applyBundle,
  buildPinVerifier,
  enqueuePendingVerifier,
  hasPendingVerifier,
  readStores,
  readStoreKind,
  STORE_ID_META_KEY,
  FLOOR_KDF_PARAMS,
  readIdleLockSeconds,
  readMeta,
  readVerifier,
  VerifierBoundsError,
  writeMeta,
  writeVerifier,
  DEVICE_ID_META_KEY,
  FIRST_PIN_USER_META_KEY,
  PERSONAL_USER_META_KEY,
  PIN_HOLDERS_META_KEY,
  listSignInUsers,
  readStaffDirectory,
  type BundleUser,
  type CanonicalRef,
  type DeviceBundle,
  type PinVerifier,
} from '../../src/index.js';
import { openMigratedDriver } from '@bolusi/sqlite-test-driver';

const REAL_DEVICE = 'a1111111-1111-7111-8111-111111111111';
const NIL = '00000000-0000-0000-0000-000000000000';

function encode(pin: string): Uint8Array {
  const out = new Uint8Array(pin.length);
  for (let i = 0; i < pin.length; i += 1) out[i] = pin.charCodeAt(i);
  return out;
}

async function verifier(pin: string, asOf: CanonicalRef): Promise<PinVerifier> {
  return buildPinVerifier(
    noblePort,
    encode(pin),
    FLOOR_KDF_PARAMS,
    noblePort.randomBytes(16),
    asOf,
  );
}

function bundle(users: BundleUser[], over: Partial<DeviceBundle> = {}): DeviceBundle {
  return {
    tenant: { id: 'tenant-1', name: 'T' },
    store: { id: 'store-1', name: 'S' },
    settings: { idleLockSeconds: 300 },
    users,
    rolesSnapshot: [
      {
        id: 'role-main',
        name: 'main_owner',
        scopeType: 'tenant',
        isSystemDefault: true,
        permissionIds: ['auth.pin_change'],
      },
    ],
    permissionsSnapshot: [],
    ...over,
  };
}

let driver: DbDriver | null = null;
let db: Kysely<ClientDatabase> | null = null;

async function open(): Promise<Kysely<ClientDatabase>> {
  driver = await openMigratedDriver();
  db = new Kysely<ClientDatabase>({
    dialect: createClientDialect(driver),
    plugins: [new CamelCasePlugin({ underscoreBetweenUppercaseLetters: true })],
  });
  return db;
}

afterEach(async () => {
  await db?.destroy();
  await driver?.close();
  db = null;
  driver = null;
});

async function count(k: Kysely<ClientDatabase>, table: string): Promise<number> {
  const rows = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql.ref(table)}`.execute(k);
  return Number(rows.rows[0]?.n ?? 0);
}

describe('applyBundle — the four directory tables (api/02-auth §5.2)', () => {
  it('writes users, roles, grants, verifiers, and the tenant into meta_kv', async () => {
    const k = await open();
    const users: BundleUser[] = [
      {
        id: 'u-owner',
        name: 'Ocep',
        photoMediaId: null,
        status: 'active',
        grants: [{ roleId: 'role-main', storeId: null }],
        pinVerifier: await verifier('111111', { timestamp: 1000, deviceId: NIL, seq: 0 }),
      },
      {
        id: 'u-staff',
        name: 'Budi',
        photoMediaId: null,
        status: 'active',
        grants: [{ roleId: 'role-main', storeId: 'store-1' }],
        pinVerifier: null,
      },
    ];
    await applyBundle(k, bundle(users));

    expect(await count(k, 'users_directory')).toBe(2);
    expect(await count(k, 'roles_directory')).toBe(1);
    expect(await count(k, 'user_roles_directory')).toBe(2);
    // Only the user WITH a verifier gets a row (u-staff has none).
    expect(await count(k, 'user_pin_verifiers')).toBe(1);
    const tenant = await sql<{
      value: string;
    }>`SELECT value FROM meta_kv WHERE key = 'tenantId'`.execute(k);
    expect(tenant.rows[0]?.value).toBe('tenant-1');
    expect(await readVerifier(k, 'u-owner')).not.toBeNull();
  });

  it('persists the store/tenant display names into meta_kv, refreshing them on a rename (task 109)', async () => {
    const k = await open();
    // First bundle: the store + tenant names as enrolled. The wire keys are asserted LITERALLY
    // ('auth.storeName'/'auth.tenantName') so a write to a WRONG key can't hide behind the same
    // constant the production write uses — this pins the exact key the mobile reader reads (T-15).
    await applyBundle(
      k,
      bundle([], {
        store: { id: 'store-1', name: 'Toko Lama' },
        tenant: { id: 'tenant-1', name: 'PT Lama' },
      }),
    );
    expect(await readMeta(k, 'auth.storeName')).toBe('Toko Lama');
    expect(await readMeta(k, 'auth.tenantName')).toBe('PT Lama');

    // The store + tenant are RENAMED server-side (same ids); the next pull bundle carries the NEW
    // names. Persisting them in applyBundle is what keeps the on-device names fresh across a rename.
    await applyBundle(
      k,
      bundle([], {
        store: { id: 'store-1', name: 'Toko Baru' },
        tenant: { id: 'tenant-1', name: 'PT Baru' },
      }),
    );
    expect(await readMeta(k, 'auth.storeName')).toBe('Toko Baru');
    expect(await readMeta(k, 'auth.tenantName')).toBe('PT Baru');
  });

  it('keeps the business’s stores by name, or only this store from a server that sends none', async () => {
    const k = await open();
    await applyBundle(k, bundle([], { store: { id: 'store-1', name: 'Toko Jayapura' } }));
    expect(await readStores(k)).toEqual([{ id: 'store-1', name: 'Toko Jayapura' }]);

    const stores = [
      { id: 'store-1', name: 'Toko Jayapura' },
      { id: 'store-2', name: 'Toko Sorong' },
    ];
    await applyBundle(k, { ...bundle([], { store: stores[0]! }), stores });
    expect(await readStores(k)).toEqual(stores);
  });

  it('knows what its own store is: a shop until a bundle says it is a Gudang', async () => {
    const k = await open();
    await writeMeta(k, STORE_ID_META_KEY, 'store-2');
    expect(await readStoreKind(k)).toBe('store');

    const stores = [
      { id: 'store-1', name: 'Toko Jayapura', kind: 'store' as const },
      { id: 'store-2', name: 'Gudang Jakarta', kind: 'warehouse_only' as const },
    ];
    await applyBundle(k, { ...bundle([], { store: stores[1]! }), stores });
    expect(await readStoreKind(k)).toBe('warehouse_only');
  });

  it('persists the tenant`s idleLockSeconds into meta_kv, clamped, refreshing it on a change (§6.4)', async () => {
    const k = await open();
    // The wire key is asserted LITERALLY for the same reason the display names are: it pins the
    // exact key `readIdleLockSeconds` — and therefore `SessionManager` — will look for, so a write
    // to the wrong key cannot hide behind the constant both sides share (T-15).
    await applyBundle(k, bundle([], { settings: { idleLockSeconds: 900 } }));
    expect(await readMeta(k, 'auth.idleLockSeconds')).toBe('900');
    expect(await readIdleLockSeconds(k)).toBe(900);

    // The tenant TIGHTENS the timeout (PATCH /v1/tenant/settings). The next pull's bundle carries
    // it, and persisting on every apply is what makes the change reach the device's session rather
    // than only its database.
    await applyBundle(k, bundle([], { settings: { idleLockSeconds: 60 } }));
    expect(await readIdleLockSeconds(k)).toBe(60);

    // A hostile / buggy value that crossed the network is clamped ON THE DEVICE too: the server
    // clamps at the write, this clamps at the read, and neither re-decides the range. Without the
    // device-side clamp an `idleLockSeconds: 86400` bundle would keep a shared shop-counter terminal
    // unlocked all day, which is the control being silently disabled by data.
    await applyBundle(k, bundle([], { settings: { idleLockSeconds: 86_400 } }));
    expect(await readIdleLockSeconds(k)).toBe(3600);
    await applyBundle(k, bundle([], { settings: { idleLockSeconds: 1 } }));
    expect(await readIdleLockSeconds(k)).toBe(60);
  });

  it('a device with no bundle applied yet still locks — the §6.4 default, never "no lock"', async () => {
    const k = await open();
    // Absent key ⇒ 300 s, not 0 and not a throw. A fresh device must not be lock-less while it waits
    // for its first refresh; "no configured value" is not "no idle lock".
    expect(await readMeta(k, 'auth.idleLockSeconds')).toBeNull();
    expect(await readIdleLockSeconds(k)).toBe(300);
  });

  it('re-applying is idempotent — the tables do not accumulate', async () => {
    const k = await open();
    const users: BundleUser[] = [
      {
        id: 'u-owner',
        name: 'Ocep',
        photoMediaId: null,
        status: 'active',
        grants: [{ roleId: 'role-main', storeId: null }],
        pinVerifier: null,
      },
    ];
    await applyBundle(k, bundle(users));
    await applyBundle(k, bundle(users));
    expect(await count(k, 'users_directory')).toBe(1);
    expect(await count(k, 'user_roles_directory')).toBe(1);
  });

  it('TASK 161 — a malformed bundle is rejected at the parse boundary; NOTHING is written (fail closed)', async () => {
    const k = await open();
    // (a) over-long store.name — the injection this gate exists for. Rejected before the first write,
    // rather than the 100k string landing verbatim in meta_kv (the reproduced gap).
    const huge = 'X'.repeat(100_000);
    await expect(
      applyBundle(k, bundle([], { store: { id: 'store-1', name: huge } })),
    ).rejects.toThrow();
    // (b) a wrong-shaped tenant (missing `name`) — before task 161 this threw a deep NOT NULL
    // mid-apply, AFTER tenantId/storeName were already written; now it fails at the parse boundary.
    // The cast is the point: the malformed shape is what a hostile/buggy server puts on the wire, and
    // the compiler cannot see it at runtime.
    await expect(
      applyBundle(
        k,
        bundle([], { tenant: { id: 'tenant-1' } as unknown as DeviceBundle['tenant'] }),
      ),
    ).rejects.toThrow();
    // Fail closed: neither rejected apply wrote a single directory row or meta key.
    expect(await count(k, 'users_directory')).toBe(0);
    expect(await count(k, 'roles_directory')).toBe(0);
    expect(await count(k, 'user_roles_directory')).toBe(0);
    expect(await readMeta(k, 'auth.storeName')).toBeNull();
    expect(await readMeta(k, 'auth.tenantName')).toBeNull();
    const tenantId = await sql<{
      value: string;
    }>`SELECT value FROM meta_kv WHERE key = 'tenantId'`.execute(k);
    expect(tenantId.rows.length).toBe(0);
  });
});

describe('applyBundle — §5.3 merge & §5.2 minimization', () => {
  it('a newer LOCAL verifier survives a staler bundle refresh (greatest-asOf)', async () => {
    const k = await open();
    const stale = await verifier('111111', { timestamp: 1000, deviceId: NIL, seq: 0 });
    await applyBundle(k, bundle([mkUser('u-owner', stale)]));

    // A local PIN change writes a NEWER verifier (real device, later position).
    const localNewer = await verifier('222222', { timestamp: 5000, deviceId: REAL_DEVICE, seq: 7 });
    await writeVerifier(k, 'u-owner', localNewer);

    // A bundle refresh still carrying the STALE verifier must not clobber the local newer one.
    await applyBundle(k, bundle([mkUser('u-owner', stale)]));
    const effective = await readVerifier(k, 'u-owner');
    expect(effective?.asOf).toEqual(localNewer.asOf);
    expect(effective?.hashB64).toBe(localNewer.hashB64);
  });

  it('a NEWER bundle verifier wins over an older local row', async () => {
    const k = await open();
    await writeVerifier(
      k,
      'u-owner',
      await verifier('111111', { timestamp: 1000, deviceId: REAL_DEVICE, seq: 1 }),
    );
    const bundleNewer = await verifier('222222', {
      timestamp: 9000,
      deviceId: REAL_DEVICE,
      seq: 2,
    });
    await applyBundle(k, bundle([mkUser('u-owner', bundleNewer)]));
    expect((await readVerifier(k, 'u-owner'))?.asOf).toEqual(bundleNewer.asOf);
  });

  it('a PIN change made here stops waiting once the server has a PIN at least as new', async () => {
    const k = await open();
    const made = await verifier('222222', { timestamp: 5000, deviceId: REAL_DEVICE, seq: 7 });
    await writeMeta(k, DEVICE_ID_META_KEY, REAL_DEVICE);
    await writeVerifier(k, 'u-owner', made);
    await enqueuePendingVerifier(k, {
      userId: 'u-owner',
      actorUserId: 'u-owner',
      verifierRef: 'ref-1',
      verifier: made,
    });
    const older = await verifier('111111', { timestamp: 1000, deviceId: NIL, seq: 0 });
    await applyBundle(k, bundle([mkUser('u-owner', older)]));
    expect(await hasPendingVerifier(k, 'u-owner')).toBe(true);
    expect((await readVerifier(k, 'u-owner'))?.hashB64).toBe(made.hashB64);

    // An owner reset it from another device meanwhile: this one would never be taken any more.
    const reset = await verifier('333333', { timestamp: 9000, deviceId: NIL, seq: 0 });
    await applyBundle(k, bundle([mkUser('u-owner', reset)]));
    expect(await hasPendingVerifier(k, 'u-owner')).toBe(false);
  });

  it('a PIN made here that the server answered without taking gives way to the server’s', async () => {
    const k = await open();
    await writeMeta(k, DEVICE_ID_META_KEY, REAL_DEVICE);
    // Newer than the server's, and nothing waits to be sent: the server refused it.
    await writeVerifier(
      k,
      'u-owner',
      await verifier('222222', { timestamp: 5000, deviceId: REAL_DEVICE, seq: 7 }),
    );
    const servers = await verifier('111111', { timestamp: 1000, deviceId: NIL, seq: 0 });
    await applyBundle(k, bundle([mkUser('u-owner', servers)]));
    expect((await readVerifier(k, 'u-owner'))?.hashB64).toBe(servers.hashB64);
  });

  it('a deactivated user (pinVerifier null) loses their verifier row', async () => {
    const k = await open();
    await applyBundle(
      k,
      bundle([
        mkUser('u-owner', await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 })),
      ]),
    );
    expect(await readVerifier(k, 'u-owner')).not.toBeNull();
    // Refresh: same user, now deactivated with no verifier.
    await applyBundle(
      k,
      bundle([
        {
          id: 'u-owner',
          name: 'Ocep',
          photoMediaId: null,
          status: 'deactivated',
          grants: [],
          pinVerifier: null,
        },
      ]),
    );
    expect(await readVerifier(k, 'u-owner')).toBeNull();
    const status = await sql<{
      status: string;
    }>`SELECT status FROM users_directory WHERE id = 'u-owner'`.execute(k);
    expect(status.rows[0]?.status).toBe('deactivated');
  });

  it('a first PIN made on THIS phone survives a bundle that does not have it yet', async () => {
    // The owner made their first PIN here; its upload has not reached the server, so the next
    // bundle still says `pinVerifier: null`. Deleting it would leave them with no PIN anywhere.
    const k = await open();
    await writeMeta(k, DEVICE_ID_META_KEY, REAL_DEVICE);
    const mine = await verifier('111111', { timestamp: 5000, deviceId: REAL_DEVICE, seq: 3 });
    await writeVerifier(k, 'u-owner', mine);
    await applyBundle(k, bundle([mkUser('u-owner', null)]));
    expect((await readVerifier(k, 'u-owner'))?.hashB64).toBe(mine.hashB64);
  });

  it('CONTROL: a verifier from ANOTHER device is still dropped when the server row is empty', async () => {
    const k = await open();
    await writeMeta(k, DEVICE_ID_META_KEY, REAL_DEVICE);
    await writeVerifier(
      k,
      'u-owner',
      await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 }),
    );
    await applyBundle(k, bundle([mkUser('u-owner', null)]));
    expect(await readVerifier(k, 'u-owner')).toBeNull();
  });

  it('the enrolling owner’s right to make their own first PIN ends once the server has one', async () => {
    const k = await open();
    await writeMeta(k, FIRST_PIN_USER_META_KEY, 'u-owner');
    await applyBundle(k, bundle([mkUser('u-owner', null)]));
    expect(await readMeta(k, FIRST_PIN_USER_META_KEY)).toBe('u-owner');
    const server = await verifier('222222', { timestamp: 9000, deviceId: NIL, seq: 0 });
    await applyBundle(k, bundle([mkUser('u-owner', server)]));
    expect(await readMeta(k, FIRST_PIN_USER_META_KEY)).toBeNull();
  });

  it('on someone’s own phone only their PIN is kept, even one made here for a colleague', async () => {
    const k = await open();
    await writeMeta(k, DEVICE_ID_META_KEY, REAL_DEVICE);
    // An owner made a colleague's PIN in Settings on this phone; it is not on the server yet.
    await writeVerifier(
      k,
      'u-staff',
      await verifier('333333', { timestamp: 5000, deviceId: REAL_DEVICE, seq: 4 }),
    );
    const server = await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 });
    await applyBundle(
      k,
      bundle([mkUser('u-owner', server), mkUser('u-staff', null)], { personalUserId: 'u-owner' }),
    );
    expect(await readMeta(k, PERSONAL_USER_META_KEY)).toBe('u-owner');
    expect(await readVerifier(k, 'u-owner')).not.toBeNull();
    expect(await readVerifier(k, 'u-staff')).toBeNull();
    // The colleague is still in the directory: their name shows in history.
    expect(await count(k, 'users_directory')).toBe(2);
  });

  it('a personal phone’s staff list knows who has a PIN without holding it; a shared bundle forgets', async () => {
    const k = await open();
    const server = await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 });
    const users = [mkUser('u-owner', server), mkUser('u-staff', null), mkUser('u-new', null)];
    await applyBundle(k, {
      ...bundle(users, { personalUserId: 'u-owner' }),
      pinHolders: ['u-owner', 'u-staff'],
    });
    expect(await readVerifier(k, 'u-staff')).toBeNull();
    const pins = async (): Promise<Record<string, boolean>> =>
      Object.fromEntries((await readStaffDirectory(k)).members.map((m) => [m.id, m.hasPin]));
    expect(await pins()).toEqual({ 'u-owner': true, 'u-staff': true, 'u-new': false });
    await applyBundle(k, bundle(users));
    expect(await readMeta(k, PIN_HOLDERS_META_KEY)).toBeNull();
  });

  it('someone’s own phone offers only them at sign-in; a shared one offers everyone', async () => {
    const k = await open();
    const users = [mkUser('u-owner', null), mkUser('u-staff', null)];
    await applyBundle(k, bundle(users, { personalUserId: 'u-staff' }));
    expect((await listSignInUsers(k)).map((user) => user.id)).toEqual(['u-staff']);
    await applyBundle(k, bundle(users));
    expect((await listSignInUsers(k)).map((user) => user.id).sort()).toEqual([
      'u-owner',
      'u-staff',
    ]);
  });

  it('a shared phone’s bundle clears any person', async () => {
    const k = await open();
    await writeMeta(k, PERSONAL_USER_META_KEY, 'u-owner');
    await applyBundle(k, bundle([mkUser('u-owner', null)]));
    expect(await readMeta(k, PERSONAL_USER_META_KEY)).toBeNull();
  });

  it('a user unassigned from the store (absent from the bundle) loses their verifier row', async () => {
    const k = await open();
    await applyBundle(
      k,
      bundle([
        mkUser('u-owner', await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 })),
        mkUser('u-gone', await verifier('222222', { timestamp: 1, deviceId: NIL, seq: 0 })),
      ]),
    );
    expect(await count(k, 'user_pin_verifiers')).toBe(2);
    // u-gone left the store — absent from the refreshed bundle.
    await applyBundle(
      k,
      bundle([
        mkUser('u-owner', await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 })),
      ]),
    );
    expect(await readVerifier(k, 'u-gone')).toBeNull();
    expect(await readVerifier(k, 'u-owner')).not.toBeNull();
  });

  it('SEC-AUTH-01 — a hostile bundle verifier (m=1 GiB) is rejected on the device', async () => {
    const k = await open();
    const hostile: PinVerifier = {
      ...(await verifier('111111', { timestamp: 1, deviceId: NIL, seq: 0 })),
      mKiB: 1_048_576,
    };
    await expect(applyBundle(k, bundle([mkUser('u-owner', hostile)]))).rejects.toThrow(
      VerifierBoundsError,
    );
  });
});

function mkUser(id: string, pinVerifier: PinVerifier | null): BundleUser {
  return {
    id,
    name: id,
    photoMediaId: null,
    status: 'active',
    grants: [{ roleId: 'role-main', storeId: null }],
    pinVerifier,
  };
}
