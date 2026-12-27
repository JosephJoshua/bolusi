// Composes "Perangkat" (owner decision 2026-11-25): the server's list of devices, blocking one
// and taking this one to another store, made as the signed-in owner. Online only, like "Karyawan". NODE-SAFE.
import { StaffAdminError, staffAdminFailure, type StaffAdminPort } from '@bolusi/core';

import { deviceList, type DeviceList, type StillHere } from '../models/devices/model.js';

import { leaveStore, type LeavingDevice } from './leave-store.js';
import type { AppSessionController } from './session.js';

export interface DeviceControls {
  /** This store's devices, as the server has them now. REJECTS with a `StaffAdminError`. */
  readonly load: () => Promise<DeviceList>;
  /** Block a device; resolves once the server did. REJECTS with a `StaffAdminError`. */
  readonly block: (deviceId: string) => Promise<void>;
  /** Approve or refuse a browser someone asked for. REJECTS with a `StaffAdminError`. */
  readonly decide: (requestId: string, approve: boolean) => Promise<void>;
  /**
   * End this device's registration here, so it erases itself and can be set up at another store.
   * Resolves with what only this device still holds, and then nothing was done; none of it once it
   * left. REJECTS with a `StaffAdminError`.
   */
  readonly move: () => Promise<StillHere>;
}

export interface DeviceControlsDeps {
  readonly port: StaffAdminPort;
  /** Who acts and for which store, and the store's people (for the phones set up as someone's own). */
  readonly session: Pick<AppSessionController, 'staffContext' | 'listStaff'>;
  /** The device this list is open on. */
  readonly thisDeviceId: string;
  /** What the server calls the device in hand, told with each list. */
  readonly onOwnName?: ((name: string | null) => Promise<void>) | undefined;
  /** What leaving a store needs of this device (leave-store.ts); absent where it is not moved. */
  readonly leaving?: LeavingDevice | undefined;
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
        deps.leaving === undefined
          ? devices.map((device) => ({ ...device, mayMove: false }))
          : devices,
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
    move: async () => {
      const { actingUserId } = context();
      if (deps.leaving === undefined) throw new StaffAdminError('denied');
      return leaveStore(deps.leaving, () => deps.port.leaveStore({ actingUserId }));
    },
    decide: async (requestId, approve) => {
      const { actingUserId } = context();
      await deps.port.decideDeviceRequest({ actingUserId, requestId, approve });
    },
  };
}
