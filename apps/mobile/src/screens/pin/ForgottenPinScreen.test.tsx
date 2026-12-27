// A main owner's new PIN without the old one, on the real PIN screen: offered on their own phone
// only, proven by the account password, and signed in with once it is stored.
import { ApprovalPinError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { act } from 'react';
import { beforeAll, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { PinScreen, type PinScreenProps } from './PinScreen.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const LOCKED = {
  userId: 'owner-1',
  deviceId: 'device-1',
  consecutiveFailures: 10,
  windowStartedAt: 1,
  notBefore: null,
};

function show(over: Partial<PinScreenProps>) {
  const onSubmit = vi.fn();
  const screen = render(
    <PinScreen
      userId="owner-1"
      userName="Yonas Wenda"
      roleKeys={['main_owner']}
      row={null}
      now={1_700_000_000_000}
      lastAttempt="none"
      onSubmit={onSubmit}
      onSwitchUser={vi.fn()}
      syncChip="synced"
      pendingCount={0}
      {...over}
    />,
  );
  return { screen, onSubmit };
}

function enterPin(screen: ReturnType<typeof render>, pin: string): void {
  for (const digit of pin) fire(screen.get(`forgotten-pin-pad.key.${digit}`), 'onPress');
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

test('the password and a new PIN twice sign the main owner in; a wrong password asks again', async () => {
  const onReplaceForgotten = vi
    .fn<(password: string, newPin: string) => Promise<void>>()
    .mockRejectedValueOnce(new ApprovalPinError('wrongProof'))
    .mockResolvedValueOnce(undefined);
  const { screen, onSubmit } = show({ onReplaceForgotten, row: LOCKED });
  fire(screen.get('pin-replace-forgotten'), 'onPress');
  for (const password of ['salah', 'rahasia']) {
    fire(screen.get('forgotten-pin-password.field'), 'onChangeText', password);
    fire(screen.get('forgotten-pin-next'), 'onPress');
    enterPin(screen, '418273');
    enterPin(screen, '418273');
    await flush();
    if (password === 'salah') {
      expect(textsIn(screen.get('forgotten-pin-screen'))).toContain('Kata sandi salah.');
      expect(onSubmit).not.toHaveBeenCalled();
    }
  }
  expect(onReplaceForgotten.mock.calls).toEqual([
    ['salah', '418273'],
    ['rahasia', '418273'],
  ]);
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith('418273');
});

test('a store phone, and anyone but a main owner, is told who can help instead', () => {
  const store = show({});
  fire(store.screen.get('pin-forgot'), 'onPress');
  expect(store.screen.get('pin-forgot-sheet')).toBeTruthy();
  const staff = show({
    roleKeys: ['store_owner'],
    onReplaceForgotten: () => Promise.resolve(),
  });
  fire(staff.screen.get('pin-forgot'), 'onPress');
  expect(staff.screen.get('pin-forgot-sheet')).toBeTruthy();
});
