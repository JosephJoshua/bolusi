// The place map both shells draw from (src/repair/place-map.ts): each preset role's places and
// sections at each kind of store, so the PC sidebar and the phone tabs show the same.
import { describe, expect, test } from 'vitest';

import type { StoreKind } from '@bolusi/schemas';

import { placeMap, type Place } from '../src/repair/place-map.js';
import { PRESET_ROLE_ABILITIES, permissionsFor } from '../src/role-abilities.js';

type Preset = keyof typeof PRESET_ROLE_ABILITIES | 'owner';

function runtimeOf(preset: Preset) {
  const held =
    preset === 'owner' ? null : new Set(permissionsFor(new Set(PRESET_ROLE_ABILITIES[preset])));
  const port = { hasPermission: (id: string) => held === null || held.has(id) };
  return { ...port, money: port, inventory: port, purchasing: port, pay: port, sales: port };
}

function mapOf(
  preset: Preset,
  { storeKind = 'store', visiting = false }: { storeKind?: StoreKind; visiting?: boolean } = {},
): Record<string, readonly string[]> {
  const map: readonly Place[] = placeMap({
    runtime: runtimeOf(preset),
    storeKind,
    visiting,
    overview: preset === 'owner' || preset === 'manager',
  });
  return Object.fromEntries(map.map((place) => [place.key, place.sections]));
}

describe('placeMap', () => {
  test('an owner at a store sees every place and section, Beranda first', () => {
    expect(mapOf('owner')).toEqual({
      beranda: ['summary', 'reports'],
      attention: [],
      sell: ['sale', 'history', 'customers'],
      repair: ['board', 'prices'],
      kas: ['kas', 'pay', 'attendance'],
      items: ['stock', 'prices', 'orders', 'transfers', 'opname'],
    });
    expect(Object.keys(mapOf('owner'))).toEqual([
      'beranda',
      'attention',
      'sell',
      'repair',
      'kas',
      'items',
    ]);
  });

  test('a Kasir works the counter: Jual, Servisan, the drawer and Barang, nothing to decide', () => {
    expect(mapOf('cashier')).toEqual({
      sell: ['sale', 'history', 'customers'],
      repair: ['board', 'prices'],
      kas: ['kas'],
      items: ['stock', 'prices', 'orders', 'transfers'],
    });
  });

  test('a Teknisi has Servisan and the stock alone', () => {
    expect(mapOf('technician')).toEqual({ repair: ['board', 'prices'], items: ['stock'] });
  });

  test('a Manajer decides and reads Beranda besides the counter work', () => {
    const map = mapOf('manager');
    expect(Object.keys(map)).toEqual(['beranda', 'attention', 'sell', 'repair', 'kas', 'items']);
    expect(map.kas).toEqual(['kas', 'pay', 'attendance']);
  });

  test('a pure Gudang keeps no Servisan, drawer or Jual', () => {
    expect(mapOf('owner', { storeKind: 'warehouse_only' })).toEqual({
      beranda: ['summary', 'reports'],
      attention: [],
      kas: ['pay', 'attendance'],
      items: ['stock', 'prices', 'orders', 'transfers', 'opname'],
    });
  });

  test('a visit reads the other store: no Beranda, no selling, its drawer to read', () => {
    const map = mapOf('owner', { visiting: true });
    expect(map.beranda).toBeUndefined();
    expect(map.sell).toEqual(['history', 'customers']);
    expect(map.kas?.[0]).toBe('kas');
  });
});
