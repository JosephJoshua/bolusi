// "Siapkan toko": who is missing among the store's people (the rest is read from the store's own
// records, tested on a real store in apps/mobile StoreSetupList.test.tsx).
import type { StaffDirectory, StaffMember, StaffRole } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { describe, expect, it } from 'vitest';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import {
  inSetupOrder,
  isLaterStep,
  missingStaffSteps,
  rolesWithoutLimits,
  setupTitle,
} from '../src/repair/store-setup.js';

const zero = { perRecord: 0, perDay: 0 };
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
    expect(missingStaffSteps(store({ perRecord: 1, perDay: 1 }, manager), owner, true)).toEqual([]);
    expect(missingStaffSteps(store(zero, person('k', 'cashier')), owner, true)).toEqual([]);
    expect(missingStaffSteps(store(zero, manager), owner, false)).toEqual([]);
  });

  it('names the jabatan whose limits are still unset, a made one too', () => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    const directory: StaffDirectory = {
      roles: [role('manager', { perRecord: 1, perDay: 1 }), role('Kasir senior', zero)],
      members: [
        person('owner', 'store_owner'),
        person('m', 'manager'),
        person('k', 'Kasir senior'),
      ],
    };
    const roles = rolesWithoutLimits(directory, owner);
    expect(roles).toEqual(['Kasir senior']);
    expect(setupTitle('limits', roles)).toBe('Atur batas Kasir senior');
    expect(setupTitle('limits', ['manager'])).toBe('Atur batas Manajer');
  });
});

it('the steps a first day needs come before those that can wait', () => {
  const steps = inSetupOrder(['terms', 'limits', 'cash', 'items', 'slipHeader']);
  expect(steps).toEqual(['slipHeader', 'items', 'cash', 'limits', 'terms']);
  expect(steps.filter(isLaterStep)).toEqual(['limits', 'terms']);
});
