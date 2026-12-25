/**
 * Latihan over the live shell: the real `Root`, session and database, with the made-up store in
 * front. What is done in practice writes no operation, and back or a lock ends it.
 */
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { sql } from 'kysely';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  setItemAsync: vi.fn(async () => undefined),
  getItemAsync: vi.fn(async () => null),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2, MIN: 1 },
  setNotificationChannelAsync: vi.fn(async () => undefined),
  getNotificationChannelsAsync: vi.fn(async () => []),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  watchPositionAsync: vi.fn(async () => ({ remove: () => undefined })),
}));

import { fire, type RenderResult } from '../../../packages/ui/test/render.js';
import { createSessionRepairRuntime, repairMediaSeamsFor } from '@bolusi/device/bootstrap/repair';
import type { AppSessionController } from '@bolusi/device/bootstrap/session';
import { __emitHardwareBack, __resetHardwareBack } from './doubles/react-native.js';
import {
  bootFixture,
  closeClientDb,
  COUNTER_REPAIR_PERMISSIONS,
  enrolledDevice,
  fireOn,
  mountRoot,
  NOTES_PERMISSIONS,
  seedTwoUsers,
  settle,
  submitPin,
  waitUntil,
  TEST_PIN,
  type Fixture,
} from './live-shell-support.js';

const REPAIR_ONLY = [...NOTES_PERMISSIONS, ...COUNTER_REPAIR_PERMISSIONS];
const COUNTER = [
  ...REPAIR_ONLY,
  MONEY_PERMISSION.read,
  MONEY_PERMISSION.receive,
  MONEY_PERMISSION.moveCash,
  MONEY_PERMISSION.countCash,
];

let fixture: Fixture | null = null;
let screen: RenderResult | null = null;
const live: {
  controller: AppSessionController | null;
  tap: ((data: unknown) => void) | null;
} = { controller: null, tap: null };

beforeEach(async () => {
  __resetHardwareBack();
  await closeClientDb();
});

afterEach(async () => {
  screen?.unmount();
  screen = null;
  await fixture?.close();
  fixture = null;
  await closeClientDb();
});

async function press(target: RenderResult, testID: string): Promise<void> {
  fire(target.all(testID)[0]!, 'onPress');
  await settle();
}

/** Boot the live shell with the repair surface and sign in, holding `permissions`. */
async function signedIn(permissions: readonly string[]): Promise<RenderResult> {
  const target = await bootFixture();
  fixture = target;
  await enrolledDevice(target);
  await seedTwoUsers(target, 300, permissions);
  const mounted = await mountRoot(target, {
    pushRouter: {
      subscribeToResponses: (handler) => {
        live.tap = (data) => handler({ data });
        return () => undefined;
      },
      getInitialResponse: () => Promise.resolve(null),
    },
    onSessionController: (controller) => {
      live.controller = controller;
    },
    createRepair: (app, runtime, identity, media, capture) =>
      createSessionRepairRuntime({
        app,
        runtime,
        identity,
        media: repairMediaSeamsFor(media, {
          ...capture,
          loadModelPhoto: () => Promise.reject(new Error('no phone photos in this test')),
        }),
      }),
  });
  screen = mounted;
  fireOn(mounted, `switcher-user-${target.userId}`);
  await settle();
  expect(await submitPin(mounted, TEST_PIN)).toBe(true);
  expect(await waitUntil(() => mounted.query('repair.board.newIntake') !== null)).toBe(true);
  return mounted;
}

/** Every operation this phone has written, for whoever wrote it. */
async function written(target: Fixture): Promise<number> {
  const result = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM operations`.execute(
    target.app.db.db,
  );
  return Number(result.rows[0]?.n ?? 0);
}

describe('Latihan', () => {
  test('counts a made-up drawer and writes nothing to the phone', async () => {
    const shown = await signedIn(COUNTER);
    expect(shown.query('repair.practice')).toBeNull();
    const before = await written(fixture!);

    await press(shown, 'repair.start.practice');
    expect(shown.query('repair.practice')).not.toBeNull();
    await press(shown, 'repair.lessons.try');
    // The made-up store has phones to collect; this one has no servisan at all.
    expect(await waitUntil(() => shown.query('repair.start.handover.ready') !== null)).toBe(true);
    await press(shown, 'repair.start.closeKas');
    expect(await waitUntil(() => shown.query('money.count.counted.field') !== null)).toBe(true);
    fire(shown.all('money.count.counted.field')[0]!, 'onChangeText', '1000');
    await settle();
    await press(shown, 'money.count.primary');

    // Back to the lessons, then to work.
    await press(shown, 'repair.practice.leave');
    expect(shown.query('repair.lessons')).not.toBeNull();
    await press(shown, 'repair.practice.leave');
    expect(shown.query('repair.practice')).toBeNull();
    expect(await waitUntil(() => shown.query('repair.start') !== null)).toBe(true);
    expect(shown.query('repair.start.handover.ready')).toBeNull();
    expect(await written(fixture!)).toBe(before);
  });

  test('ends for a tapped notification, and opens again after it', async () => {
    const shown = await signedIn(COUNTER);
    await press(shown, 'repair.start.practice');
    expect(shown.query('repair.practice')).not.toBeNull();
    await act(async () =>
      live.tap!({ category: 'device', route: 'devices', params: { deviceId: 'd' } }),
    );
    await settle();
    expect(shown.query('repair.practice')).toBeNull();
    expect(shown.query('sync-status-screen')).not.toBeNull();

    await press(shown, 'sync-status-screen.back');
    await press(shown, 'repair.start.practice');
    expect(shown.query('repair.practice')).not.toBeNull();
  });

  test('is left by back, page by page, and does not come back after a lock', async () => {
    const shown = await signedIn(COUNTER);
    await press(shown, 'repair.start.practice');
    await press(shown, 'repair.lessons.try');
    expect(__emitHardwareBack()).toBe(true);
    await settle();
    expect(shown.query('repair.lessons')).not.toBeNull();
    expect(__emitHardwareBack()).toBe(true);
    await settle();
    expect(shown.query('repair.practice')).toBeNull();
    expect(shown.query('repair.start')).not.toBeNull();

    await press(shown, 'repair.start.practice');
    const { controller } = live;
    await controller!.lockNow();
    await settle();
    expect(shown.query('repair.practice')).toBeNull();
    expect(shown.query('switcher-screen')).not.toBeNull();
    fireOn(shown, `switcher-user-${fixture!.userId}`);
    await settle();
    expect(await submitPin(shown, TEST_PIN)).toBe(true);
    expect(shown.query('repair.practice')).toBeNull();
  });
});
