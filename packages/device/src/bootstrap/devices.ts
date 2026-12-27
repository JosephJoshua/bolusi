// Composes "Perangkat" (owner decision 2026-11-25): the server's list of this store's devices, and
// blocking one, both made as the signed-in owner. Online only, like "Karyawan". NODE-SAFE.
import { StaffAdminError, staffAdminFailure, type StaffAdminPort } from '@bolusi/core';

import { deviceList, type DeviceList } from '../models/devices/model.js';

import type { AppSessionController } from './session.js';

export interface DeviceControls {
  /** This store's devices, as the server has them now. REJECTS with a `StaffAdminError`. */
  readonly load: () => Promise<DeviceList>;
  /** Block a device; resolves once the server did. REJECTS with a `StaffAdminError`. */
  readonly block: (deviceId: string) => Promise<void>;
  /** Approve or refuse a browser someone asked for. REJECTS with a `StaffAdminError`. */
  readonly decide: (requestId: string, approve: boolean) => Promise<void>;
}

export interface DeviceControlsDeps {
  readonly port: StaffAdminPort;
  /** Who acts and for which store, and the store's people (for the phones set up as someone's own). */
  readonly session: Pick<AppSessionController, 'staffContext' | 'listStaff'>;
  /** The device this list is open on. */
  readonly thisDeviceId: string;
  /** What the server calls the device in hand, told with each list. */
  readonly onOwnName?: ((name: string | null) => Promise<void>) | undefined;
  readonly now: () => number;
}

export function createDeviceControls(deps: DeviceControlsDeps): DeviceControls {
  const context = () => {
    const current = deps.session.staffContext();
    // Unreachable from the screen (it is behind a session), so never sent anonymously.
    if (current === null) throw new StaffAdminError('denied');
    return current;
  };
  return {
    load: async () => {
      const { actingUserId, storeId } = context();
      const [devices, directory, requests] = await Promise.all([
        deps.port.listDevices({ actingUserId }),
        deps.session.listStaff(),
        // Someone who may not register devices decides none: they see no requests.
        deps.port.listDeviceRequests({ actingUserId }).catch((error: unknown) => {
          if (staffAdminFailure(error) === 'denied') return [];
          throw error;
        }),
      ]);
      const own = devices.find((device) => device.id === deps.thisDeviceId);
      if (own !== undefined) await deps.onOwnName?.(own.name);
      const names = new Map(directory.members.map((member) => [member.id, member.name]));
      return deviceList(
        devices,
        {
          storeId,
          thisDeviceId: deps.thisDeviceId,
          names,
          now: deps.now(),
        },
        requests,
      );
    },
    block: async (deviceId) => {
      const { actingUserId } = context();
      // Blocking the device in hand would erase it under the owner; another device does that.
      if (deviceId === deps.thisDeviceId) throw new StaffAdminError('denied');
      await deps.port.blockDevice({ actingUserId, deviceId });
    },
    decide: async (requestId, approve) => {
      const { actingUserId } = context();
      await deps.port.decideDeviceRequest({ actingUserId, requestId, approve });
    },
  };
}
