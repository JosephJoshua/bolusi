// "Perangkat" composition: the list and a block are made as the signed-in owner, and this device
// can never block itself from here.
import {
  StaffAdminError,
  staffAdminFailure,
  type StaffAdminPort,
  type StaffDirectory,
} from '@bolusi/core';
import { describe, expect, test, vi } from 'vitest';

import { createDeviceControls } from './devices.js';

function port(): StaffAdminPort {
  return {
    listDevices: vi.fn(() =>
      Promise.resolve([
        {
          id: 'd-1',
          name: 'HP Ani',
          storeId: 's-1',
          blocked: false,
          blockedAt: null,
          personalUserId: 'u-ani',
          lastSyncAt: 1,
          lastSeenAt: 1,
        },
      ]),
    ),
    blockDevice: vi.fn(() => Promise.resolve()),
    create: vi.fn(() => Promise.resolve({ userId: 'u-new' })),
    update: vi.fn(() => Promise.resolve()),
    setActive: vi.fn(() => Promise.resolve()),
    setLimits: vi.fn(() => Promise.resolve()),
    renameDevice: vi.fn(() => Promise.resolve()),
    createRole: vi.fn(() => Promise.resolve({ roleId: 'r-new' })),
    updateRole: vi.fn(() => Promise.resolve()),
    deleteRole: vi.fn(() => Promise.resolve()),
    addStore: vi.fn(() => Promise.resolve({ storeId: 's-new' })),
    renameStore: vi.fn(() => Promise.resolve()),
    setApprovalPin: vi.fn(() => Promise.resolve()),
    approvalPinSet: vi.fn(() => Promise.resolve({ set: false, ownPhone: false })),
    clearApprovalPin: vi.fn(() => Promise.resolve()),
    changePassword: vi.fn(() => Promise.resolve()),
    unsyncedDevices: vi.fn(() => Promise.resolve([])),
    heldWork: vi.fn(() => Promise.resolve([])),
    decideHeldWork: vi.fn(() => Promise.resolve({ accepted: 0, declined: 0, refused: [] })),
  };
}

const CONTEXT = { actingUserId: 'u-owner', storeId: 's-1' };

function session(context: typeof CONTEXT | null) {
  return {
    staffContext: () => context,
    listStaff: () =>
      Promise.resolve({
        roles: [],
        members: [{ id: 'u-ani', name: 'Ani' }],
      } as unknown as StaffDirectory),
  };
}

describe('createDeviceControls', () => {
  test('loads as the owner and names the personal phones', async () => {
    const admin = port();
    const controls = createDeviceControls({
      port: admin,
      session: session(CONTEXT),
      thisDeviceId: 'd-this',
      now: () => 2,
    });
    const list = await controls.load();
    expect(admin.listDevices).toHaveBeenCalledWith({ actingUserId: 'u-owner' });
    expect(list.active[0]?.detail).toMatch(/^HP pribadi Ani/);
  });

  test('blocks as the owner, and refuses this device without asking the server', async () => {
    const admin = port();
    const controls = createDeviceControls({
      port: admin,
      session: session(CONTEXT),
      thisDeviceId: 'd-this',
      now: () => 0,
    });
    await controls.block('d-1');
    expect(admin.blockDevice).toHaveBeenCalledWith({ actingUserId: 'u-owner', deviceId: 'd-1' });

    const refused = await controls.block('d-this').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(StaffAdminError);
    expect(staffAdminFailure(refused)).toBe('denied');
    expect(admin.blockDevice).toHaveBeenCalledTimes(1);
  });

  test('with no session nothing is sent', async () => {
    const admin = port();
    const controls = createDeviceControls({
      port: admin,
      session: session(null),
      thisDeviceId: 'd-this',
      now: () => 0,
    });
    await expect(controls.load()).rejects.toBeInstanceOf(StaffAdminError);
    await expect(controls.block('d-1')).rejects.toBeInstanceOf(StaffAdminError);
    expect(admin.listDevices).not.toHaveBeenCalled();
    expect(admin.blockDevice).not.toHaveBeenCalled();
  });
});
