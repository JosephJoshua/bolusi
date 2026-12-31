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
          storeName: 'Toko',
          personalUserName: null,
          mayMove: false,
          lastSyncAt: 1,
          lastSeenAt: 1,
        },
      ]),
    ),
    blockDevice: vi.fn(() => Promise.resolve()),
    leaveStore: vi.fn(() => Promise.resolve()),
    webLogin: vi.fn(() => Promise.resolve({ loginIdentifier: null })),
    setWebLogin: vi.fn(() => Promise.resolve()),
    clearWebLogin: vi.fn(() => Promise.resolve()),
    listDeviceRequests: vi.fn(() => Promise.resolve([])),
    decideDeviceRequest: vi.fn(() => Promise.resolve()),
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
    storeClosing: vi.fn(() => Promise.reject(new Error('not asked here'))),
    closeStore: vi.fn(() => Promise.reject(new Error('not asked here'))),
    reopenStore: vi.fn(() => Promise.resolve()),
    setIdleLock: vi.fn(() => Promise.resolve()),
    missedRepairs: vi.fn(() => Promise.reject(new Error('not asked here'))),
    missedRepairPhoto: vi.fn(() => Promise.reject(new Error('not asked here'))),
    decideMissedRepair: vi.fn(() => Promise.resolve()),
    reportLink: vi.fn(() => Promise.reject(new Error('not asked here'))),
    setApprovalPin: vi.fn(() => Promise.resolve()),
    approvalPinSet: vi.fn(() => Promise.resolve({ set: false, ownPhone: false })),
    clearApprovalPin: vi.fn(() => Promise.resolve()),
    changePassword: vi.fn(() => Promise.resolve()),
    forgottenPin: vi.fn(() => Promise.resolve({ timestamp: 0, deviceId: '', seq: 0 })),
    beforeLeaving: vi.fn(() => Promise.resolve({ devices: [], holds: [] })),
    workplaces: vi.fn(() => Promise.resolve({ stores: [], people: [] })),
    heldWork: vi.fn(() => Promise.resolve([])),
    decideHeldWork: vi.fn(() => Promise.resolve({ accepted: 0, declined: 0, refused: [] })),
    auditLog: vi.fn(() => Promise.resolve({ entries: [], next: null, stores: [], people: [] })),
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
  test('tells what the server calls the device in hand', async () => {
    const onOwnName = vi.fn(() => Promise.resolve());
    const load = (thisDeviceId: string) =>
      createDeviceControls({
        port: port(),
        session: session(CONTEXT),
        thisDeviceId,
        onOwnName,
        now: () => 2,
      }).load();
    await load('d-elsewhere');
    expect(onOwnName).not.toHaveBeenCalled();
    await load('d-1');
    expect(onOwnName).toHaveBeenCalledWith('HP Ani');
  });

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
    expect(list.active[0]?.detail).toMatch(/^Perangkat pribadi Ani/);
  });

  test('lists browsers waiting at this store, and decides them as the owner', async () => {
    const admin = port();
    const request = (id: string, storeId: string, requestedAt: number) => ({
      id,
      storeId,
      userId: 'u-rina',
      userName: 'Rina',
      deviceName: `Chrome ${id}`,
      requestedAt,
    });
    admin.listDeviceRequests = vi.fn(() =>
      Promise.resolve([
        request('r-1', 's-1', 1),
        request('r-2', 's-1', 2),
        request('r-3', 's-2', 3),
      ]),
    );
    const controls = createDeviceControls({
      port: admin,
      session: session(CONTEXT),
      thisDeviceId: 'd-this',
      now: () => 60_000,
    });
    const list = await controls.load();
    // This store's, latest first.
    expect(list.waiting.map((row) => row.id)).toEqual(['r-2', 'r-1']);
    expect(list.waiting[0]?.detail).toMatch(/Rina/);
    await controls.decide('r-1', true);
    expect(admin.decideDeviceRequest).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      requestId: 'r-1',
      approve: true,
    });
  });

  test('someone who may not decide sees no requests, and the list still loads', async () => {
    const admin = port();
    admin.listDeviceRequests = vi.fn(() => Promise.reject(new StaffAdminError('denied')));
    const controls = createDeviceControls({
      port: admin,
      session: session(CONTEXT),
      thisDeviceId: 'd-this',
      now: () => 2,
    });
    expect((await controls.load()).waiting).toEqual([]);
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
