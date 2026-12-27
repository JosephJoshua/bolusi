// "Perangkat": this phone first and never blockable here, a block only after the confirmation that
// names the last sync, the list re-read from the server after it, and a refusal said in words.
import { StaffAdminError } from '@bolusi/core';
import type { DeviceList, DeviceRow, StillHere } from '@bolusi/device/models/devices/model';
import { t } from '@bolusi/i18n';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { DevicesScreen } from './DevicesScreen.js';

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function row(overrides: Partial<DeviceRow> & { id: string }): DeviceRow {
  return {
    name: overrides.id,
    detail: 'Perangkat toko · disinkronkan 5 menit lalu',
    whose: 'Perangkat toko',
    when: 'Disinkronkan 5 menit lalu',
    isThis: false,
    mayMove: false,
    fullName: overrides.name ?? overrides.id,
    blocked: false,
    lastSyncAt: Date.UTC(2026, 10, 25, 9, 0),
    ...overrides,
  };
}

const LIST: DeviceList = {
  waiting: [],
  active: [
    row({ id: 'd-this', name: 'HP Kasir', isThis: true }),
    row({ id: 'd-ani', name: 'HP Ani' }),
  ],
  elsewhere: [
    { storeId: 's-2', storeName: 'Toko Abepura', rows: [row({ id: 'd-abe', name: 'HP Kasir' })] },
  ],
  blocked: [row({ id: 'd-old', name: 'HP Lama', blocked: true, detail: 'Perangkat toko' })],
};

async function mount(
  load: () => Promise<DeviceList>,
  onBlock: (deviceId: string) => Promise<void> = () => Promise.resolve(),
  onDecide: (requestId: string, approve: boolean) => Promise<void> = () => Promise.resolve(),
  onMove: () => Promise<StillHere> = () => Promise.resolve({ unsent: 0, refused: 0 }),
) {
  const onClose = vi.fn();
  const screen = render(
    <DevicesScreen
      load={load}
      onBlock={onBlock}
      onDecide={onDecide}
      onMove={onMove}
      onClose={onClose}
    />,
  );
  await flush();
  return { screen, onClose, press: (testID: string) => fire(screen.get(testID), 'onPress') };
}

describe('DevicesScreen', () => {
  test('lists this phone first without a block, the others with one, the blocked apart', async () => {
    const { screen } = await mount(() => Promise.resolve(LIST));
    expect(screen.query('devices-block-d-this')).toBeNull();
    // Read out as the action and the device, without the confirmation's question mark.
    expect(screen.all('devices-block-d-ani')[0]?.props['accessibilityLabel']).toBe('Blokir HP Ani');
    expect(screen.query('devices-block-d-old')).toBeNull();
    expect(textsIn(screen.get('devices-screen'))).toContain(t('auth.devices.blockedSection'));
    expect(screen.query('devices-alone')).toBeNull();
  });

  test('blocks only after the confirmation, then re-reads the list and says so', async () => {
    const load = vi.fn(() => Promise.resolve(LIST));
    const onBlock = vi.fn(() => Promise.resolve());
    const { screen, press } = await mount(load, onBlock);

    press('devices-block-d-ani');
    expect(onBlock).not.toHaveBeenCalled();
    const sheet = textsIn(screen.get('devices-confirm'));
    expect(sheet).toContain(t('auth.devices.blockTitle', { name: 'HP Ani' }));
    expect(sheet.join(' ')).toMatch(/belum disinkronkan/);

    press('devices-confirm.confirm');
    await flush();
    expect(onBlock).toHaveBeenCalledWith('d-ani');
    expect(load).toHaveBeenCalledTimes(2);
    expect(textsIn(screen.get('devices-notice'))).toContain(
      t('auth.devices.blocked', { name: 'HP Ani' }),
    );
  });

  test('cancelling the confirmation sends nothing', async () => {
    const onBlock = vi.fn(() => Promise.resolve());
    const { screen, press } = await mount(() => Promise.resolve(LIST), onBlock);
    press('devices-block-d-ani');
    press('devices-confirm.cancel');
    expect(screen.query('devices-confirm')).toBeNull();
    expect(onBlock).not.toHaveBeenCalled();
  });

  test('a refused block keeps the list and says why', async () => {
    const onBlock = vi.fn(() => Promise.reject(new StaffAdminError('offline')));
    const { screen, press } = await mount(() => Promise.resolve(LIST), onBlock);
    press('devices-block-d-ani');
    press('devices-confirm.confirm');
    await flush();
    expect(textsIn(screen.get('devices-notice'))).toContain(t('auth.devices.failure.offlineBlock'));
    expect(screen.query('devices-row-d-ani')).not.toBeNull();
  });

  test('offline at open says it needs the internet, and retry loads again', async () => {
    const load = vi
      .fn<() => Promise<DeviceList>>()
      .mockRejectedValueOnce(new StaffAdminError('offline'))
      .mockResolvedValue(LIST);
    const { screen } = await mount(load);
    expect(textsIn(screen.get('devices-screen'))).toContain(t('auth.devices.offlineTitle'));
    fire(screen.all('ui.errorState.retry')[0]!, 'onPress');
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.query('devices-row-d-ani')).not.toBeNull();
  });

  test('the only device here gets a hint that others will appear', async () => {
    const { screen } = await mount(() =>
      Promise.resolve({
        waiting: [],
        active: [row({ id: 'd-this', isThis: true })],
        elsewhere: [],
        blocked: [],
      }),
    );
    expect(textsIn(screen.get('devices-alone'))).toEqual([t('auth.devices.empty')]);
  });

  test('another store’s devices stand under its name and are blocked from here', async () => {
    const onBlock = vi.fn(() => Promise.resolve());
    const { screen, press } = await mount(() => Promise.resolve(LIST), onBlock);
    expect(textsIn(screen.get('devices-store-s-2'))).toEqual(['Toko Abepura']);
    press('devices-block-d-abe');
    fire(screen.get('devices-confirm.confirm'), 'onPress');
    await flush();
    expect(onBlock).toHaveBeenCalledWith('d-abe');
  });

  test('this phone moves after a confirmation, and stays while work is unsent', async () => {
    const list = { ...LIST, active: [row({ id: 'd-this', isThis: true, mayMove: true })] };
    const onMove = vi.fn(() => Promise.resolve({ unsent: 3, refused: 1 }));
    const { screen, press } = await mount(
      () => Promise.resolve(list),
      undefined,
      undefined,
      onMove,
    );
    press('devices-move');
    expect(onMove).not.toHaveBeenCalled();
    fire(screen.get('devices-move-confirm.confirm'), 'onPress');
    await flush();
    expect(onMove).toHaveBeenCalledOnce();
    expect(textsIn(screen.get('devices-notice'))).toContain(
      t('auth.devices.moveUnsent', { count: 3 }),
    );
  });

  test('a browser someone asked for is approved after the owner confirms', async () => {
    const waiting = {
      ...LIST,
      waiting: [
        {
          id: 'r-rina',
          name: 'Chrome di Windows · Rina',
          detail: 'Diminta oleh Rina · 5 menit lalu',
          userName: 'Rina',
        },
      ],
    };
    const load = vi.fn(() => Promise.resolve(waiting));
    const onDecide = vi.fn(() => Promise.resolve());
    const { screen, press } = await mount(load, undefined, onDecide);
    expect(screen.query('devices-waitingHeading')).not.toBeNull();
    press('devices-approve-r-rina');
    expect(screen.query('devices-decide')).not.toBeNull();
    press('devices-decide.confirm');
    await flush();
    expect(onDecide).toHaveBeenCalledWith('r-rina', true);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
