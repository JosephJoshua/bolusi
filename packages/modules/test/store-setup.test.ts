// "Siapkan toko": who is missing among the store's people (the rest is read from the store's own
// records, tested on a real store in apps/mobile StoreSetupList.test.tsx).
import type { StaffDirectory, StaffMember, StaffRole } from '@bolusi/core';
import { describe, expect, it } from 'vitest';

import { missingStaffSteps } from '../src/repair/store-setup.js';

const zero = { priceDrop: 0, refund: 0, credit: 0, stockLoss: 0, advance: 0 };
const role = (id: string, limits: StaffRole['limits']): StaffRole => ({
  id,
  key: id as StaffRole['key'],
  custom: false,
  permissionIds: [],
  ownerRole: id === 'store_owner',
  limits,
});
const person = (id: string, roleId: string, active = true): StaffMember => ({
  id,
  name: id,
  active,
  roleKeys: [roleId],
  roleIds: [roleId],
  owner: roleId === 'store_owner',
  hasPin: true,
});
const store = (limits: StaffRole['limits'], ...members: StaffMember[]): StaffDirectory => ({
  roles: [role('manager', limits), role('cashier', null), role('store_owner', null)],
  members: [person('owner', 'store_owner'), ...members],
});
const owner = { userId: 'owner', tenantAdmin: true };

describe('the people a new store still lacks', () => {
  it('asks for staff while only owners, or people who left, are listed', () => {
    const only = store(zero, person('co', 'store_owner'), person('left', 'cashier', false));
    expect(missingStaffSteps(only, owner, true)).toEqual(['staff']);
  });

  it('asks for limits only while someone works as a Manajer at Rp 0', () => {
    const manager = person('m', 'manager');
    expect(missingStaffSteps(store(zero, manager), owner, true)).toEqual(['limits']);
    expect(missingStaffSteps(store({ ...zero, priceDrop: 1 }, manager), owner, true)).toEqual([]);
    expect(missingStaffSteps(store(zero, person('k', 'cashier')), owner, true)).toEqual([]);
    expect(missingStaffSteps(store(zero, manager), owner, false)).toEqual([]);
  });
});
