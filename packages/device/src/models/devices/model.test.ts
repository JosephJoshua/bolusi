// "Perangkat": this store's devices, this one first, the rest by name, blocked ones apart (latest
// first), and the wording each row and the block confirmation carry.
import type { RegisteredDevice } from '@bolusi/core';
import { describe, expect, test } from 'vitest';

import { blockConsequence, deviceList, devicesFailureMessage } from './model.js';

const NOW = Date.UTC(2026, 10, 25, 10, 0, 0);
const MIN = 60_000;

function device(overrides: Partial<RegisteredDevice> & { id: string }): RegisteredDevice {
  return {
    name: overrides.id,
    storeId: 's-1',
    storeName: 'Toko Waisai',
    personalUserName: null,
    mayMove: false,
    blocked: false,
    blockedAt: null,
    personalUserId: null,
    lastSyncAt: NOW - 5 * MIN,
    lastSeenAt: NOW - 5 * MIN,
    ...overrides,
  };
}

const context = {
  storeId: 's-1',
  thisDeviceId: 'd-this',
  names: new Map([['u-ani', 'Ani']]),
  now: NOW,
};

describe('deviceList', () => {
  test('this device first, then by name; blocked apart, latest first', () => {
    const list = deviceList(
      [
        device({ id: 'd-z', name: 'Zebra' }),
        device({ id: 'd-old', name: 'Lama', blocked: true, blockedAt: NOW - 60 * MIN }),
        device({ id: 'd-this', name: 'Toko' }),
        device({ id: 'd-a', name: 'Aksa' }),
        device({ id: 'd-new', name: 'Baru', blocked: true, blockedAt: NOW - MIN }),
      ],
      context,
    );
    expect(list.active.map((row) => row.id)).toEqual(['d-this', 'd-a', 'd-z']);
    expect(list.blocked.map((row) => row.id)).toEqual(['d-new', 'd-old']);
    expect(list.active[0]?.isThis).toBe(true);
    expect(list.active[0]?.detail).toBe('Perangkat ini · disinkronkan 5 menit lalu');
    expect(list.active[1]?.isThis).toBe(false);
  });

  test('other stores’ devices stand under their store, and a blocked one says which was its', () => {
    const abepura = { storeId: 's-2', storeName: 'Toko Abepura' };
    const list = deviceList(
      [
        device({ id: 'd-this', name: 'HP Kasir', mayMove: true }),
        device({ id: 'd-k', name: 'HP Kasir', ...abepura }),
        device({
          id: 'd-m',
          name: 'Oppo',
          personalUserName: 'Maria',
          personalUserId: 'u-m',
          ...abepura,
        }),
        device({ id: 'd-s', storeId: 's-3', storeName: 'Gudang' }),
        device({ id: 'd-lost', blocked: true, blockedAt: NOW, ...abepura }),
      ],
      context,
    );
    expect(list.active.map((row) => [row.id, row.mayMove])).toEqual([['d-this', true]]);
    expect(
      list.elsewhere.map(({ storeName, rows }) => [storeName, rows.map((row) => row.id)]),
    ).toEqual([
      ['Gudang', ['d-s']],
      ['Toko Abepura', ['d-k', 'd-m']],
    ]);
    // Two stores may both have an "HP Kasir": the confirmation says whose this one is.
    expect(list.elsewhere[1]?.rows.map((row) => row.fullName)).toEqual([
      'HP Kasir (Toko Abepura)',
      'Oppo (Toko Abepura)',
    ]);
    expect(list.elsewhere[1]?.rows[1]?.whose).toBe('Perangkat pribadi Maria');
    expect(list.blocked[0]?.whose).toBe('Toko Abepura · Perangkat toko');
  });

  test('says whose phone it is and when it last synced', () => {
    const { active } = deviceList(
      [
        device({ id: 'd-a', personalUserId: 'u-ani' }),
        device({ id: 'd-b', personalUserId: 'u-gone', lastSyncAt: null, lastSeenAt: null }),
        device({ id: 'd-c', name: '  ' }),
      ],
      context,
    );
    const byId = new Map(active.map((row) => [row.id, row]));
    expect(byId.get('d-a')?.detail).toBe('Perangkat pribadi Ani · disinkronkan 5 menit lalu');
    expect(byId.get('d-b')?.detail).toBe('Perangkat pribadi · belum pernah disinkronkan');
    expect(byId.get('d-c')?.name).toBe('Tanpa nama');
    expect(byId.get('d-c')?.detail).toBe('Perangkat toko · disinkronkan 5 menit lalu');
  });

  test('a device that only reads is as fresh as its last contact, in the row and the block step', () => {
    const { active } = deviceList(
      [
        device({ id: 'd-a', lastSyncAt: NOW - 600 * MIN, lastSeenAt: NOW - MIN }),
        device({ id: 'd-b', lastSyncAt: null, lastSeenAt: NOW - 2 * MIN }),
      ],
      context,
    );
    expect(active.map((row) => row.detail)).toEqual([
      'Perangkat toko · disinkronkan 1 menit lalu',
      'Perangkat toko · disinkronkan 2 menit lalu',
    ]);
    expect(active.map((row) => row.lastSyncAt)).toEqual([NOW - MIN, NOW - 2 * MIN]);
  });

  test('a blocked device shows when it was blocked, not when it last synced', () => {
    const { blocked } = deviceList(
      [
        device({ id: 'd-x', blocked: true, blockedAt: NOW - MIN }),
        device({ id: 'd-y', blocked: true, blockedAt: null }),
      ],
      context,
    );
    const byId = new Map(blocked.map((row) => [row.id, row]));
    expect(byId.get('d-x')?.detail).toMatch(/^Perangkat toko · diblokir /);
    expect(byId.get('d-y')?.detail).toBe('Perangkat toko');
  });
});

describe('the block confirmation', () => {
  test('names the last sync and that unsent changes go too', () => {
    const [row] = deviceList([device({ id: 'd-a' })], context).active;
    expect(blockConsequence(row!)).toMatch(
      /termasuk yang belum disinkronkan\. Terakhir disinkronkan .+\. Tidak bisa dibatalkan\.$/,
    );
    const [never] = deviceList(
      [device({ id: 'd-b', lastSyncAt: null, lastSeenAt: null })],
      context,
    ).active;
    expect(blockConsequence(never!)).toBe(
      'Belum pernah disinkronkan. Saat terhubung ke internet, semua data Bolusi di perangkat ini dihapus. Tidak bisa dibatalkan.',
    );
  });

  test('every failure has its own words', () => {
    const messages = (['offline', 'denied', 'rateLimited', 'unexpected'] as const).map((reason) =>
      devicesFailureMessage(reason),
    );
    expect(new Set(messages).size).toBe(4);
  });

  test('a change with no answer says it may be done, not that the list cannot open', () => {
    expect(devicesFailureMessage('offline', 'block')).toBe(
      'Tidak ada internet. Perangkat mungkin sudah diblokir. Coba lagi.',
    );
    expect(devicesFailureMessage('offline', 'decide')).toBe(
      'Tidak ada internet. Keputusan mungkin sudah tersimpan. Coba lagi.',
    );
  });
});
