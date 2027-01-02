// The place map both shells draw from (src/repair/place-map.ts): each preset role's places and
// sections at each kind of store, so the PC sidebar and the phone tabs show the same.
import { describe, expect, test } from 'vitest';

import { PLATFORM_PERMISSION } from '@bolusi/core';
import { BOOK_REPORTS, REPORTS, type StoreKind } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';
import { opensBeranda, paysAsOneTotal, readableReports } from '../src/repair/ahead-access.js';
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
  {
    storeKind = 'store',
    visiting = false,
    chat = false,
  }: { storeKind?: StoreKind; visiting?: boolean; chat?: boolean } = {},
): Record<string, readonly string[]> {
  const map: readonly Place[] = placeMap({
    runtime: runtimeOf(preset),
    storeKind,
    visiting,
    overview: opensBeranda(runtimeOf(preset)),
    managesStaff: preset === 'owner',
    readsAudit: preset === 'owner',
    chat,
  });
  return Object.fromEntries(map.map((place) => [place.key, place.sections]));
}

describe('readableReports', () => {
  test('a Manajer is offered no report counted from buy prices; an owner every one', () => {
    expect(readableReports(runtimeOf('manager'), false)).toEqual([
      'stores',
      'sales',
      'repairs',
      'returns',
      'staff',
      'stock',
      'money',
    ]);
    expect(readableReports(runtimeOf('owner'), false)).toEqual(REPORTS);
  });

  test('a Manajer here who owns another store is offered them all', () => {
    expect(readableReports(runtimeOf('manager'), true)).toEqual(REPORTS);
  });

  test('buy prices without account money open the books but not Pajak', () => {
    const costs = {
      hasPermission: (id: string) =>
        id === INVENTORY_PERMISSION.readCost || id === PLATFORM_PERMISSION.viewOverview,
    };
    const offered = readableReports(costs, false);
    expect(offered).toContain('accountant');
    expect(offered).not.toContain('tax');
  });

  test('an accountant is offered the bookkeeping reports alone, by whole months', () => {
    expect(readableReports(runtimeOf('accountant'), true)).toEqual(BOOK_REPORTS);
    expect(paysAsOneTotal(runtimeOf('accountant'))).toBe(true);
    // An owner sees each payment of pay, so any days.
    expect(paysAsOneTotal(runtimeOf('owner'))).toBe(false);
    expect(readableReports(runtimeOf('cashier'), false)).toEqual([]);
  });
});

describe('placeMap', () => {
  test('whoever decides without Beranda keeps Perlu dicek as a place of its own', () => {
    const port = {
      hasPermission: (id: string) => id !== 'reports.read' && runtimeOf('owner').hasPermission(id),
    };
    const map = placeMap({
      runtime: { ...port, money: port, inventory: port, purchasing: port, pay: port, sales: port },
      storeKind: 'store',
      visiting: false,
      overview: false,
    });
    expect(map.map((place) => place.key)).toEqual([
      'attention',
      'sell',
      'repair',
      'kas',
      'items',
      'team',
    ]);
  });

  test('an owner at a store sees every place and section, Perlu dicek first in Beranda', () => {
    expect(mapOf('owner')).toEqual({
      beranda: ['attention', 'summary', 'ahead', 'reports'],
      sell: ['sale', 'quotes', 'prices', 'history', 'customers'],
      repair: ['board', 'bookings', 'prices'],
      kas: ['kas'],
      items: ['stock', 'orders', 'transfers', 'opname'],
      team: ['attendance', 'schedule', 'pay', 'staff', 'audit'],
    });
    expect(Object.keys(mapOf('owner'))).toEqual([
      'beranda',
      'sell',
      'repair',
      'kas',
      'items',
      'team',
    ]);
  });

  test('a Kasir works the counter: Jual, Servisan, the drawer and Barang, nothing to decide', () => {
    expect(mapOf('cashier')).toEqual({
      start: ['receive', 'handover', 'sell', 'arrived', 'closeKas'],
      sell: ['sale', 'quotes', 'prices', 'history', 'customers'],
      repair: ['board', 'bookings', 'prices'],
      kas: ['kas'],
      items: ['stock', 'orders', 'transfers'],
    });
  });

  test('a Teknisi has Servisan and the stock alone', () => {
    expect(mapOf('technician')).toEqual({
      start: ['work'],
      repair: ['board', 'bookings', 'prices'],
      items: ['stock'],
    });
  });

  test('Mulai leads for the counter and the bench, and for nobody who decides or only visits', () => {
    expect(Object.keys(mapOf('cashier'))[0]).toBe('start');
    expect(Object.keys(mapOf('technician'))[0]).toBe('start');
    expect(mapOf('manager').start).toBeUndefined();
    expect(mapOf('owner').start).toBeUndefined();
    expect(mapOf('cashier', { visiting: true }).start).toBeUndefined();
    // A pure Gudang has no servisan, selling or drawer, so no Mulai either.
    expect(mapOf('cashier', { storeKind: 'warehouse_only' }).start).toBeUndefined();
  });

  test('a made role gets the jobs it may do, and no page for a single button', () => {
    const jobs = (...held: string[]) => {
      const port = { hasPermission: (id: string) => held.includes(id) };
      const map = placeMap({
        runtime: { ...port, money: port, inventory: port, sales: port },
        storeKind: 'store',
        visiting: false,
        overview: false,
      });
      return map.find((place) => place.key === 'start')?.sections;
    };
    expect(jobs('repair.read', 'repair.intake', 'repair.work')).toEqual(['work', 'receive']);
    expect(jobs('repair.read', 'repair.intake')).toBeUndefined();
    expect(jobs('repair.read')).toBeUndefined();
  });

  test('an accountant reads the books: no summary, nothing to decide, no Kas', () => {
    const map = mapOf('accountant');
    expect(map['beranda']).toEqual(['reports']);
    for (const place of ['kas', 'sales', 'repair', 'stock', 'attention']) {
      expect(Object.keys(map)).not.toContain(place);
    }
  });

  test('Servisan is not a place for someone who may not read it', () => {
    const port = { hasPermission: (id: string) => id === 'notes.read' };
    const map = placeMap({
      runtime: { ...port, money: port, inventory: port, sales: port },
      storeKind: 'store',
      visiting: false,
      overview: false,
      chat: true,
    });
    expect(map.map((place) => place.key)).toEqual(['chat']);
  });

  test('a Manajer decides and reads Beranda besides the counter work', () => {
    const map = mapOf('manager');
    expect(Object.keys(map)).toEqual(['beranda', 'sell', 'repair', 'kas', 'items', 'team']);
    // Perkiraan uang is for whoever keeps the books.
    expect(map.beranda).toEqual(['attention', 'summary', 'reports']);
    // Absensi and Gaji live in Tim; the drawer stays in Kas, where salary paid out posts.
    expect(map.kas).toEqual(['kas']);
    expect(map.team).toEqual(['attendance', 'schedule', 'pay']);
  });

  test('someone who only buys is not sent to a Servisan they may not read', () => {
    const held = new Set<string>(['inventory.read', 'purchasing.buy']);
    const port = { hasPermission: (id: string) => held.has(id) };
    const map = placeMap({
      runtime: { ...port, money: port, inventory: port, purchasing: port, pay: port, sales: port },
      storeKind: 'store',
      visiting: false,
      overview: false,
    });
    expect(map.map((place) => place.key)).not.toContain('repair');
    expect(map.find((place) => place.key === 'items')?.sections).toContain('orders');
  });

  test('a pure Gudang keeps no Servisan, drawer or Jual', () => {
    expect(mapOf('owner', { storeKind: 'warehouse_only' })).toEqual({
      beranda: ['attention', 'summary', 'ahead', 'reports'],
      items: ['stock', 'orders', 'transfers', 'opname'],
      team: ['attendance', 'schedule', 'pay', 'staff', 'audit'],
    });
  });

  test('a visit reads the other store: no Beranda, no selling, its drawer to read', () => {
    const map = mapOf('owner', { visiting: true });
    expect(map.beranda).toBeUndefined();
    // Perlu dicek stands alone on a visit, where Beranda does not show.
    expect(map.attention).toEqual([]);
    expect(map.sell).toEqual(['prices', 'history', 'customers']);
    expect(map.kas?.[0]).toBe('kas');
    // Colleagues' records are the home store's; the change log is read from the server either way.
    expect(map.team).toEqual(['attendance', 'schedule', 'pay', 'audit']);
  });

  test("Riwayat perubahan is the owners' alone, and only where the server can be asked", () => {
    const manager = placeMap({
      runtime: runtimeOf('manager'),
      storeKind: 'store',
      visiting: false,
      overview: true,
      readsAudit: true,
    });
    expect(manager.find((place) => place.key === 'team')?.sections).not.toContain('audit');
    const ownerOffServer = placeMap({
      runtime: runtimeOf('owner'),
      storeKind: 'store',
      visiting: false,
      overview: false,
      managesStaff: true,
    });
    expect(ownerOffServer.find((place) => place.key === 'team')?.sections).not.toContain('audit');
  });

  test('Chat is a place for everyone where the device reaches it, on a visit too', () => {
    expect(mapOf('technician').chat).toBeUndefined();
    expect(mapOf('technician', { chat: true }).chat).toEqual(['chat']);
    expect(Object.keys(mapOf('owner', { chat: true, visiting: true })).at(-1)).toBe('chat');
  });
});
