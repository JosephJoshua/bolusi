// The staff composition: every change is made as the signed-in owner for this device's store, and the
// directory is refreshed after the server took it, so "Karyawan" re-reads the server's answer.
import { StaffAdminError, staffAdminFailure, type StaffAdminPort } from '@bolusi/core';
import { describe, expect, test, vi } from 'vitest';

import { createStaffControls } from './staff.js';

function port(): StaffAdminPort {
  return {
    listDevices: vi.fn(() => Promise.resolve([])),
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

const EMPTY = { roles: [], members: [] };

describe('createStaffControls', () => {
  test('acts as the signed-in owner in this store, then refreshes the directory', async () => {
    const admin = port();
    const order: string[] = [];
    vi.mocked(admin.create).mockImplementation(() => {
      order.push('server');
      return Promise.resolve({ userId: 'u-new' });
    });
    const controls = createStaffControls({
      port: admin,
      tenantAdmin: false,
      canSetLimits: false,
      load: () => Promise.resolve(EMPTY),
      loadStores: () => Promise.resolve({ homeStoreId: 's-1', stores: [] }),
      loadIdleLock: () => Promise.resolve(300),
      context: () => ({ actingUserId: 'u-owner', storeId: 's-1' }),
      refreshDirectory: () => {
        order.push('refresh');
        return Promise.resolve();
      },
    });

    await expect(controls.onCreate({ name: 'Rina', roleIds: ['r-cashier'] })).resolves.toEqual({
      userId: 'u-new',
    });
    expect(admin.create).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      storeId: 's-1',
      name: 'Rina',
      roleIds: ['r-cashier'],
    });
    expect(order).toEqual(['server', 'refresh']);

    await controls.onUpdate('u-1', { roleIds: ['r-tech'] });
    expect(admin.update).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      userId: 'u-1',
      roleIds: ['r-tech'],
    });
    await controls.onSetActive('u-1', false);
    expect(admin.setActive).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      userId: 'u-1',
      active: false,
    });

    const limits = { priceDrop: 50_000, refund: 0, credit: 100_000, stockLoss: 0, advance: 0 };
    await controls.onSetLimits('r-manager', limits);
    expect(admin.setLimits).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      storeId: 's-1',
      roleId: 'r-manager',
      limits,
    });
    expect(order).toEqual(['server', 'refresh', 'refresh', 'refresh', 'refresh']);

    await expect(controls.onCreateRole('Kasir senior', 'r-cashier')).resolves.toEqual({
      roleId: 'r-new',
    });
    expect(admin.createRole).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      name: 'Kasir senior',
      copyFromRoleId: 'r-cashier',
    });
    await controls.onUpdateRole('r-new', { limited: true });
    expect(admin.updateRole).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      roleId: 'r-new',
      limited: true,
    });
    await controls.onDeleteRole('r-new');
    expect(admin.deleteRole).toHaveBeenCalledWith({ actingUserId: 'u-owner', roleId: 'r-new' });
    expect(order.filter((step) => step === 'refresh')).toHaveLength(7);

    await expect(controls.onAddStore('Gudang Jakarta', 'warehouse_only')).resolves.toEqual({
      storeId: 's-new',
    });
    expect(admin.addStore).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      name: 'Gudang Jakarta',
      kind: 'warehouse_only',
    });
    await controls.onRenameStore('s-1', 'Toko Abepura');
    expect(admin.renameStore).toHaveBeenCalledWith({
      actingUserId: 'u-owner',
      storeId: 's-1',
      name: 'Toko Abepura',
    });
    await controls.idleLock.set(900);
    expect(admin.setIdleLock).toHaveBeenCalledWith({ actingUserId: 'u-owner', seconds: 900 });
    expect(order.filter((step) => step === 'refresh')).toHaveLength(10);
  });

  test('a refused change is not followed by a refresh, and a failed refresh does not undo a change', async () => {
    const admin = port();
    vi.mocked(admin.update).mockRejectedValueOnce(new StaffAdminError('offline'));
    const refreshDirectory = vi.fn(() => Promise.reject(new Error('sync down')));
    const controls = createStaffControls({
      port: admin,
      tenantAdmin: true,
      canSetLimits: true,
      load: () => Promise.resolve(EMPTY),
      loadStores: () => Promise.resolve({ homeStoreId: 's-1', stores: [] }),
      loadIdleLock: () => Promise.resolve(300),
      context: () => ({ actingUserId: 'u-owner', storeId: 's-1' }),
      refreshDirectory,
    });

    const refused = await controls.onUpdate('u-1', { name: 'X' }).catch((e: unknown) => e);
    expect(staffAdminFailure(refused)).toBe('offline');
    expect(refreshDirectory).not.toHaveBeenCalled();

    await expect(controls.onSetActive('u-1', true)).resolves.toBeUndefined();
    expect(refreshDirectory).toHaveBeenCalledTimes(1);
  });

  test('with nobody signed in nothing is sent', async () => {
    const admin = port();
    const controls = createStaffControls({
      port: admin,
      tenantAdmin: false,
      canSetLimits: false,
      load: () => Promise.resolve(EMPTY),
      loadStores: () => Promise.resolve({ homeStoreId: 's-1', stores: [] }),
      loadIdleLock: () => Promise.resolve(300),
      context: () => null,
      refreshDirectory: () => Promise.resolve(),
    });
    await expect(controls.onSetActive('u-1', false)).rejects.toBeInstanceOf(StaffAdminError);
    expect(admin.setActive).not.toHaveBeenCalled();
  });

  test('reads where people work only in a business with more than one store', async () => {
    const admin = port();
    const store = (id: string) => ({ id, name: id });
    let stores = [store('s-1')];
    const controls = createStaffControls({
      port: admin,
      tenantAdmin: false,
      canSetLimits: false,
      load: () => Promise.resolve(EMPTY),
      loadStores: () => Promise.resolve({ homeStoreId: 's-1', stores }),
      loadIdleLock: () => Promise.resolve(300),
      context: () => ({ actingUserId: 'u-owner', storeId: 's-1' }),
      refreshDirectory: () => Promise.resolve(),
    });
    await expect(controls.workplaces()).resolves.toBeNull();
    expect(admin.workplaces).not.toHaveBeenCalled();

    stores = [store('s-1'), store('s-2')];
    await expect(controls.workplaces()).resolves.toEqual({
      stores: [],
      people: [],
      homeStoreId: 's-1',
    });
    expect(admin.workplaces).toHaveBeenCalledWith({ actingUserId: 'u-owner' });
  });
});
