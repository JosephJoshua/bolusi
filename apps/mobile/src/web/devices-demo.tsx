/**
 * "Perangkat" in the visual harness: the real `DevicesScreen` and the real list model over an
 * in-memory stand-in for the server. A block marks the device blocked, as the server's revoke does.
 */
import { StaffAdminError, type DeviceRequest, type RegisteredDevice } from '@bolusi/core';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import { deviceList } from '@bolusi/device/models/devices/model';
import { useState } from 'react';

import { DevicesScreen } from '../screens/settings/DevicesScreen.js';

const NOW = Date.UTC(2026, 10, 25, 2, 30);
const MIN = 60_000;

function device(
  overrides: Partial<RegisteredDevice> & { id: string; name: string },
): RegisteredDevice {
  return {
    storeId: 's-1',
    storeName: 'Toko Waisai',
    personalUserName: null,
    mayMove: overrides.id === 'd-this',
    blocked: false,
    blockedAt: null,
    personalUserId: null,
    lastSyncAt: NOW - 4 * MIN,
    lastSeenAt: NOW - 4 * MIN,
    ...overrides,
  };
}

export const DEVICES_DEMO: readonly RegisteredDevice[] = [
  device({ id: 'd-this', name: 'HP Kasir Depan', lastSyncAt: NOW - MIN }),
  device({ id: 'd-pc', name: 'Komputer Kasir', lastSyncAt: NOW - 2 * MIN }),
  device({
    id: 'd-ani',
    name: 'Samsung A15',
    personalUserId: 'u-ani',
    lastSyncAt: NOW - 3 * 60 * MIN,
  }),
  device({ id: 'd-tech', name: 'HP Teknisi Belakang', lastSyncAt: NOW - 2 * 24 * 60 * MIN }),
  device({ id: 'd-new', name: 'Oppo A58 Gudang', lastSyncAt: null }),
  device({
    id: 'd-abe-pc',
    name: 'Komputer Kasir',
    storeId: 's-2',
    storeName: 'Toko Abepura',
    lastSyncAt: NOW - 60 * MIN,
  }),
  device({
    id: 'd-abe-maria',
    name: 'Oppo A58',
    storeId: 's-2',
    storeName: 'Toko Abepura',
    personalUserId: 'u-maria',
    personalUserName: 'Maria Wanggai',
    lastSyncAt: NOW - 26 * 60 * MIN,
  }),
  device({
    id: 'd-lost',
    name: 'HP Kasir Lama',
    blocked: true,
    blockedAt: NOW - 5 * 24 * 60 * MIN,
  }),
];

const NAMES = new Map([['u-ani', 'Ani Koibur']]);

/** The in-memory server's controls: the list, a block, and deciding Rina's browser. */
export function createDemoDeviceControls({
  devices = DEVICES_DEMO,
  offline = false,
}: {
  readonly devices?: readonly RegisteredDevice[];
  readonly offline?: boolean;
} = {}): DeviceControls {
  let server = devices.map((d) => ({ ...d }));
  let requests: DeviceRequest[] = [
    {
      id: 'r-rina',
      storeId: 's-1',
      userId: 'u-rina',
      userName: 'Rina',
      deviceName: 'Chrome di Windows · Rina',
      requestedAt: NOW - 6 * 60_000,
    },
  ];
  return {
    load: () =>
      offline
        ? Promise.reject(new StaffAdminError('offline'))
        : Promise.resolve(
            deviceList(
              server,
              { storeId: 's-1', thisDeviceId: 'd-this', names: NAMES, now: NOW },
              requests,
            ),
          ),
    block: (deviceId: string) => {
      server = server.map((d) => (d.id === deviceId ? { ...d, blocked: true, blockedAt: NOW } : d));
      return Promise.resolve();
    },
    // As a phone that still holds work the server has not had.
    move: () => Promise.resolve({ unsent: 2, refused: 0 }),
    decide: (requestId: string) => {
      requests = requests.filter((request) => request.id !== requestId);
      return Promise.resolve();
    },
  };
}

export function DevicesDemo({
  devices = DEVICES_DEMO,
  offline = false,
}: {
  readonly devices?: readonly RegisteredDevice[];
  readonly offline?: boolean;
}): React.JSX.Element {
  const [controls] = useState(() => createDemoDeviceControls({ devices, offline }));
  return (
    <DevicesScreen
      load={controls.load}
      onBlock={controls.block}
      onDecide={controls.decide}
      onMove={controls.move}
      onClose={() => undefined}
    />
  );
}
