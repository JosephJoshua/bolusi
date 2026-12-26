/**
 * THE COMPOSED-APP TEST for task 135 — does the running app REGISTER a push token and ROUTE a tap?
 *
 * ── WHAT WAS BROKEN, AND WHY NOTHING NOTICED ────────────────────────────────────────────────────
 * `registerPushTokenOnAppStart` / `registerPushTokenOnEnrollment` (push/registration.ts) and
 * `resolvePushRoute` (push/routes.ts) shipped with sound unit tests and ZERO production importers.
 * Neither `index.ts` nor `Root.tsx` called them, so on a real device the app created notification
 * CHANNELS at every boot (createNotificationChannels) and then never registered a token to receive a
 * notification, and a tap routed nowhere. Reproduced before the fix: breaking
 * `registerPushTokenOnAppStart` and `resolvePushRoute` reddened ONLY `src/push/registration.test.ts`
 * (2) and `src/push/routes.test.ts` (2); every bootstrap/Root/live-shell test stayed green — the exact
 * "sound tests, zero callers" class (CLAUDE.md §2.11).
 *
 * ── SO THIS FILE MOUNTS `Root`, NOT the unit ────────────────────────────────────────────────────
 * A test that called `registerPushTokenOnAppStart` directly (registration.test.ts) was GREEN BEFORE
 * the fix and proves nothing about the defect, which was the MISSING PRODUCER. So this drives the
 * composition root: boot the REAL data layer, reach a session through the REAL PIN unlock, and assert
 * the app calls the registration seam with THIS device's id — and that a `device` tap navigates to
 * the reachable sync-status route while an unknown tap navigates nowhere. Break `Root`'s wiring and
 * the assertions below red; the unit tests would not.
 *
 * ── EVERYTHING BELOW THE SEAM IS REAL (T-7) ─────────────────────────────────────────────────────
 * Real `bootstrap()` over better-sqlite3, real `applyBundle`, real argon2id verifier, real `verifyPin`,
 * real `SessionManager`, the REAL `registerPushTokenOnAppStart` (its diff-gate + error swallow) and the
 * REAL `resolvePushRoute` → `resolvePushShellRoute`. The only fakes are the two native seams a Node run
 * cannot have: the Expo token acquisition + the `POST /v1/push/tokens` transport (the fake records the
 * call), and the notification listener (the fake emits a tap). That is the boundary index.ts binds.
 *
 * ── WHAT THIS LANE CANNOT ANSWER — read before trusting a green ─────────────────────────────────
 * This proves the WIRING: given a session, the app registers; given a tap payload, it routes. It does
 * NOT prove Expo's push service delivers to a handset, that FCM credentials are set (task 21), or that
 * `getExpoPushTokenAsync` succeeds on a real device — the standing D12/D13 on-device ceiling.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// The native modules `Root`'s import graph reaches — doubled exactly as the sibling live-shell tests
// do. `getExpoPushTokenAsync` is added because `registration.ts` calls it; the notification LISTENER
// functions are NOT here, because `Root` takes the listener as an injected port (this file's fake) and
// its import graph never touches `expo-notifications`' listener API — index.ts does, and index.ts is
// not in this graph.
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  setItemAsync: vi.fn(async () => undefined),
  getItemAsync: vi.fn(async () => null),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const EXPO_TOKEN = 'ExponentPushToken[live-shell-135]';
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2, MIN: 1 },
  setNotificationChannelAsync: vi.fn(async () => undefined),
  getNotificationChannelsAsync: vi.fn(async () => []),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: EXPO_TOKEN, type: 'expo' as const })),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  watchPositionAsync: vi.fn(async () => ({ remove: () => undefined })),
}));

import * as SecureStore from 'expo-secure-store';

import {
  createUuidV7Generator,
  readDeviceId,
  type DeviceBundle,
  type EnrollResponse,
  type LocationPort,
} from '@bolusi/core';
import { mulberry32, noblePort, randomBytes as prngBytes } from '@bolusi/test-support';

import type { RootProps } from '../src/bootstrap/Root.js';
import type { NotificationPermissionPort } from '../src/push/permission.js';
import type { PushResponse } from '../src/push/router.js';
import { createAppEnrollment, type EnrollmentPlatform } from '@bolusi/device/bootstrap/enrollment';
import { SecureStoreKeyStore } from '../src/ports/keystore.js';
import type { LoginResult } from '@bolusi/device/models/enrollment/model';
import type { AppEnrollment } from '@bolusi/device/bootstrap/enrollment';
import {
  bootFixture,
  closeClientDb,
  enrolledDevice,
  fireCreateNote,
  fireOn,
  homeShown,
  mountRoot,
  seedDirectory,
  settle,
  submitPin,
  TEST_PIN,
  waitUntil,
  type Fixture,
} from './live-shell-support.js';
import { __emitHardwareBack, __resetHardwareBack } from './doubles/react-native.js';
import { fire, type RenderResult } from '../../../packages/ui/test/render.js';

/** A `postToken` call the fake registration seam saw — the wire the server (task 134) would receive. */
interface RecordedPost {
  readonly deviceId: string | null;
  readonly actingUserId: string | null;
  readonly token: string;
}

/**
 * A fake `createPushRegistration` over the REAL `registration.ts` logic: it supplies the injected ports
 * (in-memory last-registered, a recording `postToken`) so `registerPushTokenOnAppStart`'s diff-gate and
 * its `getExpoPushTokenAsync` acquisition run for real, and records what would have been POSTed.
 */
function fakePushRegistration(): {
  readonly factory: NonNullable<RootProps['createPushRegistration']>;
  readonly posts: readonly RecordedPost[];
} {
  const posts: RecordedPost[] = [];
  let lastRegistered: string | null = null;
  return {
    posts,
    factory: (app, actingUserId) => ({
      projectId: 'test-project-135',
      readLastRegistered: () => Promise.resolve(lastRegistered),
      writeLastRegistered: (token) => {
        lastRegistered = token;
        return Promise.resolve();
      },
      phone: async () => ({
        platform: 'android' as const,
        chatTone: 'ting' as const,
        personalUserId: null,
      }),
      now: () => 1_726_000_000_000,
      postToken: (token) => {
        posts.push({ deviceId: app.deviceId, actingUserId, token });
        return Promise.resolve();
      },
      onError: () => undefined,
    }),
  };
}

/** A fake notification-tap seam whose `emit(data)` drives one warm tap through `Root`'s handler. */
function fakePushRouter(): {
  readonly port: NonNullable<RootProps['pushRouter']>;
  emit(data: unknown): void;
} {
  let handler: ((response: PushResponse) => void) | null = null;
  return {
    port: {
      subscribeToResponses(next) {
        handler = next;
        return () => {
          handler = null;
        };
      },
      getInitialResponse: () => Promise.resolve(null),
    },
    emit(data: unknown) {
      handler?.({ data });
    },
  };
}

const DEVICE_ID = '018f4e2a-1111-7abc-8def-000000000abc';

// ── Enrollment-leg fixtures (api/02-auth §4.1), mirroring enrollment.test.ts so the enroll runs REAL:
// runEnrollment → genesis → meta_kv → applyBundle, over fake transports. The OWNER is the acting user
// the enrollment push registration must stamp (api/04-push §2 (b)).
const ENROLL_OWNER_ID = '00000000-0000-4000-8000-00000000a001';
const ENROLL_TENANT_ID = '00000000-0000-4000-8000-00000000b001';
const ENROLL_STORE_ID = '00000000-0000-4000-8000-00000000c001';
const ENROLL_ROLE_ID = '00000000-0000-4000-8000-00000000d001';
const ENROLL_NOW = 1_726_000_000_000;

function enrollLoginResult(): LoginResult {
  return {
    controlSession: 'bcs_test_control_session',
    tenantId: ENROLL_TENANT_ID,
    tenantName: 'Bolusi Papua',
    user: { id: ENROLL_OWNER_ID, name: 'Ocep' },
    stores: [{ id: ENROLL_STORE_ID, name: 'Toko Jayapura' }],
  };
}

function enrollDeviceBundle(): DeviceBundle {
  return {
    tenant: { id: ENROLL_TENANT_ID, name: 'Bolusi Papua' },
    store: { id: ENROLL_STORE_ID, name: 'Toko Jayapura' },
    settings: { idleLockSeconds: 300 },
    users: [
      {
        id: ENROLL_OWNER_ID,
        name: 'Ocep',
        photoMediaId: null,
        status: 'active',
        grants: [{ roleId: ENROLL_ROLE_ID, storeId: null }],
        pinVerifier: null,
      },
    ],
    rolesSnapshot: [
      {
        id: ENROLL_ROLE_ID,
        name: 'main_owner',
        scopeType: 'tenant',
        isSystemDefault: true,
        permissionIds: [],
      },
    ],
    permissionsSnapshot: [],
  };
}

function enrollResponse(): EnrollResponse {
  return {
    deviceId: 'server-echoes-the-client-id',
    deviceToken: 'bdt_test_device_token',
    tenant: { id: ENROLL_TENANT_ID, name: 'Bolusi Papua' },
    store: { id: ENROLL_STORE_ID, name: 'Toko Jayapura' },
    settings: { idleLockSeconds: 300 },
    bundle: enrollDeviceBundle(),
    bundleEtag: 'etag-1',
    serverTime: ENROLL_NOW,
  };
}

const nullLocation: LocationPort = { getBestFix: () => null };

/** A real `EnrollmentPlatform` over fake transports (no sockets) — the enroll platform index.ts binds. */
function enrollPlatform(): EnrollmentPlatform {
  const prng = mulberry32(0x51);
  return {
    loginTransport: { login: () => Promise.resolve(enrollLoginResult()) },
    // Zero-param fake (valid via parameter bivariance) — the enroll body is not asserted here; the
    // OWNER id under test flows through `req.login`, not the transport.
    enrollTransport: { enroll: () => Promise.resolve(enrollResponse()) },
    keystore: new SecureStoreKeyStore(),
    crypto: noblePort,
    clock: { now: () => ENROLL_NOW },
    idSource: createUuidV7Generator({
      now: () => ENROLL_NOW,
      randomBytes: (n) => prngBytes(prng, n),
    }),
    location: nullLocation,
    platform: 'android',
    appVersion: '1.0.0',
  };
}

let tempDir: string;
let secureStore: Map<string, string>;
let fixture: Fixture | null = null;

beforeEach(async () => {
  await closeClientDb();
  __resetHardwareBack();
  tempDir = mkdtempSync(join(tmpdir(), 'bolusi-live-shell-push-'));
  secureStore = new Map<string, string>();
  vi.clearAllMocks();
  vi.mocked(SecureStore.getItemAsync).mockImplementation(
    async (key: string) => secureStore.get(key) ?? null,
  );
  vi.mocked(SecureStore.setItemAsync).mockImplementation(async (key: string, value: string) => {
    secureStore.set(key, value);
  });
  vi.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key: string) => {
    secureStore.delete(key);
  });
});

afterEach(async () => {
  await fixture?.close();
  fixture = null;
  await closeClientDb();
  __resetHardwareBack();
  rmSync(tempDir, { recursive: true, force: true });
});

/** Fire the REAL Android `BackHandler`; returns whether a listener consumed it (RN's own semantics). */
async function pressHardwareBack(): Promise<boolean> {
  let consumed = false;
  await act(async () => {
    consumed = __emitHardwareBack();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
  return consumed;
}

/** Drive one warm tap and let its route application settle. */
async function tapDevice(router: { emit(data: unknown): void }): Promise<void> {
  await act(async () => {
    router.emit({ category: 'device', route: 'devices', params: { deviceId: DEVICE_ID } });
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

describe('a push tap preserves the draft and does not drift the switcher origin (task 159, D23 §1)', () => {
  test('Leg A — a tap while a DIRTY editor is open navigates immediately, with NO discard ConfirmSheet', async () => {
    // The draft-loss class task 145 closed, via the one producer it did not cover. D23 §1 ruled
    // preserve-THEN-navigate: the tap must always route (a notification that "does nothing" is broken),
    // and the draft must not be lost — task 155 writes it through to retention on every keystroke, so
    // it is already safe when the tap arrives and there is NOTHING to prompt about (no ConfirmSheet).
    fixture = await bootFixture();
    const router = fakePushRouter();
    const screen = await liveShellWithSession(fixture, { pushRouter: router.port });

    fireCreateNote(screen);
    await settle();
    expect(screen.query('notes.editor.title')).not.toBeNull(); // denominator: the editor is open
    fire(screen.get('notes.editor.body.field'), 'onChangeText', 'setengah tertulis');
    await settle();
    expect(screen.query('notes.editor.discard')).toBeNull(); // dirty, but no prompt yet

    await tapDevice(router);

    // Navigated at once (the tap is never gated), and the editor left WITHOUT raising the discard sheet
    // — the D23 answer is retention, not a prompt. If the push path were routed through `leaveHome`
    // (145's gate) a `notes.editor.discard` sheet would appear here instead of the sync-status screen.
    expect(screen.query('sync-status-screen')).not.toBeNull();
    expect(screen.query('notes.editor.discard')).toBeNull();
    expect(homeShown(screen)).toBe(false);
    // And Back returns to the editor with the typing, which stayed mounted under Sync Status.
    fireOn(screen, 'sync-status-screen.back');
    await settle();
    expect(homeShown(screen)).toBe(true);
    expect(screen.get('notes.editor.body.field').props['value']).toBe('setengah tertulis');
  });

  test('Leg B — a tap that lands WHILE the switcher is open waits for whoever comes back to the shell', async () => {
    // It must not fold into the switcher's `origin` (task 143/145): the switcher stays, over home, and
    // the tapped place opens once the switch is over, with home behind it.
    fixture = await bootFixture();
    const router = fakePushRouter();
    const screen = await liveShellWithSession(fixture, { pushRouter: router.port });

    fireOn(screen, 'ui.avatarButton');
    fireOn(screen, 'account-menu-switch-user'); // open the switcher (voluntary quick-switch) from home
    await settle();
    expect(screen.query('switcher-screen')).not.toBeNull();

    await tapDevice(router);
    // The gate still shows the switcher (a tap does not interrupt a switch in progress), and crucially
    // the route underneath did NOT move to sync-status.
    expect(screen.query('switcher-screen')).not.toBeNull();
    expect(screen.query('sync-status-screen')).toBeNull();

    // Abandon the switch: the tapped place opens now, and back from it is home.
    expect(await pressHardwareBack()).toBe(true);
    await settle();
    expect(screen.query('switcher-screen')).toBeNull();
    expect(screen.query('sync-status-screen')).not.toBeNull();
    expect(await pressHardwareBack()).toBe(true);
    expect(screen.query('sync-status-screen')).toBeNull();
    expect(screen.query('notes.list.title')).not.toBeNull();
  });
});

/** Boot an enrolled device, mount the LIVE `Root` with the push seams, and sign in through the pad. */
async function liveShellWithSession(
  target: Fixture,
  push: {
    readonly createPushRegistration?: RootProps['createPushRegistration'];
    readonly pushRouter?: RootProps['pushRouter'];
    readonly notificationPermission?: RootProps['notificationPermission'];
  },
): Promise<RenderResult> {
  await enrolledDevice(target);
  await seedDirectory(target);
  const screen = await mountRoot(target, push);
  fireOn(screen, `switcher-user-${target.userId}`);
  await settle();
  const opened = await submitPin(screen, TEST_PIN);
  expect(opened).toBe(true);
  return screen;
}

describe('the LIVE shell registers a push token and routes a tap (task 135; api/04-push §2/§4)', () => {
  test('THE REPRODUCTION, STANDING: a session ⇒ the app registers THIS device`s push token', async () => {
    fixture = await bootFixture();
    const push = fakePushRegistration();
    const screen = await liveShellWithSession(fixture, { createPushRegistration: push.factory });

    // Denominator (T-14): the shell actually opened on the notes surface. Without this the registration
    // assertion could pass against a shell that never reached a session.
    expect(screen.query('notes.list.title')).not.toBeNull();

    // THE ASSERTION THIS TASK EXISTS FOR. `registerPushTokenOnAppStart` ran through the REAL diff-gate
    // (last-registered was null ⇒ it POSTs) and reached the transport seam carrying THIS device's id
    // and the signed-in user as the acting user (X-Acting-User, api/04-push §2/§4). Before this task
    // nothing in shipping source called it, so `posts` would stay empty forever.
    await waitUntil(() => push.posts.length > 0);
    expect(push.posts).toHaveLength(1);
    expect(push.posts[0]?.token).toBe(EXPO_TOKEN);
    expect(push.posts[0]?.deviceId).toBe(fixture.deviceId);
    expect(push.posts[0]?.actingUserId).toBe(fixture.userId);
  });

  test('a `device` tap of someone who cannot open Perangkat navigates to the sync-status route (api/04-push §4)', async () => {
    fixture = await bootFixture();
    const router = fakePushRouter();
    const screen = await liveShellWithSession(fixture, { pushRouter: router.port });

    // On the home surface — the denominator. The sync-status screen is NOT showing yet.
    expect(screen.query('notes.list.title')).not.toBeNull();
    expect(screen.query('sync-status-screen')).toBeNull();

    // Tap a device notification. `resolvePushRoute` validates the wire shape, `resolvePushShellRoute`
    // maps it to the reachable `syncStatus` route, and `App` applies it — the sync-status screen shows.
    await act(async () => {
      router.emit({
        category: 'device',
        route: 'devices',
        params: { deviceId: DEVICE_ID },
      });
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    expect(screen.query('sync-status-screen')).not.toBeNull();
    expect(homeShown(screen)).toBe(false);
  });

  test('a tap on a locked phone opens its place once someone signs in, and only once', async () => {
    fixture = await bootFixture();
    await enrolledDevice(fixture);
    await seedDirectory(fixture);
    const router = fakePushRouter();
    const screen = await mountRoot(fixture, { pushRouter: router.port });
    await tapDevice(router);
    expect(screen.query('sync-status-screen')).toBeNull();

    const signIn = async (): Promise<void> => {
      fireOn(screen, `switcher-user-${fixture!.userId}`);
      await settle();
      expect(await submitPin(screen, TEST_PIN)).toBe(true);
      await waitUntil(() => screen.query('ui.avatarButton') !== null);
    };
    await signIn();
    expect(await waitUntil(() => screen.query('sync-status-screen') !== null)).toBe(true);
    fireOn(screen, 'sync-status-screen.back');
    await settle();
    expect(homeShown(screen)).toBe(true);

    // It was taken up: signing in again does not open it again.
    fireOn(screen, 'ui.avatarButton');
    fireOn(screen, 'account-menu-switch-user');
    await settle();
    await signIn();
    expect(screen.query('sync-status-screen')).toBeNull();
  });

  test('a `device` tap for someone who cannot open Perangkat lands on sync status', async () => {
    fixture = await bootFixture();
    const router = fakePushRouter();
    const screen = await liveShellWithSession(fixture, { pushRouter: router.port });
    expect(screen.query('sync-status-screen')).toBeNull();

    await act(async () => {
      router.emit({ category: 'device', route: 'devices', params: { deviceId: DEVICE_ID } });
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    expect(screen.query('sync-status-screen')).not.toBeNull();
  });

  test('POSITIVE CONTROL: an unknown payload navigates NOWHERE — so "always navigates" cannot pass', async () => {
    fixture = await bootFixture();
    const router = fakePushRouter();
    const screen = await liveShellWithSession(fixture, { pushRouter: router.port });

    expect(screen.query('notes.list.title')).not.toBeNull();
    expect(screen.query('sync-status-screen')).toBeNull();

    // An unknown route key resolves to null (routes.ts) ⇒ the shell must not move. If routing were
    // hardcoded to "always navigate", this would land on sync-status and this test would red.
    await act(async () => {
      router.emit({ category: 'promo', route: 'payments', params: { id: 'x' } });
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    expect(screen.query('notes.list.title')).not.toBeNull();
    expect(screen.query('sync-status-screen')).toBeNull();
  });
});

describe('the ENROLLMENT leg registers the push token for the just-enrolled owner (task 135; api/04-push §2 (b))', () => {
  test('THE REPRODUCTION, STANDING: wizard enroll ⇒ the app registers with THIS device`s id and the OWNER as acting user', async () => {
    // The enrollment leg, guarded. This drives the WIZARD ENROLL path — a FRESH, unenrolled device —
    // NOT the pre-enrolled-session path, so it exercises `Root`'s `onEnrolled` push call (which the
    // app-start composed test never reaches) AND the `ownerUserId` threading through `onEnrolled`
    // (enrollment.ts passes `req.login.user.id`; Root forwards it to `createPushRegistration`). Break
    // either and this reds — the guard the review found missing.
    fixture = await bootFixture(); // deliberately NOT enrolledDevice(): the device must enroll here.
    const push = fakePushRegistration();

    // A REAL `createAppEnrollment` over fake transports — `onEnrolled` fires through the real
    // composition, exactly as index.ts wires it. Capture the controller Root composes so we can drive
    // the enroll the wizard's enroll button would (App.runEnroll → controller.enroll).
    const platform = enrollPlatform();
    let controller: AppEnrollment['controller'] | null = null;
    const createEnrollment: RootProps['createEnrollment'] = (app, onEnrolled) => {
      const composed = createAppEnrollment(app, platform, onEnrolled);
      controller = composed.controller;
      return composed;
    };

    const screen = await mountRoot(fixture, {
      createEnrollment,
      createPushRegistration: push.factory,
    });

    // Denominator (T-14): an UNENROLLED device sits on the enrollment wizard, and NOTHING has been
    // registered yet. Without this the assertions below could pass against an already-enrolled shell.
    expect(screen.query('enrollment-screen')).not.toBeNull();
    expect(push.posts).toHaveLength(0);
    if (controller === null) throw new Error('Root composed no enrollment controller');
    const enrollController: AppEnrollment['controller'] = controller;

    // Enroll — the real runEnrollment (draft → POST → token → bundle → genesis → meta_kv). This REGISTERS
    // and persists but does NOT hand off yet: the push register is deferred to the done-step
    // `controller.finish()` (api/04-push §2 (b): "enrollment completes" is the owner acknowledging the
    // success step, not the moment `enroll` resolves — task 201).
    await act(async () => {
      await enrollController.enroll({
        login: enrollLoginResult(),
        storeId: ENROLL_STORE_ID,
        deviceName: 'Kasir 1',
        personalUserId: null,
      });
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    // Still nothing registered — the handoff has not fired.
    expect(push.posts).toHaveLength(0);

    // The owner taps Continue (`finish()`) → `onEnrolled(deviceId, req.login.user.id)` → Root's
    // `registerPushTokenOnEnrollment`.
    await act(async () => {
      enrollController.finish();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    await waitUntil(() => push.posts.length > 0);

    // THE ASSERTION THE REVIEW REQUIRED. The enrollment leg registered — ONCE, carrying the client's
    // enrolled device id and the OWNER as `X-Acting-User` (api/04-push §2 (b)/§4). A wrong owner id
    // (break the threading) makes `actingUserId` mismatch; removing Root's enroll call makes `posts`
    // empty. The app-start effect did NOT fire (no PIN session opened), so this is the enrollment
    // trigger alone.
    const enrolledDeviceId = await readDeviceId(fixture.app.db.db);
    expect(enrolledDeviceId).not.toBeNull();
    expect(push.posts).toHaveLength(1);
    expect(push.posts[0]?.token).toBe(EXPO_TOKEN);
    expect(push.posts[0]?.deviceId).toBe(enrolledDeviceId);
    expect(push.posts[0]?.actingUserId).toBe(ENROLL_OWNER_ID);
  });
});

describe('the enrollment wizard shows its DONE step before the zone hands off (task 201; design-system §8.5)', () => {
  test('THE REPRODUCTION: driving the real wizard through Root reaches enroll-step-done, and only Continue flips the zone', async () => {
    // The on-device symptom (emulator lane, task 201): the DER-crypto fix let enrollment COMPLETE on a
    // real device for the first time, and Maestro then landed on the switcher — never `enroll-step-done`.
    // A controller/unit test cannot see this: the defect is the screen→zone WIRE. `onEnrolled` firing
    // inside `enroll` makes Root `setApp(enrolled)` recompute `device`→'active' (shell-inputs.ts) and
    // unmount `EnrollmentScreen` in the commit BEFORE App's `.then(step:'done')` runs — so the success
    // step the owner must see is structurally unreachable. Only mounting the REAL Root and driving the
    // REAL wizard buttons reproduces it ("Falsify at the boundary").
    fixture = await bootFixture(); // UNENROLLED: the device must complete the wizard here.
    const platform = enrollPlatform();
    const createEnrollment: RootProps['createEnrollment'] = (app, onEnrolled) =>
      createAppEnrollment(app, platform, onEnrolled);

    const screen = await mountRoot(fixture, { createEnrollment });

    // Denominator (T-14): a fresh device sits on the wizard, not the switcher.
    expect(screen.query('enrollment-screen')).not.toBeNull();
    expect(screen.query('switcher-screen')).toBeNull();

    // Step 1 — credentials → the single-store login auto-selects the store and advances to confirm.
    // `@bolusi/ui` TextInput carries the caller testID on its wrapper View and forwards `onChangeText`
    // to the inner RN field at `${testID}.field` — drive the field, not the wrapper (see notes editor).
    fire(screen.get('enroll-identifier.field'), 'onChangeText', 'ocep');
    fire(screen.get('enroll-password.field'), 'onChangeText', 'Owner1PasswordBase58');
    await settle();
    fireOn(screen, 'enroll-submit');
    await waitUntil(() => screen.query('enroll-device-name') !== null);

    // Step 2 — name the device, then bind (the button names the store).
    fire(screen.get('enroll-device-name.field'), 'onChangeText', 'Kasir 1');
    await settle();
    fireOn(screen, 'enroll-bind');

    // THE REPRODUCTION. Enrollment has completed (keys persisted, genesis appended) — but the wizard
    // must be showing its DONE step, and the zone must NOT have handed off yet. On the pre-fix wire this
    // waits the full budget and both assertions red (the switcher is already mounted, the done step never
    // rendered).
    await waitUntil(() => screen.query('enroll-step-done') !== null);
    expect(screen.query('enroll-step-done')).not.toBeNull();
    expect(screen.query('switcher-screen')).toBeNull();
    expect(screen.query('enrollment-screen')).not.toBeNull();

    // Step 3 — the owner taps Continue → the handoff fires (onEnrolled), the zone flips to the switcher.
    fireOn(screen, 'enroll-finish');
    await waitUntil(() => screen.query('switcher-screen') !== null);
    expect(screen.query('switcher-screen')).not.toBeNull();
    expect(screen.query('enroll-step-done')).toBeNull();
    expect(screen.query('enrollment-screen')).toBeNull();

    // Teardown drain (NOT a product fix). `waitUntil` returns the instant the switcher appears — it
    // drains nothing after — so the enrolled shell's mount-time read of `pendingOperationCount` /
    // `readMeta` (Root's invalidation-subscribed reread) is still dispatched against the live DB when
    // this test returns. `afterEach` then closes the client connection and those reads reject
    // ("database connection is not open"). Under a running app the client DB is never closed, so there
    // is nothing to fix in production; here we settle the in-flight reads before the fixture closes.
    await settle();
  });
});

/** A fake permission seam: the OS has not been asked yet unless `asked` says our sheet already ran. */
function fakeNotificationPermission(asked = false) {
  const calls: string[] = [];
  let shown = asked;
  const port: NotificationPermissionPort = {
    status: async () => ({ granted: false, canAskAgain: true }),
    request: async () => {
      calls.push('request');
    },
    readAsked: async () => shown,
    writeAsked: async () => {
      calls.push('writeAsked');
      shown = true;
    },
  };
  return { port, calls };
}

describe('the shell asks for notifications once, after unlock, with the reason first', () => {
  test('the sheet shows on the work screen and "Aktifkan" opens the OS prompt', async () => {
    fixture = await bootFixture();
    const permission = fakeNotificationPermission();
    const screen = await liveShellWithSession(fixture, { notificationPermission: permission.port });
    await waitUntil(() => screen.query('notification-ask') !== null);
    // Nothing reaches the OS until the person has read why.
    expect(permission.calls).toEqual([]);

    fireOn(screen, 'notification-ask.confirm');
    await settle();
    expect(screen.query('notification-ask')).toBeNull();
    expect(permission.calls).toEqual(['writeAsked', 'request']);
  });

  test('"Nanti saja" closes it without the OS prompt; a device that already answered is never asked', async () => {
    fixture = await bootFixture();
    const permission = fakeNotificationPermission();
    const screen = await liveShellWithSession(fixture, { notificationPermission: permission.port });
    await waitUntil(() => screen.query('notification-ask') !== null);
    fireOn(screen, 'notification-ask.cancel');
    await settle();
    expect(screen.query('notification-ask')).toBeNull();
    expect(permission.calls).toEqual(['writeAsked']);
    await fixture.close();

    fixture = await bootFixture();
    const answered = fakeNotificationPermission(true);
    const again = await liveShellWithSession(fixture, { notificationPermission: answered.port });
    await settle();
    expect(again.query('notes.list.title')).not.toBeNull();
    expect(again.query('notification-ask')).toBeNull();
  });
});
