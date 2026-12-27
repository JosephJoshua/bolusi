/**
 * Android's back in the live shell is the header arrow of what is on screen, or closes the sheet
 * over it: a half-typed step asks first, and the page beneath a sheet stays where it was.
 *
 * Drives the real `Root` with the real repair runtime over the live shell's database.
 */
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { PAY_PERMISSION } from '@bolusi/modules/pay';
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

import { createSessionRepairRuntime, repairMediaSeamsFor } from '@bolusi/device/bootstrap/repair';
import { act } from 'react';

import { fire, type RenderResult } from '../../../packages/ui/test/render.js';
import { __emitHardwareBack, __resetHardwareBack } from './doubles/react-native.js';
import {
  bootFixture,
  closeClientDb,
  COUNTER_REPAIR_PERMISSIONS,
  declinePractice,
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

let fixture: Fixture | null = null;

beforeEach(async () => {
  __resetHardwareBack();
  await closeClientDb();
});

afterEach(async () => {
  await fixture?.close();
  fixture = null;
});

async function press(target: RenderResult, testID: string): Promise<void> {
  expect(await waitUntil(() => target.all(testID).length > 0), testID).toBe(true);
  fire(target.all(testID)[0]!, 'onPress');
  await settle();
}

async function back(): Promise<boolean> {
  let consumed = false;
  await act(async () => {
    consumed = __emitHardwareBack();
  });
  await settle();
  return consumed;
}

async function signedIn(permissions: readonly string[]): Promise<RenderResult> {
  const target = await bootFixture();
  fixture = target;
  await enrolledDevice(target);
  await seedTwoUsers(target, 300, permissions);
  const mounted = await mountRoot(target, {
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
  fireOn(mounted, `switcher-user-${target.userId}`);
  await settle();
  expect(await submitPin(mounted, TEST_PIN)).toBe(true);
  expect(await waitUntil(() => mounted.all('ui.avatarButton').length > 0)).toBe(true);
  await declinePractice(mounted);
  return mounted;
}

describe("Android's back", () => {
  test('in Tim walks the steps back, and asks before a half-typed kasbon is dropped', async () => {
    const shown = await signedIn([
      ...NOTES_PERMISSIONS,
      ...COUNTER_REPAIR_PERMISSIONS,
      ...Object.values(MONEY_PERMISSION),
      PAY_PERMISSION.read,
      PAY_PERMISSION.advances,
      PAY_PERMISSION.pay,
    ]);
    await press(shown, 'ui.avatarButton');
    await press(shown, 'account-menu-team');
    await press(shown, 'pay.list.giveKasbon');
    expect(await waitUntil(() => shown.query('pay.kasbon.reason.field') !== null)).toBe(true);
    fire(shown.get('pay.kasbon.reason.field'), 'onChangeText', 'Obat anak');
    await settle();

    expect(await back()).toBe(true);
    expect(shown.query('pay.kasbon.discard')).not.toBeNull();
    // Back answers the question with "keep", and what was typed is still there.
    expect(await back()).toBe(true);
    expect(shown.query('pay.kasbon.discard')).toBeNull();
    expect(shown.get('pay.kasbon.reason.field').props['value']).toBe('Obat anak');

    await back();
    await press(shown, 'pay.kasbon.discard.confirm');
    expect(shown.query('pay.list')).not.toBeNull();
    expect(await back()).toBe(true);
    expect(shown.query('pay.list')).toBeNull();
    expect(shown.all('ui.avatarButton')).not.toHaveLength(0);
  });

  test('closes the help sheet and the account menu, and leaves the page beneath', async () => {
    const shown = await signedIn([
      ...NOTES_PERMISSIONS,
      ...COUNTER_REPAIR_PERMISSIONS,
      MONEY_PERMISSION.read,
      MONEY_PERMISSION.receive,
      MONEY_PERMISSION.moveCash,
      MONEY_PERMISSION.countCash,
    ]);
    await press(shown, 'shell-tabs.kas');
    await press(shown, 'money.kas.help');
    expect(shown.query('money.kas.helpSheet')).not.toBeNull();
    expect(await back()).toBe(true);
    expect(shown.query('money.kas.helpSheet')).toBeNull();
    expect(shown.query('money.kas')).not.toBeNull();

    await press(shown, 'ui.avatarButton');
    expect(shown.query('account-menu')).not.toBeNull();
    expect(await back()).toBe(true);
    expect(shown.query('account-menu')).toBeNull();
    expect(shown.query('money.kas')).not.toBeNull();
  });
});
