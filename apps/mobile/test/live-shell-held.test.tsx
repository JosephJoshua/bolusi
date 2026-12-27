/**
 * What an idle lock keeps (SEC-AUTH-08): a form is as the person left it after their PIN, and is
 * out of reach until then, to back, to a screen reader and to whoever signs in instead.
 *
 * Drives the real `Root` with the real repair runtime over the live shell's database.
 */
import type { VoiceRecorder } from '@bolusi/modules/screen-kit';
import { AUTH_PERMISSION, DomainError } from '@bolusi/core';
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

import type { AppSessionController } from '@bolusi/device/bootstrap/session';
import { createSessionRepairRuntime, repairMediaSeamsFor } from '@bolusi/device/bootstrap/repair';
import { sql } from 'kysely';
import { act } from 'react';

import { fire, textsIn, type RenderResult } from '../../../packages/ui/test/render.js';
import type { RootProps } from '../src/bootstrap/Root.js';
import type { PushResponse } from '../src/push/router.js';
import { __emitHardwareBack, __resetHardwareBack } from './doubles/react-native.js';
import {
  advanceableClock,
  bootFixture,
  closeClientDb,
  COUNTER_REPAIR_PERMISSIONS,
  declinePractice,
  enrolledDevice,
  fireOn,
  manualTimer,
  mountRoot,
  NOTES_PERMISSIONS,
  SECOND_USER_ID,
  seedTwoUsers,
  settle,
  submitPin,
  waitUntil,
  TEST_PIN,
  type Fixture,
  type MountedRoot,
} from './live-shell-support.js';

const COUNTER = [
  ...NOTES_PERMISSIONS,
  ...COUNTER_REPAIR_PERMISSIONS,
  MONEY_PERMISSION.read,
  MONEY_PERMISSION.receive,
  MONEY_PERMISSION.moveCash,
  MONEY_PERMISSION.countCash,
];
const IDLE_SECONDS = 60;
const TAPPED_TICKET = '01920000-0000-7000-8000-0000000150aa';
const COUNTED = 'money.count.counted.field';

let fixture: Fixture | null = null;
/** The server does not take the person's PIN: what their phone does not hold cannot be read. */
let pinRefused = false;

beforeEach(async () => {
  pinRefused = false;
  __resetHardwareBack();
  await closeClientDb();
});

afterEach(async () => {
  await fixture?.close();
  fixture = null;
});

async function press(shown: RenderResult, testID: string): Promise<void> {
  expect(await waitUntil(() => shown.all(testID).length > 0), testID).toBe(true);
  fire(shown.all(testID)[0]!, 'onPress');
  await settle();
}

interface Locked {
  readonly shown: RenderResult;
  readonly controller: AppSessionController;
}

const halfCount = async (shown: RenderResult): Promise<void> => {
  await press(shown, 'shell-tabs.kas');
  await press(shown, 'money.kas.count');
  expect(await waitUntil(() => shown.query(COUNTED) !== null)).toBe(true);
  fire(shown.get(COUNTED), 'onChangeText', '125000');
  await settle();
};

/** A tapped notification about a servisan, as the phone hands it to the app. */
let tapServisan: () => Promise<void>;

/** Work left open at the counter, then the phone alone until it locks. */
async function lockedAfter(
  work: (shown: RenderResult) => Promise<void>,
  readsBeyondThePhone = false,
  permissions: readonly string[] = COUNTER,
): Promise<Locked> {
  const { shown, controller, lock } = await workingAfter(work, readsBeyondThePhone, permissions);
  await lock();
  expect(controller.snapshot().locked).toBe(true);
  expect(shown.query('switcher-lock-banner')).not.toBeNull();
  return { shown, controller };
}

async function workingAfter(
  work: (shown: RenderResult) => Promise<void>,
  readsBeyondThePhone = false,
  permissions: readonly string[] = COUNTER,
): Promise<Locked & { readonly lock: () => Promise<void> }> {
  const target = await bootFixture();
  fixture = target;
  await enrolledDevice(target);
  await seedTwoUsers(target, IDLE_SECONDS, permissions);
  let tapped: ((response: PushResponse) => void) | null = null;
  tapServisan = async () => {
    await act(async () => {
      tapped?.({
        data: { category: 'part', route: 'servisan', params: { ticketId: TAPPED_TICKET } },
      });
    });
    await settle();
  };
  const clock = advanceableClock();
  const timer = manualTimer();
  let controller: AppSessionController | null = null;
  const shown = await mountRoot(target, {
    clock,
    timer,
    pushRouter: {
      subscribeToResponses: (next) => {
        tapped = next;
        return () => undefined;
      },
      getInitialResponse: () => Promise.resolve(null),
    },
    onSessionController: (made) => {
      controller = made;
    },
    createRepair: (app, runtime, identity, media, capture) => {
      const repair = createSessionRepairRuntime({
        app,
        runtime,
        identity,
        media: repairMediaSeamsFor(media, {
          ...capture,
          loadModelPhoto: () => Promise.reject(new Error('no phone photos in this test')),
        }),
      });
      const query: typeof repair.money.query = (...asked) =>
        pinRefused ? Promise.reject(new DomainError('PIN_REFUSED')) : repair.money.query(...asked);
      return { ...repair, money: { ...repair.money, query } };
    },
  });
  if (readsBeyondThePhone) vi.spyOn(target.app.person, 'status').mockReturnValue('open');
  await signIn(shown, target.userId);
  await work(shown);
  const lock = async (): Promise<void> => {
    clock.advance((IDLE_SECONDS + 1) * 1000);
    await act(async () => {
      timer.fire();
    });
    await settle();
  };
  return { shown, controller: controller!, lock };
}

async function signIn(shown: RenderResult, userId: string): Promise<void> {
  fireOn(shown, `switcher-user-${userId}`);
  await settle();
  expect(await submitPin(shown, TEST_PIN)).toBe(true);
  await waitUntil(() => shown.query('switcher-screen') === null);
  await settle();
  await declinePractice(shown);
}

const lockSays = (shown: RenderResult): string =>
  textsIn(shown.get('switcher-lock-banner')).join(' ');

describe('a count half typed when the phone locks', () => {
  test('is as it was after the same person signs in', async () => {
    const { shown } = await lockedAfter(halfCount);
    fireOn(shown, `switcher-user-${fixture!.userId}`);
    await settle();
    expect(await submitPin(shown, TEST_PIN)).toBe(true);
    await settle();
    expect(shown.get(COUNTED).props['value']).toMatch(/125.?000/);
    expect(shown.query('switcher-screen')).toBeNull();
    expect(shown.query('held-app')).toBeNull();
    // And goes on with this sign-in's own screens: back asks about it as before.
    await act(async () => {
      expect(__emitHardwareBack()).toBe(true);
    });
    await settle();
    expect(shown.get('money.count.discard')).not.toBeNull();
    await press(shown, 'money.count.discard.cancel');
    // Saved from where it was left, as this sign-in's own work: a drawer's first count shows what is
    // written down as its opening money, then a second press saves it.
    await press(shown, 'money.count.primary');
    expect(await waitUntil(() => shown.query(COUNTED) === null)).toBe(true);
    await press(shown, 'money.count.primary');
    expect(await waitUntil(() => shown.query('money.count.primary') === null)).toBe(true);
    const counts = await fixture!.app.db.db
      .selectFrom('operations')
      .select(['userId', 'type'])
      .where('type', 'like', 'money.%count%')
      .execute();
    expect(counts.map(({ userId }) => userId)).toEqual([fixture!.userId]);
  });

  test('is out of sight, to a screen reader and to back, until then', async () => {
    const { shown } = await lockedAfter(halfCount);
    expect(lockSays(shown)).toContain('Pekerjaan Anda tetap aman');
    const held = shown.get('held-app');
    expect(shown.styleOf('held-app')['display']).toBe('none');
    expect(held.props['accessibilityElementsHidden']).toBe(true);
    expect(held.props['importantForAccessibility']).toBe('no-hide-descendants');
    // Back on the lock does nothing, there or behind it.
    expect(__emitHardwareBack()).toBe(true);
    await settle();
    expect(shown.query('switcher-lock-banner')).not.toBeNull();
    expect(shown.get(COUNTED).props['value']).toMatch(/125.?000/);
    expect(shown.query('money.count.discard')).toBeNull();
  });

  test('is gone once anyone else signs in, and for its writer after them', async () => {
    const { shown, controller } = await lockedAfter(halfCount);
    await signIn(shown, SECOND_USER_ID);
    expect(shown.query('held-app')).toBeNull();
    expect(shown.query(COUNTED)).toBeNull();
    await act(async () => controller.lockNow());
    await settle();
    await signIn(shown, fixture!.userId);
    expect(shown.query(COUNTED)).toBeNull();
  });

  test('is not kept for someone who reads more than this phone holds, and the lock says so', async () => {
    const { shown } = await lockedAfter(halfCount, true);
    expect(shown.query('held-app')).toBeNull();
    expect(shown.query(COUNTED)).toBeNull();
    expect(lockSays(shown)).not.toContain('aman');
  });
});

test('a PIN being changed is not kept behind the lock: its person comes back to Settings', async () => {
  const { shown } = await lockedAfter(async (open) => {
    await press(open, 'ui.avatarButton');
    await press(open, 'shell-open-settings');
    await press(open, 'settings-change-pin');
    expect(open.query('change-pin-screen')).not.toBeNull();
  });
  expect(shown.query('held-app')).not.toBeNull();
  expect(shown.query('change-pin-screen')).toBeNull();
  expect(lockSays(shown)).not.toContain('aman');
  await signIn(shown, fixture!.userId);
  expect(shown.query('settings-change-pin')).not.toBeNull();
});

test('the phone falls silent at the lock, and may sound again once someone is in', async () => {
  const hush = vi.fn();
  const voiceDeck = {
    play: vi.fn(),
    pause: vi.fn(),
    state: () => ({ uri: null, playing: false, progress: 0, ended: false }),
    subscribe: () => () => undefined,
    hush,
    quietFor: (recorder: VoiceRecorder) => recorder,
  };
  const { shown } = await lockedAfter(async (open) => {
    (open as MountedRoot).rerenderRoot({ voiceDeck });
    await settle();
    expect(hush).toHaveBeenLastCalledWith(false);
  });
  expect(hush).toHaveBeenLastCalledWith(true);
  await signIn(shown, fixture!.userId);
  expect(hush).toHaveBeenLastCalledWith(false);
});

describe('a notification tapped over a half typed count', () => {
  const asks = (shown: RenderResult): boolean => shown.query('money.count.discard') !== null;
  const servisan = (shown: RenderResult): boolean => shown.query('repair.ticket') !== null;

  test('asks first; staying drops the tap, leaving opens its servisan', async () => {
    const { shown } = await workingAfter(halfCount);
    await tapServisan();
    expect([asks(shown), servisan(shown)]).toEqual([true, false]);
    await press(shown, 'money.count.discard.cancel');
    expect([asks(shown), servisan(shown)]).toEqual([false, false]);
    expect(shown.get(COUNTED).props['value']).toMatch(/125.?000/);

    await tapServisan();
    await press(shown, 'money.count.discard.confirm');
    expect(await waitUntil(() => servisan(shown))).toBe(true);
    expect(shown.query(COUNTED)).toBeNull();
  });

  test('asks nothing of a count nobody typed in', async () => {
    const { shown } = await workingAfter(async (open) => {
      await press(open, 'shell-tabs.kas');
      await press(open, 'money.kas.count');
      expect(await waitUntil(() => open.query(COUNTED) !== null)).toBe(true);
    });
    await tapServisan();
    expect(asks(shown)).toBe(false);
    expect(await waitUntil(() => servisan(shown))).toBe(true);
  });

  test('asks after the PIN when the tap came while the phone was locked', async () => {
    const { shown } = await lockedAfter(halfCount);
    await tapServisan();
    await signIn(shown, fixture!.userId);
    expect(await waitUntil(() => asks(shown))).toBe(true);
    expect(servisan(shown)).toBe(false);
    expect(shown.get(COUNTED).props['value']).toMatch(/125.?000/);
  });

  test('asks in view, also from Status data over the count', async () => {
    const { shown } = await workingAfter(async (open) => {
      await halfCount(open);
      await press(open, 'ui.syncChip');
      expect(open.query('sync-status-screen')).not.toBeNull();
    });
    await tapServisan();
    expect(shown.query('sync-status-screen')).toBeNull();
    expect([asks(shown), servisan(shown)]).toEqual([true, false]);
  });
});

test.each([
  ['Cari', 'everywhere.open', 'everywhere.field.field'],
  ['the account menu', 'ui.avatarButton', 'account-menu'],
])('a tapped notification shows its servisan, not %s', async (_name, opener, over) => {
  const { shown } = await workingAfter(async (open) => {
    await press(open, 'shell-tabs.kas');
    await press(open, opener);
    expect(open.query(over)).not.toBeNull();
  });
  await tapServisan();
  expect(await waitUntil(() => shown.query('repair.ticket') !== null)).toBe(true);
  expect(shown.query(over)).toBeNull();
});

test('Absen opened after the PIN leaves the half typed count as it was', async () => {
  const { shown } = await lockedAfter(halfCount, false, [...COUNTER, PAY_PERMISSION.clock]);
  await signIn(shown, fixture!.userId);
  await press(shown, 'pay.clockAsk.confirm');
  expect(await waitUntil(() => shown.query('pay.clock') !== null)).toBe(true);
  expect(shown.styleOf('shell-home-surface')['display']).toBe('none');
  // Status data from there and back changes nothing either.
  await press(shown, 'ui.syncChip');
  await act(async () => {
    expect(__emitHardwareBack()).toBe(true);
  });
  await settle();
  expect(shown.query('pay.clock')).not.toBeNull();
  await act(async () => {
    expect(__emitHardwareBack()).toBe(true);
  });
  await settle();
  expect(shown.query('pay.clock')).toBeNull();
  expect(shown.get(COUNTED).props['value']).toMatch(/125.?000/);
});

test('the lock does not promise the work is safe over a page it throws away', async () => {
  const { shown } = await lockedAfter(
    async (open) => {
      // The list is asked of the server, which does not answer here.
      (open as MountedRoot).rerenderRoot({
        staffAdmin: {} as NonNullable<RootProps['staffAdmin']>,
      });
      await settle();
      await press(open, 'ui.avatarButton');
      await press(open, 'account-menu-team');
      await press(open, 'team.staff.people');
      expect(await waitUntil(() => open.query('staff-list') !== null)).toBe(true);
    },
    false,
    [...COUNTER, AUTH_PERMISSION.userCreate],
  );
  expect(shown.query('held-app')).not.toBeNull();
  expect(lockSays(shown)).not.toContain('aman');
});

test('"Masuk lagi" after a refused PIN brings its person back to the place it was pressed on', async () => {
  const { shown, controller } = await workingAfter(async (open) => {
    // Their PIN was taken when they signed in, and is refused now: it was changed elsewhere.
    pinRefused = true;
    await press(open, 'shell-tabs.kas');
  }, true);
  await press(shown, 'money.kas.positions');
  await press(shown, 'money.positions.error.signInAgain');
  expect(await waitUntil(() => controller.snapshot().locked)).toBe(true);
  // What was read beyond the phone is let go all the same.
  expect(shown.query('held-app')).toBeNull();
  const kasOpen = (): boolean =>
    shown.get('shell-tabs.kas').props['accessibilityState']?.selected === true;
  pinRefused = false;
  await signIn(shown, fixture!.userId);
  expect(await waitUntil(kasOpen)).toBe(true);
});

test('someone moved to another store can register the phone again from the lock', async () => {
  const { shown, controller } = await workingAfter(async () => undefined);
  await sql`UPDATE users_directory SET status = 'deactivated'`.execute(fixture!.app.db.db);
  await act(async () => controller.refresh());
  await settle();
  expect(controller.snapshot()).toMatchObject({ locked: true, lockReason: 'removed', users: [] });
  await press(shown, 'switcher-empty.cta');
  expect(shown.query('enrollment-screen')).not.toBeNull();
});
