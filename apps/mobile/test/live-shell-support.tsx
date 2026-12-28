/**
 * Fixture for the composed-app test (task 119) — boots the REAL data layer, seeds a REAL enrolled
 * device with a REAL directory and a REAL argon2id PIN verifier, and mounts the REAL `Root`.
 *
 * Lives under `test/` because it imports better-sqlite3 (test-only, 08 §2.5) and the render harness.
 * It builds no auth logic and no runtime of its own: it seeds ROWS through core's own writers
 * (`replaceUsersDirectory`, `writeVerifier`, `writeMeta`) and appends the genesis through the REAL
 * command runtime, so what the app reads back at boot is what production would have written.
 */
import {
  applyBundle,
  buildPinVerifier,
  createUuidV7Generator,
  IDLE_LOCK_DEFAULT_SECONDS,
  PIN_HARD_LOCK_THRESHOLD,
  readPinAttempt,
  writeMeta,
  writePinAttempt,
  DEVICE_ID_META_KEY,
  STORE_ID_META_KEY,
  type CancelTimer,
  type ClockPort,
  type DeviceBundle,
  type PermissionEvaluator,
  type TimerPort,
} from '@bolusi/core';
import { closeClientDb } from '@bolusi/db-client';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import {
  mulberry32,
  noblePort,
  randomBytes as prngBytes,
  nodeColumnAead,
} from '@bolusi/test-support';
import type { SignedOperation, StoreKind } from '@bolusi/schemas';
import { act } from 'react';

import { bootstrap, type Bootstrapped } from '@bolusi/device/bootstrap/bootstrap';
import { createAppRuntime, type AppRuntime } from '@bolusi/device/bootstrap/runtime';
import { createSessionNotesRuntime, notesMediaSeamsFor } from '@bolusi/device/bootstrap/notes';
import { createAppSession, type AppSessionController } from '@bolusi/device/bootstrap/session';
import { Root, type RootProps } from '../src/bootstrap/Root.js';
import type { AppEnrollment } from '@bolusi/device/bootstrap/enrollment';
import type { AppStatePort, AppStatus } from '@bolusi/device/bootstrap/triggers';
import { openBetterSqlite3Driver } from './better-sqlite3-driver.js';
import { render, fire, waitUntil, type RenderResult } from '../../../packages/ui/test/render.js';
import { ensureNotesCatalog } from './notes-support.js';
import { memorySecretItem } from '@bolusi/device/ports/secret-keystores';

export { closeClientDb, buildPinVerifier, NOTES_PERMISSIONS };

/**
 * The repair work of the counter: everything but the owners' decisions (a discount, a cancel, a
 * down payment fixed), whose holders open on Perlu dicek instead of Servisan.
 */
export const COUNTER_REPAIR_PERMISSIONS: readonly string[] = Object.values(
  REPAIR_PERMISSION,
).filter(
  (id) =>
    id !== REPAIR_PERMISSION.discount &&
    id !== REPAIR_PERMISSION.cancel &&
    id !== REPAIR_PERMISSION.correctDownPayment,
);
export type { Bootstrapped };

/** The PIN the seeded verifier is built from. Six digits (api/02-auth §6.1). */
export const TEST_PIN = '482913';

/** The note a *foreign device* created, delivered through the pull path. */
export const NOTE_FROM_ANOTHER_DEVICE = '01920000-0000-7000-8000-0000000119a1';

const FIXED_NOW = 1_726_000_000_000;
const ROLE_ID = 'role-notes-live';

/** A CSPRNG stand-in that never repeats (bootstrap.test.ts's own rule — T-13). */
let nonce = 0;
const fakeCrypto = {
  ...noblePort,
  randomBytes: (length: number) => {
    nonce += 1;
    return Uint8Array.from({ length }, (_, i) => (i * 7 + nonce * 31 + 3) & 0xff);
  },
};

export interface Fixture {
  /** The booted app. REPLACED by `mountRoot`'s re-boot — read it after mounting, never before. */
  app: Bootstrapped;
  readonly location: string;
  readonly tenantId: string;
  readonly storeId: string;
  readonly deviceId: string;
  readonly userId: string;
  close(): Promise<void>;
}

export function bootAt(location: string): Promise<Bootstrapped> {
  return bootstrap({
    driverFactory: openBetterSqlite3Driver,
    keyStore: {
      ensureDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)),
      getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)),
    } as unknown as Parameters<typeof bootstrap>[0]['keyStore'],
    aead: nodeColumnAead,
    crypto: fakeCrypto as unknown as Parameters<typeof bootstrap>[0]['crypto'],
    clock: { now: () => FIXED_NOW },
    heldDecisions: memorySecretItem(),
    databaseLocation: location,
  });
}

/**
 * ONE id stream and ONE device key for the whole fixture, module-scoped on purpose.
 *
 * `runtimeFor` is called TWICE per test — once to append the genesis, once after the re-boot — and a
 * per-call PRNG would restart both streams. The second runtime would then mint the SAME op ids the
 * genesis already used, so the first session op would collide on the `operations` primary key and
 * the unlock would fail for a reason that has nothing to do with the code under test. A real device
 * has one monotonic id source and one persistent signing key across restarts; this mirrors that.
 */
const idPrng = mulberry32(119);
const sessionIdPrng = mulberry32(7);
const DEVICE_KEYPAIR = noblePort.ed25519Keygen(new Uint8Array(32).fill(9));
let opClock = FIXED_NOW;

/** Build the app runtime over a booted app, with every port a Node-safe real implementation. */
export function runtimeFor(app: Bootstrapped): AppRuntime {
  return createAppRuntime(app, {
    crypto: noblePort,
    clock: { now: () => (opClock += 1) },
    idSource: createUuidV7Generator({
      now: () => opClock,
      randomBytes: (n) => prngBytes(idPrng, n),
    }),
    location: { getBestFix: () => null },
    signingKey: { getSigningKey: () => DEVICE_KEYPAIR.secretKey },
  });
}

const mountedRoots = new Set<() => void>();

/** Boot a fresh app over a FILE database (so the seed survives the re-boot `mountRoot` performs). */
export async function bootFixture(): Promise<Fixture> {
  const location = `${process.env['TMPDIR'] ?? '/tmp'}/bolusi-live-shell-${String(Date.now())}-${String(
    Math.floor(Math.random() * 1e6),
  )}.db`;
  const app = await bootAt(location);
  const fixture: Fixture = {
    app,
    location,
    tenantId: '01920000-0000-7000-8000-0000000119a0',
    storeId: '01920000-0000-7000-8000-0000000119b0',
    deviceId: '01920000-0000-7000-8000-0000000119c0',
    userId: '01920000-0000-7000-8000-0000000119d0',
    close: async () => {
      // An app left mounted would still answer back for the next test's.
      for (const unmount of [...mountedRoots]) unmount();
      await closeClientDb();
    },
  };
  return fixture;
}

/**
 * Make the device ENROLLED, the way enrollment does: persist `deviceId`/`storeId`/tenant to
 * `meta_kv` (task 88) and append the genesis `auth.device_enrolled` op through the REAL command
 * runtime (05 §9.5 — a device cannot command before its chain starts).
 */
export async function enrolledDevice(fixture: Fixture): Promise<void> {
  const db = fixture.app.db.db;
  await writeMeta(db, DEVICE_ID_META_KEY, fixture.deviceId);
  await writeMeta(db, STORE_ID_META_KEY, fixture.storeId);
  await writeMeta(db, 'tenantId', fixture.tenantId);

  const commands = runtimeFor(fixture.app).runtimeFor({
    tenantId: fixture.tenantId,
    storeId: fixture.storeId,
    deviceId: fixture.deviceId,
  });
  await commands.emitRuntimeOp({
    type: 'auth.device_enrolled',
    entityType: 'device',
    entityId: fixture.deviceId,
    payload: { enrolledDeviceId: fixture.deviceId },
    userId: fixture.userId,
  });
}

/**
 * The three seed helpers below all write a device bundle THROUGH `applyBundle` — the exact writer a real
 * device's enroll response and every bundle refresh use (api/02-auth §5.2/§5.3), so what the app reads
 * back at boot is what production would have written. Writing the rows by hand (the pre-task-133 way)
 * could not carry `settings.idleLockSeconds`, which only reaches a device because `applyBundle` persists
 * it (task 133's second defect — the tenant's lock setting stopped at the server). Verifiers are REAL
 * argon2id derivations of `TEST_PIN` at the §5.3 KDF floor, so `verifyPin` genuinely has to match and a
 * wrong PIN genuinely fails.
 */

/** The §5.3 KDF floor — `assertVerifierInBounds` rejects anything cheaper; `verifyPin` re-derives with
 *  these same stored params, so the KDF a seed builds is the one a device runs (`outputLength` 32 is the
 *  bounds' required hash size). */
const KDF_FLOOR = { memoryCost: 19456, timeCost: 2, parallelism: 1, outputLength: 32 } as const;

/**
 * The plain notes role's permissions — a hand-mirror of the `staff` role the server actually seeds.
 *
 * SOURCE OF TRUTH: `apps/server/src/identity/permissions.ts` `STAFF_PERMS` (02-permissions §10/§12).
 * This list may not import it — `apps/mobile`'s test graph must not depend on `apps/server` — so the
 * mirror is structural, and it drifted: `platform.set_locale` was missing, which the spec grants to
 * every role (§11). The effect was invisible by construction. Root fires the per-user locale op
 * best-effort and swallows a failure into diagnostics, and vitest surfaces console output only for
 * tests that ALREADY failed — so every live-shell locale tap was denied, silently, in a green suite.
 * Found while fixing task 211; the guard is now the op-log assertion in `live-shell-settings.test.tsx`.
 */
const NOTES_PERMISSIONS: readonly string[] = [
  'notes.read',
  'notes.create',
  'notes.edit',
  'notes.archive',
  'auth.pin_change',
  'platform.set_locale',
];

/** A REAL argon2id verifier of `TEST_PIN`. Distinct `saltBase`/`seq` give genuinely different rows for
 *  the same PIN, so a wrong PIN still fails for each seeded user. */
function verifierFor(
  fixture: Fixture,
  seq: number,
  saltBase: number,
): Promise<Awaited<ReturnType<typeof buildPinVerifier>>> {
  return buildPinVerifier(
    noblePort,
    new TextEncoder().encode(TEST_PIN),
    KDF_FLOOR,
    Uint8Array.from({ length: 16 }, (_, i) => i + saltBase),
    { timestamp: FIXED_NOW, deviceId: fixture.deviceId, seq },
  );
}

/** An `active` directory user holding one role, with a real verifier; a null store grants it business-wide. */
function activeUser(
  id: string,
  name: string,
  roleId: string,
  storeId: string | null,
  pinVerifier: Awaited<ReturnType<typeof buildPinVerifier>>,
): DeviceBundle['users'][number] {
  return {
    id,
    name,
    photoMediaId: null,
    status: 'active',
    grants: [{ roleId, storeId }],
    pinVerifier,
  };
}

/** A store-scoped, non-default role carrying `permissionIds`. */
function storeRole(
  id: string,
  name: string,
  permissionIds: readonly string[],
  scopeType: 'store' | 'tenant' = 'store',
): DeviceBundle['rolesSnapshot'][number] {
  return {
    id,
    name,
    scopeType,
    isSystemDefault: false,
    permissionIds: [...permissionIds],
  };
}

/** Write the tenant/store/settings envelope + `users`/`roles` through `applyBundle` (see the block
 *  comment above). The one place the three seeds share. */
async function seedBundle(
  fixture: Fixture,
  content: { users: DeviceBundle['users']; roles: DeviceBundle['rolesSnapshot'] },
  idleLockSeconds: number,
): Promise<void> {
  const bundle: DeviceBundle = {
    tenant: { id: fixture.tenantId, name: 'Maju Group' },
    store: { id: fixture.storeId, name: 'Servis Ponsel Maju' },
    settings: { idleLockSeconds },
    users: content.users,
    rolesSnapshot: content.roles,
    permissionsSnapshot: [],
  };
  await applyBundle(fixture.app.db.db, bundle);
}

/** Seed a single active `Notes`-role user (`fixture.userId`), signable with `TEST_PIN`. */
export async function seedDirectory(
  fixture: Fixture,
  idleLockSeconds: number = IDLE_LOCK_DEFAULT_SECONDS,
): Promise<void> {
  const verifier = await verifierFor(fixture, 1, 1);
  await seedBundle(
    fixture,
    {
      users: [activeUser(fixture.userId, 'Andi Pratama', ROLE_ID, fixture.storeId, verifier)],
      roles: [storeRole(ROLE_ID, 'Notes', NOTES_PERMISSIONS)],
    },
    idleLockSeconds,
  );
}

/** A SECOND enrolled user on the same device — the incoming user in a switch/lock-unlock test. */
export const SECOND_USER_ID = '01920000-0000-7000-8000-0000000130d1';

/**
 * Seed TWO active users, each with a REAL argon2id verifier of `TEST_PIN` (task 130's Defect-2 test).
 *
 * Both go through `applyBundle` — the exact writer a real enroll response uses — so a switch between
 * them exercises the real directory the switcher reads and the real `verifyPin` for each. Distinct
 * salts + `seq`, so the two verifier rows genuinely differ even though the PIN is the same; a wrong
 * PIN still fails for either.
 */
export async function seedTwoUsers(
  fixture: Fixture,
  idleLockSeconds: number = IDLE_LOCK_DEFAULT_SECONDS,
  permissions: readonly string[] = NOTES_PERMISSIONS,
  /** A business-wide role, for permissions held across every store (category setup). */
  scope: 'store' | 'tenant' = 'store',
): Promise<void> {
  const [verifierA, verifierB] = await Promise.all([
    verifierFor(fixture, 1, 1),
    verifierFor(fixture, 2, 100),
  ]);
  await seedBundle(
    fixture,
    {
      users: [
        activeUser(
          fixture.userId,
          'Andi Pratama',
          ROLE_ID,
          scope === 'tenant' ? null : fixture.storeId,
          verifierA,
        ),
        activeUser(SECOND_USER_ID, 'Budi Santoso', ROLE_ID, fixture.storeId, verifierB),
      ],
      roles: [storeRole(ROLE_ID, 'Notes', permissions, scope)],
    },
    idleLockSeconds,
  );
}

/**
 * Seed `fixture.userId` (signable with `TEST_PIN`) plus `SECOND_USER_ID`, a new colleague the server
 * sent with NO verifier yet: the roster marks them `needsFirstPin` (api/02-auth §6.6).
 */
export async function seedUserWithoutPin(
  fixture: Fixture,
  idleLockSeconds: number = IDLE_LOCK_DEFAULT_SECONDS,
): Promise<void> {
  const verifier = await verifierFor(fixture, 1, 1);
  await seedBundle(
    fixture,
    {
      users: [
        activeUser(fixture.userId, 'Andi Pratama', ROLE_ID, fixture.storeId, verifier),
        {
          ...activeUser(SECOND_USER_ID, 'Maria Wenda', ROLE_ID, fixture.storeId, verifier),
          pinVerifier: null,
        },
      ],
      roles: [storeRole(ROLE_ID, 'Notes', NOTES_PERMISSIONS)],
    },
    idleLockSeconds,
  );
}

const OWNER_ROLE_ID = 'role-owner-live';

/**
 * Seed an OWNER (holds `auth.pin_unlock`) plus a second user who is ALREADY LOCKED OUT on this device
 * — the exact shape the owner-Unlock flow acts on (task 186b; api/02-auth §6.5.1). The owner is
 * `fixture.userId` (signs in with `TEST_PIN`); the target is `SECOND_USER_ID`, whose `pin_attempt_state`
 * row is written at the hard-lock threshold so `derivePinAuthState` reads `locked_out`.
 *
 * Two distinct roles by design (02-permissions §5.4.6): the owner role carries the owner PIN
 * permissions (`auth.pin_unlock` + `auth.user_reset_pin`), the target's plain notes role does NOT — so
 * the `canUnlock`/`canReset` gates are real grants, not a fixture that hands everyone the permission.
 * Both users get a REAL verifier through `applyBundle`, the same writer a real enroll uses. Reused by
 * both the owner-Unlock (186b-1) and owner-Reset (186b-2) live-shell tests.
 */
export async function seedOwnerAndLockedTarget(
  fixture: Fixture,
  idleLockSeconds: number = IDLE_LOCK_DEFAULT_SECONDS,
): Promise<void> {
  const [ownerVerifier, targetVerifier] = await Promise.all([
    verifierFor(fixture, 1, 1),
    verifierFor(fixture, 2, 100),
  ]);
  await seedBundle(
    fixture,
    {
      users: [
        activeUser(fixture.userId, 'Andi Pratama', OWNER_ROLE_ID, fixture.storeId, ownerVerifier),
        activeUser(SECOND_USER_ID, 'Budi Santoso', ROLE_ID, fixture.storeId, targetVerifier),
      ],
      // The owner role carries BOTH owner PIN permissions; the target's plain notes role carries neither.
      roles: [
        storeRole(OWNER_ROLE_ID, 'Owner', [
          ...NOTES_PERMISSIONS,
          'auth.pin_unlock',
          'auth.user_reset_pin',
          'platform.conflict_acknowledge',
        ]),
        storeRole(ROLE_ID, 'Notes', NOTES_PERMISSIONS),
      ],
    },
    idleLockSeconds,
  );

  // Lock the TARGET on this device: a real `pin_attempt_state` row at the hard-lock threshold, so the
  // caller-derived `lockedOut` flag (session.listPinTargets → derivePinAuthState) reads locked and the
  // clear flow's locked precondition is genuinely satisfied (not a no-op that never emits an op).
  await writePinAttempt(fixture.app.db.db, {
    userId: SECOND_USER_ID,
    deviceId: fixture.deviceId,
    consecutiveFailures: PIN_HARD_LOCK_THRESHOLD,
    windowStartedAt: FIXED_NOW,
    notBefore: null,
  });
}

/**
 * A FakeClock for the fixture (testing-guide §3.3) — time moves only when a test moves it.
 *
 * `SessionManager` reads its idle deadline from whatever clock this fixture hands `createAppSession`,
 * so this is what makes the §6.4 transition drivable without sleeping (T-6: a test that sleeps is a
 * bug). The default `mountRoot` clock is still the FIXED one, so tests that do not care are unchanged.
 */
export function advanceableClock(start = FIXED_NOW): ClockPort & { advance(ms: number): void } {
  let now = start;
  return {
    now: () => now,
    advance: (ms) => {
      now += ms;
    },
  };
}

/**
 * A `TimerPort` that fires only when the test says so.
 *
 * Deliberately NOT a real `setTimeout`: the idle ticker re-arms itself, so a real timer would make
 * this suite depend on wall-clock scheduling on a loaded runner — the flake class
 * `apps/mobile/vitest.config.ts` documents at length. `fire()` runs every callback pending AT THE
 * MOMENT OF THE CALL and not the ones they re-arm, so one call is exactly one tick.
 */
export interface ManualTimer extends TimerPort {
  /** Run every currently-pending callback once. Returns how many ran. */
  fire(): number;
  pending(): number;
}

export function manualTimer(): ManualTimer {
  let nextId = 0;
  const scheduled = new Map<number, () => void>();
  return {
    schedule(_delayMs: number, fn: () => void): CancelTimer {
      const id = (nextId += 1);
      scheduled.set(id, fn);
      return () => {
        scheduled.delete(id);
      };
    },
    fire(): number {
      // Snapshot first: every callback re-arms, and iterating the live map would spin forever.
      const due = [...scheduled.entries()];
      for (const [id, fn] of due) {
        scheduled.delete(id);
        fn();
      }
      return due.length;
    },
    pending: () => scheduled.size,
  };
}

/**
 * A `TimerPort` with a VIRTUAL CLOCK — `advance(ms)` fires only what is due by then (task 136).
 *
 * {@link manualTimer} deliberately ignores delays, which is right for the idle ticker (one `fire()`
 * = one tick) and wrong for a DEBOUNCE: a debounce is defined by its window, and a timer that fires
 * everything on demand cannot tell "scheduled 3 s out" from "fired immediately". This one holds a
 * due-time per callback, so a test can assert the sync has NOT run at `APPEND_DEBOUNCE_MS - 1` and
 * HAS at `APPEND_DEBOUNCE_MS` — against the exported constant, never a literal (T-6).
 *
 * Deliberately NOT `vi.useFakeTimers()`: this lane's PIN unlock runs a real argon2id derivation and
 * `waitUntil` polls on real timers, both of which a global fake-timer install would freeze.
 */
export interface VirtualTimer extends TimerPort {
  /** Move virtual time forward and run everything that came due, in due order. */
  advance(ms: number): void;
  pending(): number;
}

export function virtualTimer(): VirtualTimer {
  interface Entry {
    readonly id: number;
    readonly dueAt: number;
    readonly fn: () => void;
  }
  let now = 0;
  let nextId = 0;
  let scheduled: Entry[] = [];
  return {
    schedule(delayMs: number, fn: () => void): CancelTimer {
      const id = (nextId += 1);
      scheduled.push({ id, dueAt: now + delayMs, fn });
      return () => {
        scheduled = scheduled.filter((entry) => entry.id !== id);
      };
    },
    advance(ms: number): void {
      now += ms;
      // Snapshot and remove BEFORE running: the sync triggers re-arm inside their own callback (the
      // 60 s interval does), and iterating the live array would spin forever.
      const due = scheduled.filter((entry) => entry.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt);
      scheduled = scheduled.filter((entry) => entry.dueAt > now);
      for (const entry of due) entry.fn();
    },
    pending: () => scheduled.length,
  };
}

/** An `AppStatePort` the test drives — starts foregrounded, which is what a device in use is. */
export interface FakeAppState extends AppStatePort {
  /** Push a status change to every subscriber (RN's `AppState` change event). */
  set(status: AppStatus): void;
}

export function fakeAppState(initial: AppStatus = 'active'): FakeAppState {
  let status = initial;
  const listeners = new Set<(next: AppStatus) => void>();
  return {
    current: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      status = next;
      for (const listener of listeners) listener(next);
    },
  };
}

/**
 * Re-boot (so `deviceId` is READ from the seeded `meta_kv`, exactly as a real restart would) and
 * mount the LIVE `Root` with the production factories.
 *
 * `createEnrollment` returns a real `AppEnrollment` around a real `AppRuntime`; its transports are
 * never called because the device is already enrolled. `createSession` and `createNotes` are the
 * PRODUCTION functions — this test exercises the same code `index.ts` wires.
 */
export interface MountOptions {
  /** The store's name as this phone reads it now. */
  readonly storeName?: () => string;
  /** What the device's store is; a shop unless a test opens it at a Gudang. */
  readonly storeKind?: StoreKind;
  /**
   * The clock `SessionManager` measures the idle deadline against (api/02-auth §6.4). Defaults to
   * the FIXED one, so every pre-task-133 test behaves exactly as before; an idle-lock test passes an
   * {@link advanceableClock} and moves it.
   */
  readonly clock?: ClockPort;
  /**
   * The idle ticker's `TimerPort`. Defaults to a timer that NEVER fires — a fixture default that
   * fails in the SAFE direction: a test that forgets to drive it sees no lock and reds, rather than
   * a real `setTimeout` leaking past the test and firing over an unmounted tree.
   */
  readonly timer?: TimerPort;
  /** The idle ticker's `AppStatePort`. Defaults to foregrounded. */
  readonly appState?: AppStatePort;
  /**
   * Hand the test the session controller `Root` composed — the PRODUCTION `createAppSession` result,
   * not a substitute, so an assertion on it is an assertion about what the app is running.
   */
  readonly onSessionController?: (controller: AppSessionController) => void;
  /**
   * Override the session factory entirely (default: the PRODUCTION `createAppSession` wrapper below).
   * The session-open-failure test injects one that REJECTS, to prove a session-open throw degrades to
   * the pre-unlock surface + a diagnostic rather than a blank tree + an unhandled rejection.
   */
  readonly createSession?: RootProps['createSession'];
  /**
   * The push-token registration factory (api/04-push §2; task 135). Omitted by default, so tests that
   * do not exercise push behave exactly as before — `Root` skips registration when it is `undefined`.
   * The push composed test passes a fake that records `postToken` calls.
   */
  readonly createPushRegistration?: RootProps['createPushRegistration'];
  /** The notification-tap seam (api/04-push §4/§6; task 135). Omitted by default (no listener). */
  readonly pushRouter?: RootProps['pushRouter'];
  /** The notification permission seam; default undefined (never asks). */
  readonly notificationPermission?: RootProps['notificationPermission'];
  readonly cameraPermission?: RootProps['cameraPermission'];
  /**
   * The enrollment factory (api/02-auth §4; task 92). Omitted by default, so the pre-enrolled tests use
   * the rejecting stub below (the device is already enrolled — the transports are never called). The
   * push ENROLLMENT-leg test (task 135) injects a REAL `createAppEnrollment` over fake transports so
   * `onEnrolled` fires through the real composition and Root's push registration runs.
   */
  readonly createEnrollment?: RootProps['createEnrollment'];
  /** The repair surface factory. Omitted by default, so the shell's home stays the notes list. */
  readonly createRepair?: RootProps['createRepair'];
  /**
   * The sync-client factory (api/01-sync; task 136). Omitted by default — every pre-136 test mounted
   * with NO `createSync` at all, which is precisely why `Root`'s sync wiring was unobservable and how
   * the step-7 no-op shipped. The scheduler test passes a REAL `createSyncClient` over a fake
   * transport and a {@link virtualTimer}, so the debounce is measured rather than assumed.
   */
  readonly createSync?: RootProps['createSync'];
  /**
   * The pin-verifier POST transport (api/02-auth §5.4; task 186a-2). Omitted by default — the drain test
   * passes a fake that records `upload` calls and captures `onBundleChecked` (via `createSync`) to fire
   * it, so the "a change POSTs on next online contact" wiring is observed rather than assumed.
   */
  readonly uploadPinVerifier?: RootProps['uploadPinVerifier'];
  /**
   * The media-client factory (06; task 130). Omitted by default — every pre-130 test mounted with NO
   * `createMedia`, which is precisely why `MediaClient.requestManual()` had zero production callers
   * and nothing noticed: the composed lane never had a media client for `Root` to fail to call.
   */
  readonly createMedia?: RootProps['createMedia'];
  /**
   * The in-app camera's native seams (06 §2.1; task 130). Omitted by default, so the notes attach
   * seam stays the REJECTING `UNWIRED_NOTES_MEDIA.capturePhoto` — the honest pre-130 behaviour — and
   * only the capture test opts in with a fake camera.
   */
  readonly capturePlatform?: RootProps['capturePlatform'];
  /** The signed-in person's staff chat; absent by default, as on a build with no server. */
  readonly createChat?: RootProps['createChat'];
  /** Called each time Root builds the signed-in user's screens, so a test can count rebuilds. */
  readonly onScreensBuilt?: () => void;
}

/** A mounted Root that can be re-rendered with some props replaced, as a parent re-render would. */
export type MountedRoot = RenderResult & {
  readonly rerenderRoot: (props: Partial<RootProps>) => void;
};

export async function mountRoot(
  fixture: Fixture,
  options: MountOptions = {},
): Promise<MountedRoot> {
  ensureNotesCatalog();
  await closeClientDb();
  fixture.app = await bootAt(fixture.location);
  const app = fixture.app;
  const runtime = runtimeFor(app);
  const sessionClock: ClockPort = options.clock ?? { now: () => FIXED_NOW };

  const enrollment: AppEnrollment = {
    controller: {
      login: () => Promise.reject(new Error('login not used by this test')),
      enroll: () => Promise.reject(new Error('enroll not used by this test')),
      heldPhone: () => Promise.resolve(null),
      finish: () => {
        throw new Error('finish not used by this test');
      },
    },
    evaluator: runtime.evaluator as PermissionEvaluator,
    runtime,
    // `runtimeFor` signs with a fake in-memory keypair that is ALWAYS present (no SecureStore read), so
    // a cold reload is a genuine no-op for every existing lane. The cold-start bug lives only where the
    // keystore's cache can be empty at first sign — reproduced by live-shell-cold-start-signing, which
    // injects its own `createEnrollment` bound to a real, cold `SecureStoreKeyStore`.
    loadSigningKey: () => Promise.resolve(),
  };

  const element = (
    <Root
      localeStore={{ read: () => Promise.resolve(null), write: () => Promise.resolve() }}
      readDeviceInfo={() =>
        Promise.resolve({
          deviceId: app.deviceId ?? '',
          deviceName: 'Konter Depan',
          storeName: options.storeName?.() ?? 'Servis Ponsel Maju',
          storeKind: options.storeKind ?? 'store',
          tenantName: 'Maju Group',
          platform: 'android',
          appVersion: '0.0.0-test',
        })
      }
      boot={() => Promise.resolve(app)}
      // Real when the enroll-leg test injects one (task 135), else the rejecting stub (device already
      // enrolled, transports never called) — every pre-enrolled test is unchanged.
      createEnrollment={options.createEnrollment ?? (() => enrollment)}
      // Absent unless a test opts in (task 136), so every other live-shell test mounts exactly as
      // before — no loop, no triggers, no timers left running past the test. Spread rather than
      // passed as `undefined`: `exactOptionalPropertyTypes` distinguishes the two.
      {...(options.createSync === undefined ? {} : { createSync: options.createSync })}
      {...(options.uploadPinVerifier === undefined
        ? {}
        : { uploadPinVerifier: options.uploadPinVerifier })}
      // The idle-lock platform inputs (task 133). Both are REQUIRED props on `Root`, so this fixture
      // cannot silently stop supplying them; the defaults above make every other test's behaviour
      // identical to before (a timer that never fires drives no tick).
      appState={options.appState ?? fakeAppState()}
      timer={options.timer ?? manualTimer()}
      createSession={
        options.createSession ??
        (async (booted, appRuntime) => {
          const controller = await createAppSession({
            app: booted,
            runtime: appRuntime,
            crypto: noblePort,
            clock: sessionClock,
            // Module-scoped like `idPrng`: a remount in the same test must not mint the session ids
            // the previous mount already used, exactly as a restarted device would not.
            idSource: createUuidV7Generator({
              now: () => FIXED_NOW,
              randomBytes: (n) => prngBytes(sessionIdPrng, n),
            }),
          });
          if (controller !== null) options.onSessionController?.(controller);
          return controller;
        })
      }
      // THE PRODUCTION SEAM CHOICE, not a fixture-local one (task 130): `notesMediaSeamsFor` is the
      // same function `index.ts` calls, so what this lane binds into the notes runtime is what a
      // device binds. It was `UNWIRED_NOTES_MEDIA` unconditionally here, which meant the composed
      // lane could not have observed a wired capture even after one existed.
      createNotes={(booted, appRuntime, identity, media, capturePhoto) => {
        options.onScreensBuilt?.();
        return createSessionNotesRuntime({
          app: booted,
          runtime: appRuntime,
          identity,
          media: notesMediaSeamsFor(media, capturePhoto),
        });
      }}
      {...(options.createMedia === undefined ? {} : { createMedia: options.createMedia })}
      createChat={options.createChat}
      {...(options.createRepair === undefined ? {} : { createRepair: options.createRepair })}
      capturePlatform={options.capturePlatform}
      // Push (task 135) — undefined unless a test opts in, so every other live-shell test is unchanged.
      createPushRegistration={options.createPushRegistration}
      pushRouter={options.pushRouter}
      notificationPermission={options.notificationPermission}
      cameraPermission={options.cameraPermission}
    />
  );
  const screen = render(element);
  await settle();
  // The first render's props, so a re-render keeps every other identity, as production now does.
  const props: RootProps = element.props;
  const unmount = (): void => {
    if (mountedRoots.delete(unmount)) screen.unmount();
  };
  mountedRoots.add(unmount);
  return Object.assign(
    { ...screen, unmount },
    {
      rerenderRoot: (replaced: Partial<RootProps>) =>
        screen.rerender(<Root {...props} {...replaced} />),
    },
  );
}

/** Flush the microtask queue inside `act` so effects and queries settle before an assertion. */
export async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

/** Answer "Nanti saja" to the offer of Latihan, which back would close first. */
export async function declinePractice(screen: RenderResult): Promise<void> {
  const later = screen.query('repair.practice.offer.cancel');
  if (later !== null) fire(later, 'onPress');
  await settle();
}

/** Press a node by testID and let the tree settle. */
export function fireOn(screen: RenderResult, testID: string): void {
  fire(screen.get(testID), 'onPress');
}

/**
 * Whether the home surface is on screen. Sync Status opened from home keeps it mounted underneath,
 * hidden, so "home is gone" is asked here rather than by a home testID being absent.
 */
export function homeShown(screen: RenderResult): boolean {
  const surface = screen.query('shell-home-surface');
  if (surface === null) return false;
  return (surface.props['style'] as { display?: string }).display !== 'none';
}

/**
 * Create a note through whichever create affordance the current NotesList state shows. Since task 129
 * (§3.1 max-one-primary) the list renders EXACTLY ONE create primary per state: the persistent
 * bottom-action button (`notes.list.create`) once rows exist, or the EmptyState CTA (`ui.emptyState.cta`)
 * on an empty list. A live-shell test that always pressed `notes.list.create` broke the moment the
 * first note is created from an empty home — this helper presses the one that is actually on screen.
 */
export function fireCreateNote(screen: RenderResult): void {
  const bottom = screen.query('notes.list.create');
  fire(bottom ?? screen.get('ui.emptyState.cta'), 'onPress');
}

/**
 * Tap the six digits on the REAL keypad — the pad buffers them and fires `onComplete` itself.
 *
 * Then WAIT ON A CONDITION rather than on a fixed number of microtask flushes. `verifyPin` runs
 * argon2id at the §5.3 floor (19 MiB, t=2), which is hundreds of milliseconds of genuine async work;
 * a microtask drain returns long before it finishes and would leave every assertion below reading a
 * tree that had not caught up. A fixed `setTimeout` would be worse — it would pass on this machine
 * and flake on a loaded CI runner (this repo's own starvation analysis, apps/mobile/vitest.config.ts).
 */
export async function submitPin(screen: RenderResult, pin: string): Promise<boolean> {
  for (const digit of pin) fire(screen.get(`pin-pad.key.${digit}`), 'onPress');
  // Settles when the gate has MOVED OFF the pad — i.e. a session opened. Returns whether it did, so
  // the wrong-PIN control asserts on the same signal the happy path does.
  const opened = await waitUntil(() => screen.query('pin-pad') === null);
  await settle();
  return opened;
}

/** What the app asks once over the first screen after a sign-in; a back press would answer these first. */
const FIRST_ASKS = ['repair.practice.offer', 'pay.clockAsk', 'notification-ask'] as const;

/** Says "Nanti" to each, so a test goes on from the screen under them. */
export async function answerFirstAsks(screen: RenderResult): Promise<void> {
  await settle();
  for (const ask of FIRST_ASKS) {
    if (screen.query(ask) === null) continue;
    fire(screen.get(`${ask}.cancel`), 'onPress');
    await settle();
  }
}

/**
 * Wait until the REAL `pin_attempt_state` row records a failure — proof that `verifyPin` actually
 * ran and rejected, rather than proof that the test got bored.
 *
 * This is what makes the wrong-PIN control rigorous. Asserting "the pad is still showing" after a
 * fixed sleep would also pass if the submit handler had never been wired at all — the exact
 * pre-task-119 state (`onSubmitPin: () => undefined`). The counter moving is the witness that the
 * verify path was entered and refused.
 */
export async function waitForFailedAttempt(fixture: Fixture): Promise<number> {
  let failures = 0;
  await waitUntil(async () => {
    const row = await readPinAttempt(fixture.app.db.db, fixture.userId, fixture.deviceId);
    failures = row?.consecutiveFailures ?? 0;
    return failures > 0;
  });
  return failures;
}

/** `consecutiveFailures` of ANY user's real attempt row on this device (0 when no row / cleared). */
export async function pinFailuresFor(fixture: Fixture, userId: string): Promise<number> {
  const row = await readPinAttempt(fixture.app.db.db, userId, fixture.deviceId);
  return row?.consecutiveFailures ?? 0;
}

export { waitUntil };

/** A foreign-device `notes.note_created` op, scoped to this fixture's tenant + store. */
export function pulledNote(fixture: Fixture): SignedOperation {
  return {
    id: 'op-remote-119a1',
    tenantId: fixture.tenantId,
    storeId: fixture.storeId,
    userId: '01920000-0000-7000-8000-0000000119e0',
    deviceId: '01920000-0000-7000-8000-0000000119f0',
    seq: 1,
    type: 'notes.note_created',
    entityType: 'note',
    entityId: NOTE_FROM_ANOTHER_DEVICE,
    // DELIBERATELY LEFT AT v2 (task 120). The current emitted version is 3, so this fixture is no
    // longer "the shape a new op has" — it is now a BACKWARD-COMPATIBILITY regression test, and a
    // more valuable one than a v3 copy would be. 05 §7 says historical payloads never disappear, so
    // the applier must fold v1/v2/v3 forever; this is the composed-app proof that a v2 op pulled
    // from another device still lands in the projection and still reaches the mounted list. Bumping
    // it to v3 would delete that coverage and leave nothing exercising the old fold end to end.
    schemaVersion: 2,
    payload: { title: 'Dari HP lain', body: 'pulled', mediaId: null },
    timestamp: FIXED_NOW,
    location: null,
    source: 'ui',
    agentInitiated: false,
    agentConversationId: null,
    previousHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    signature: 'remote-sig',
  } as SignedOperation;
}
