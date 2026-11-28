/**
 * A phone enrolled as someone's own knows it in that first session, not only after a restart
 * (Android QA batch 3): enrolment records whose phone it is after the session controller was made,
 * so the controller reads it again with the roster.
 */
import { PERSONAL_USER_META_KEY, writeMeta } from '@bolusi/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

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

import type { RenderResult } from '../../../packages/ui/test/render.js';
import type { AppSessionController } from '@bolusi/device/bootstrap/session';
import {
  bootFixture,
  closeClientDb,
  enrolledDevice,
  mountRoot,
  seedDirectory,
  settle,
  type Fixture,
} from './live-shell-support.js';

let fixture: Fixture | null = null;
let screen: RenderResult | null = null;

beforeEach(async () => {
  await closeClientDb();
});

afterEach(async () => {
  screen?.unmount();
  screen = null;
  await fixture?.close();
  fixture = null;
  await closeClientDb();
});

test('a phone enrolled as its owner’s own counts as personal once the roster is read again', async () => {
  fixture = await bootFixture();
  await enrolledDevice(fixture);
  await seedDirectory(fixture);
  let controller: AppSessionController | null = null;
  screen = await mountRoot(fixture, {
    onSessionController: (c) => {
      controller = c;
    },
  });
  await settle();
  expect(controller!.snapshot().personalDevice).toBe(false);

  // Enrolment as "Saya" records whose phone it is, then refreshes the roster.
  await writeMeta(fixture.app.db.db, PERSONAL_USER_META_KEY, fixture.userId);
  await controller!.refresh();
  expect(controller!.snapshot().personalDevice).toBe(true);
});
