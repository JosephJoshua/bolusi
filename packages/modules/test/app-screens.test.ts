// The app's screens by name (src/repair/app-screens.ts): who may open each, as the menus have it.
import { describe, expect, test } from 'vitest';

import { AUTH_PERMISSION } from '@bolusi/core';
import { APP_SCREENS, type AppScreen, type StoreKind } from '@bolusi/schemas';

import { openScreens, screenOpener } from '../src/repair/index.js';
import { PRESET_ROLE_ABILITIES, permissionsFor } from '../src/role-abilities.js';

type Preset = keyof typeof PRESET_ROLE_ABILITIES | 'owner';

const holder = (preset: Preset, storeKind: StoreKind = 'store', visiting = false) => {
  const held =
    preset === 'owner' ? null : new Set(permissionsFor(new Set(PRESET_ROLE_ABILITIES[preset])));
  return { hasPermission: (id: string) => held === null || held.has(id), storeKind, visiting };
};
const opened = (...args: Parameters<typeof holder>): AppScreen[] => {
  const open = openScreens(holder(...args));
  return APP_SCREENS.filter((screen) => open.has(screen));
};

describe('openScreens', () => {
  test('an owner opens every screen but Mulai and the pay they set themselves', () => {
    expect(APP_SCREENS.filter((screen) => !opened('owner').includes(screen))).toEqual([
      'start',
      'ownPay',
    ]);
  });

  test('a cashier opens the counter’s screens and nothing of the owner’s', () => {
    const cashier = opened('cashier');
    expect(cashier).toEqual(expect.arrayContaining(['start', 'sale', 'board', 'intake', 'kas']));
    for (const screen of [
      'reports',
      'payroll',
      'audit',
      'staff',
      'limits',
      'roles',
      'stores',
      'devices',
      'aiLimits',
    ] as const) {
      expect(cashier).not.toContain(screen);
    }
  });

  test('a store owner sets their staff’s limits, and the AI limit is the main owner’s', () => {
    // A store owner holds all but what only the main owner does (roles).
    const open = openScreens({
      hasPermission: (id) => id !== AUTH_PERMISSION.roleManage,
      storeKind: 'store',
      visiting: false,
    });
    expect(open.has('limits')).toBe(true);
    expect(open.has('aiLimits')).toBe(false);
  });

  test('an accountant opens Laporan and none of the records behind it', () => {
    const accountant = opened('accountant');
    expect(accountant).toContain('reports');
    for (const screen of [
      'overview',
      'kas',
      'sale',
      'board',
      'stock',
      'payroll',
      'staff',
    ] as const) {
      expect(accountant).not.toContain(screen);
    }
  });

  test('a Gudang has no counter, and a visited store takes no work and lends no staff pages', () => {
    const gudang = opened('owner', 'warehouse_only');
    expect(gudang).toContain('stock');
    for (const screen of ['sale', 'board', 'intake'] as const) {
      expect(gudang).not.toContain(screen);
    }
    const visited = opened('owner', 'store', true);
    expect(visited).toContain('board');
    for (const screen of ['intake', 'staff', 'staffPins', 'limits', 'roles'] as const) {
      expect(visited).not.toContain(screen);
    }
  });

  test('a button opens only what the person may open now', () => {
    const opens: AppScreen[] = [];
    const of = (preset: Preset) => screenOpener(holder(preset), (screen) => opens.push(screen));
    expect(of('cashier')('stores')).toBeUndefined();
    of('owner')('stores')?.();
    expect(opens).toEqual(['stores']);
  });
});
