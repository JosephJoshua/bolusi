// The phone's screens in a phone's browser: signing out erases the browser only once the server
// ended its registration, a browser asked for waits for its owner, and Settings offers what a
// browser has instead of the phone's own settings page.
import { initI18n, t } from '@bolusi/i18n';
import { initialEnrollmentState } from '@bolusi/device/models/enrollment/model';
import { act } from 'react';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../packages/ui/test/render.js';
import { EnrollmentScreen } from '../screens/enrollment/EnrollmentScreen.js';
import { SettingsScreen } from '../screens/settings/SettingsScreen.js';
import { BrowserHostProvider, type BrowserHost, type BrowserSignOut } from './host.js';
import { SignOutSheet } from './SignOutSheet.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const browser = (over: Partial<BrowserHost> = {}): BrowserHost => ({
  name: 'Chrome di Android',
  request: null,
  ask: () => Promise.resolve(),
  checkRequest: () => Promise.resolve(),
  cancelRequest: () => Promise.resolve(),
  leave: () => Promise.resolve('signedOut'),
  signOut: () => Promise.resolve('signedOut'),
  alerts: undefined,
  install: { status: 'none', install: vi.fn() },
  chatSound: { on: true, set: vi.fn() },
  ...over,
});

describe('"Keluar"', () => {
  const sheet = async (outcome: BrowserSignOut | Error, unsent = 0) => {
    const onClose = vi.fn();
    const onSignOut = vi.fn(() =>
      outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
    );
    const screen = render(<SignOutSheet unsent={unsent} onSignOut={onSignOut} onClose={onClose} />);
    return {
      screen,
      onClose,
      onSignOut,
      confirm: () =>
        act(async () => {
          fire(screen.get('web-sign-out-confirm'), 'onPress');
          await Promise.resolve();
        }),
    };
  };

  test('says how much was not sent before anything is erased', async () => {
    const { screen, onSignOut } = await sheet('signedOut', 3);
    expect(textsIn(screen.get('web-sign-out-unsent')).join('')).toContain('3');
    expect(onSignOut).not.toHaveBeenCalled();
  });

  test.each([
    ['offline' as const, 'auth.web.signOutOffline' as const],
    ['failed' as const, 'auth.web.signOutFailed' as const],
    [new Error('gone'), 'auth.web.signOutFailed' as const],
  ])('that did not go through says so and can be tried again: %s', async (outcome, said) => {
    const { screen, confirm, onSignOut, onClose } = await sheet(outcome);
    await confirm();
    expect(textsIn(screen.get('web-sign-out-problem')).join('')).toContain(t(said));
    await confirm();
    expect(onSignOut).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('registering', () => {
  const step = (tenantAdmin: boolean) =>
    render(
      <BrowserHostProvider value={browser()}>
        <EnrollmentScreen
          state={{
            ...initialEnrollmentState(),
            step: 'confirm',
            deviceName: 'Chrome di Android',
            requesting: !tenantAdmin,
            login: {
              controlSession: 'cs',
              tenantId: 'tenant-1',
              tenantName: 'Bengkel Jaya',
              user: { id: 'user-1', name: 'Rina' },
              stores: [{ id: 'store-a', name: 'Cabang Sorong' }],
            },
            selectedStoreId: 'store-a',
          }}
          onChange={vi.fn()}
          onLogin={vi.fn()}
          onEnroll={vi.fn()}
          onFinish={vi.fn()}
          onBack={vi.fn()}
          discardPrompt={false}
          onConfirmDiscard={vi.fn()}
          onCancelDiscard={vi.fn()}
        />
      </BrowserHostProvider>,
    );

  test('an owner registers it at once; anyone else asks an owner', () => {
    expect(textsIn(step(true).get('enroll-bind'))).toContain(
      t('auth.enroll.bind', { store: 'Cabang Sorong' }),
    );
    expect(textsIn(step(false).get('enroll-bind'))).not.toContain(
      t('auth.enroll.bind', { store: 'Cabang Sorong' }),
    );
  });
});

describe('Pengaturan', () => {
  const settings = (host: BrowserHost | null) =>
    render(
      <BrowserHostProvider value={host}>
        <SettingsScreen
          section={null}
          onSection={vi.fn()}
          locale="id"
          onSelectLocale={vi.fn()}
          onOpenNotificationSettings={vi.fn()}
          device={{
            deviceId: 'device-1',
            deviceName: 'Chrome di Android',
            storeName: 'Toko Jayapura',
            storeKind: 'store',
            tenantName: 'Bolusi Papua',
            platform: 'web',
            appVersion: '1.0.0',
          }}
          currentUser={{ id: 'user-1', name: 'Paulus', roleKeys: ['main_owner'] }}
          onBack={vi.fn()}
          onOpenSwitcher={vi.fn()}
          onOpenChangePin={vi.fn()}
          syncChip="synced"
          pendingCount={0}
          onOpenSync={vi.fn()}
        />
      </BrowserHostProvider>,
    );
  const alerts = (status: 'on' | 'off' | 'blocked' | 'unsupported') => ({
    status,
    busy: false,
    problem: null,
    turnOn: vi.fn(),
    turnOff: vi.fn(),
  });

  test("a browser's own notifications turn on and off here, never the phone's settings page", () => {
    const off = alerts('off');
    const screen = settings(browser({ alerts: off }));
    expect(screen.query('settings-notifications')).toBeNull();
    fire(screen.get('settings-browser-notifications'), 'onPress');
    expect(off.turnOn).toHaveBeenCalledTimes(1);
    expect(settings(null).query('settings-notifications')).not.toBeNull();
  });

  test('blocked in the browser, it says how to allow them instead of a switch that does nothing', () => {
    const screen = settings(browser({ alerts: alerts('blocked') }));
    expect(screen.query('settings-browser-notifications')).toBeNull();
    expect(textsIn(screen.get('settings-browser-notifications-note'))).toContain(
      t('auth.web.push.blocked'),
    );
  });
});
